/**
 * Google Drive API Integration module for MindFlow
 * Handles Google OAuth 2.0 authentication and Drive REST API v3 operations.
 */

export const MINDFLOW_MIME = 'application/vnd.mindflow+json';
export const DRIVE_AUTO_SAVE_MINUTES = [0, 1 / 60, 5 / 60, 0.5, 1, 5, 10, 15, 30];
const RETRY_AFTER_ERROR = 30_000;
const VIDEO_SAVE_INTERVAL = 60_000;
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const MAX_SHARED_FOLDERS = 500;
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';

// The full Drive scope follows the sharing set in Drive, folders included. The narrower drive.file
// scope only reaches files that MindFlow itself saved.
export const DRIVE_SCOPES = ['drive', 'drive.install']
  .map(scope => 'https://www.googleapis.com/auth/' + scope).join(' ');

const CLIENT_ID = /^\d+(?:-[a-z\d_-]+)?\.apps\.googleusercontent\.com$/i;
const TOKEN_KEY = 'mindflow_gdrive_token';
const EXPIRY_KEY = 'mindflow_gdrive_expires';
const HINT_KEY = 'mindflow_gdrive_hint';

/** A map's title is its Drive file name without the extension. */
export function mapTitle(fileName) {
  return (fileName || '').replace(/\.(mindflow|json)$/i, '');
}

function driveError(code, message) {
  return Object.assign(new Error(message), { code });
}

function reconnectError() {
  return driveError('DRIVE_RECONNECT', 'Google Drive session expired or invalid. Reconnect to continue.');
}

function requireDriveId(id) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) {
    throw driveError('DRIVE_INVALID_ID', 'Invalid Google Drive file or folder ID.');
  }
  return id;
}

function cleanInput(value) {
  return String(value ?? '').trim().replace(/^["']|["']$/g, '').trim();
}

/** The Google access token in copied text, alone or inside a Playground response, else ''. */
export function findAccessToken(text) {
  const value = String(text ?? '');
  const token = cleanInput(value.match(/"access_token"\s*:\s*"([^"]+)"/)?.[1] ?? value);
  return /^ya29\.[\w.-]+$/.test(token) ? token : '';
}

export class GDrive {
  constructor(builtInClientId = '') {
    const savedId = cleanInput(localStorage.getItem('mindflow_gdrive_client_id'));
    this.clientId = CLIENT_ID.test(savedId) ? savedId : '';
    // The built-in ID wins, so an older ID that never worked cannot linger in one browser.
    this.builtInClientId = CLIENT_ID.test(builtInClientId);
    if (this.builtInClientId) this.clientId = builtInClientId;
    if (savedId && !this.clientId) localStorage.removeItem('mindflow_gdrive_client_id');
    // Migrate legacy tokens once. Only the public client ID belongs in persistent storage.
    this.token = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '';
    localStorage.removeItem(TOKEN_KEY);
    this.expiresAt = Number(sessionStorage.getItem(EXPIRY_KEY)) || 0;
    this.loginHint = sessionStorage.getItem(HINT_KEY) || '';
    this.needsReconnect = Boolean(!this.token && this.loginHint);
    this.authVersion = 0;
    this.user = null;
    this.listeners = [];
    this.mapSaves = new Map();
    this.folders = new Map();
    this.edits = 0;
    this.autoSaveMinutes = 0;
    this.autoSaveJobs = new Map();
    this.videoIds = () => []; // Set by the app, as addVideos is.
    this.autoSavesRunning = new Set();
    this.failedAutoSaves = new Set();
    // Honour the previous desktop build's deadline during one-time migration.
    const legacyExpiry = Number(localStorage.getItem('mindflow_gdrive_expires_at'));
    localStorage.removeItem('mindflow_gdrive_expires_at');
    if (this.token) this.storeSession(this.token, this.expiresAt || legacyExpiry || Date.now() + 3600_000);
  }

  async init() {
    if (!this.isConnected()) return;
    const token = this.token;
    try {
      const user = await this.fetchUserProfile(token);
      if (token !== this.token) return;
      this.user = user;
      this.loginHint = user.email || user.permissionId || '';
      sessionStorage.setItem(HINT_KEY, this.loginHint);
      this.notify();
    } catch (error) {
      // A transient network failure should not sign out a valid session.
      if (error.code === 'DRIVE_RECONNECT' && token === this.token) this.clearSession(true);
    }
  }

  // A link opens in a new tab, where sessionStorage is empty. Open MindFlow tabs lend their
  // session, so the token still never reaches persistent storage.
  shareSession() {
    if (typeof BroadcastChannel === 'undefined') return;
    this.channel = new BroadcastChannel('mindflow_gdrive');
    this.channel.onmessage = ({ data }) => {
      if (data?.type === 'ask' && this.isConnected()) {
        this.channel.postMessage({ type: 'session', token: this.token, expiresAt: this.expiresAt, hint: this.loginHint });
      } else if (data?.type === 'session') {
        this.receiveSession?.(data);
      }
    };
  }

  async borrowSession(wait = 300) {
    if (this.isConnected() || !this.channel) return;
    const session = await new Promise(resolve => {
      this.receiveSession = resolve;
      setTimeout(resolve, wait);
      this.channel.postMessage({ type: 'ask' });
    });
    this.receiveSession = null;
    if (!session || this.isConnected() || !(session.expiresAt > Date.now())) return;
    this.loginHint = session.hint || '';
    sessionStorage.setItem(HINT_KEY, this.loginHint);
    this.storeSession(session.token, session.expiresAt);
    this.notify();
    this.init();
  }

  setClientId(value) {
    if (this.builtInClientId) return;
    const clientId = cleanInput(value);
    if (!CLIENT_ID.test(clientId)) {
      throw driveError('DRIVE_CLIENT_ID', 'Enter a Web OAuth Client ID ending in .apps.googleusercontent.com.');
    }
    if (this.clientId && clientId !== this.clientId) this.disconnect();
    this.clientId = clientId;
    localStorage.setItem('mindflow_gdrive_client_id', clientId);
  }

  hasClientId() {
    return CLIENT_ID.test(this.clientId);
  }

  // The leading number of a client ID is its Cloud project number.
  apiPageUrl() {
    const page = 'https://console.cloud.google.com/apis/library/drive.googleapis.com';
    return this.hasClientId() ? `${page}?project=${this.clientId.match(/^\d+/)[0]}` : page;
  }

  isConnected() {
    if (this.token && this.expiresAt && Date.now() >= this.expiresAt) this.clearSession(true);
    return Boolean(this.token);
  }

  storeSession(token, expiresAt) {
    clearTimeout(this.expiryTimer);
    this.token = token;
    this.expiresAt = expiresAt;
    this.needsReconnect = false;
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(EXPIRY_KEY, String(expiresAt));
    // Also check the deadline on every request in case this tab was suspended.
    this.expiryTimer = setTimeout(() => this.isConnected(), Math.max(0, expiresAt - Date.now()));
    this.expiryTimer.unref?.();
  }

  clearSession(expired) {
    clearTimeout(this.expiryTimer);
    this.needsReconnect = expired;
    this.token = '';
    this.expiresAt = 0;
    this.user = null;
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EXPIRY_KEY);
    if (!expired) {
      this.loginHint = '';
      sessionStorage.removeItem(HINT_KEY);
    }
    this.notify();
  }

  disconnect() {
    this.authVersion++;
    this.cancelPopup?.();
    this.authorizing = null;
    for (const fileId of this.autoSaveJobs.keys()) this.cancelAutoSave(fileId);
    this.clearSession(false);
  }

  // Called synchronously by a user action, never by an autosave timer or page load.
  async authorize(loginHint = '') {
    if (this.authorizing) {
      // A first sign-in can be slow, but a lost popup must not block a later click.
      if (Date.now() - this.authorizingSince < 120_000) return this.authorizing;
      this.cancelPopup?.();
    }
    if (!this.hasClientId()) throw driveError('DRIVE_CLIENT_ID', 'Missing Google OAuth Client ID.');
    const gis = window.google?.accounts?.oauth2;
    if (!gis?.initTokenClient) throw driveError('DRIVE_GIS', 'Google sign-in did not load.');
    const version = ++this.authVersion;
    // A Drive permission ID identifies a queued save, but is not a GIS sign-in hint.
    const hint = loginHint || (this.loginHint.includes('@') ? this.loginHint : '');
    let timeout;
    const pending = new Promise((resolve, reject) => {
      const fail = type => reject(driveError(type, 'Google authorization failed: ' + type));
      this.cancelPopup = () => fail('popup_closed');
      // Some WebViews close the popup without invoking either GIS callback.
      timeout = setTimeout(() => fail('popup_closed'), 600_000);
      timeout.unref?.();
      const client = gis.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPES,
        login_hint: hint || undefined,
        prompt: '',
        callback: response => {
          if (response?.error) return fail(response.error);
          if (!response?.access_token) return fail('invalid_token');
          if (response.scope && !response.scope.split(/\s+/).includes(DRIVE_SCOPE)) {
            return fail('insufficient_scope');
          }
          resolve(response);
        },
        error_callback: error => fail(error?.type || 'unknown')
      });
      client.requestAccessToken({ prompt: '' });
    }).finally(() => clearTimeout(timeout)).then(response =>
      this.activate(response.access_token, response.expires_in, version));
    this.authorizing = pending;
    this.authorizingSince = Date.now();
    try {
      return await pending;
    } finally {
      if (this.authorizing === pending) {
        this.authorizing = null;
        this.cancelPopup = null;
      }
    }
  }

  async ensureToken(loginHint = '') {
    if (!this.isConnected()) await this.authorize(loginHint);
    return this.token;
  }

  async setToken(value) {
    const token = cleanInput(value).replace(/^Bearer\s+/i, '');
    if (!token || /\s/.test(token) || CLIENT_ID.test(token) || /^(GOCSPX-|1\/\/|https?:)/i.test(token)) {
      throw driveError('invalid_token', 'Invalid Google Drive access token.');
    }
    this.cancelPopup?.();
    return this.activate(token, 3600, ++this.authVersion);
  }

  async activate(token, seconds = 3600, version) {
    if (version !== this.authVersion) throw driveError('popup_closed', 'Authorization canceled.');
    const expiresAt = Date.now() + Number(seconds) * 1000;
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) throw reconnectError();
    const user = await this.fetchUserProfile(token);
    if (version !== this.authVersion) throw driveError('popup_closed', 'Authorization canceled.');
    if (Date.now() >= expiresAt) throw reconnectError();
    const account = user.email || user.permissionId || '';
    const sameAccount = Boolean(account && account === this.loginHint);
    this.loginHint = account;
    sessionStorage.setItem(HINT_KEY, account);
    this.user = user;
    this.storeSession(token, expiresAt);
    // Never deliver another account's queued snapshots after switching accounts.
    for (const [id, job] of this.autoSaveJobs) {
      if (!sameAccount) this.cancelAutoSave(id);
      else if (job.paused) this.scheduleAutoSave(id, job, 0);
    }
    this.notify();
    return user;
  }

  async fetchUserProfile(token = this.token) {
    // Drive's own account endpoint works for any Drive grant, including a pasted token.
    const headers = { Authorization: 'Bearer ' + token };
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', { headers });
    if (res.status === 401) throw reconnectError();
    if (!res.ok) {
      const { error } = await res.json().catch(() => ({}));
      const reasons = [...(error?.errors || []), ...(error?.details || [])].map(item => item.reason);
      if (reasons.includes('accessNotConfigured') || reasons.includes('SERVICE_DISABLED')) {
        throw driveError('DRIVE_API_DISABLED', 'Google Drive API is not enabled for this project.');
      }
      throw driveError('insufficient_scope', 'Check the Drive permission.');
    }
    const { user } = await res.json();
    if (!user) throw driveError('invalid_token', 'Google Drive account could not be verified.');
    return { name: user.displayName, email: user.emailAddress, picture: user.photoLink, permissionId: user.permissionId };
  }

  async request(url, options = {}) {
    if (!this.isConnected()) throw reconnectError();
    if (new URL(url).origin !== 'https://www.googleapis.com') throw new Error('Invalid Drive endpoint.');
    const token = this.token;
    const res = await fetch(url, {
      ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token }
    });
    if (res.status === 401) {
      if (this.token === token) this.clearSession(true);
      throw reconnectError();
    }
    if (this.token !== token) throw driveError('DRIVE_CHANGED', 'Google Drive session changed.');
    return res;
  }

  /**
   * Build headers for Google Drive API requests, setting X-Goog-Drive-Resource-Keys if provided.
   * @param {string} [fileId] Drive file ID
   * @param {string} [resourceKey] Drive resource key
   * @param {Record<string, string>} [extraHeaders] Extra headers to include
   * @returns {Record<string, string>}
   */
  _headers(fileId, resourceKey, extraHeaders = {}) {
    requireDriveId(fileId);
    const headers = { ...extraHeaders };
    if (resourceKey) {
      headers['X-Goog-Drive-Resource-Keys'] = `${fileId}/${requireDriveId(resourceKey)}`;
    }
    return headers;
  }

  /**
   * Get file metadata from Google Drive
   * @param {string} fileId 
   * @param {string} [resourceKey] 
   * @returns {Promise<Object>}
   */
  async getFileMeta(fileId, resourceKey) {
    const headers = this._headers(fileId, resourceKey);
    const res = await this.request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,parents,modifiedTime,md5Checksum,ownedByMe,capabilities(canEdit)`, {
      headers
    });

    if (res.status === 404) throw driveError('DRIVE_MISSING_FILE', 'Drive file not found or not available to this app.');
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Failed to fetch file metadata: ${res.statusText}`);
    }

    return await res.json();
  }

  /**
   * Download file content as text from Google Drive.
   * Automatically detects gzip compression via magic bytes 0x1f 0x8b and decompresses with DecompressionStream.
   * @param {string} fileId 
   * @param {string} [resourceKey] 
   * @returns {Promise<string>} Plain text content
   */
  async downloadFileText(fileId, resourceKey) {
    const headers = this._headers(fileId, resourceKey);
    const res = await this.request(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Failed to download file from Google Drive: ${res.statusText}`);
    }

    const buffer = await res.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // Check gzip magic bytes: 0x1F, 0x8B
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (typeof DecompressionStream !== 'undefined') {
        const stream = new Response(buffer).body.pipeThrough(new DecompressionStream('gzip'));
        return await new Response(stream).text();
      }
    }

    const decoder = new TextDecoder('utf-8');
    return decoder.decode(buffer);
  }

  /**
   * Create a new .mindflow file inside a specific Google Drive folder.
   * Delegates to saveFile with folderId option.
   * @param {string} filename 
   * @param {string|Object} contentString 
   * @param {string} [folderId] 
   * @param {Object} [opts={}]
   * @returns {Promise<Object>}
   */
  async createFileInFolder(filename, contentString, folderId, opts = {}) {
    return this.saveFile(filename, contentString, null, { ...opts, folderId });
  }

  getMapLink(mapId) {
    return JSON.parse(localStorage.getItem(`mindflow_drive_link_${mapId}`)) || {};
  }

  setMapLink(mapId, link) {
    localStorage.setItem(`mindflow_drive_link_${mapId}`, JSON.stringify(link));
  }

  /** Local map IDs that were saved to, or opened from, this Drive file. */
  linkedMapIds(fileId) {
    const prefix = 'mindflow_drive_link_';
    return Object.keys(localStorage)
      .filter(key => key.startsWith(prefix))
      .map(key => key.slice(prefix.length))
      .filter(mapId => this.getMapLink(mapId).fileId === fileId);
  }

  /** Remember that the local copy is ahead of Drive, until a save catches up. */
  markEdited(mapId) {
    const link = this.getMapLink(mapId);
    if (link.viewOnly) return;
    this.edits++;
    if (link.fileId && !link.edited) this.setMapLink(mapId, { ...link, edited: true });
  }

  setAutoSaveMinutes(minutes) {
    const value = Number(minutes);
    this.autoSaveMinutes = DRIVE_AUTO_SAVE_MINUTES.includes(value) ? value : 0;
    for (const [fileId, job] of this.autoSaveJobs) {
      clearTimeout(job.timer);
      if (this.autoSaveMinutes) this.scheduleAutoSave(fileId, job);
      else this.autoSaveJobs.delete(fileId);
    }
  }

  queueAutoSave(mapId, name, snapshot) {
    if (!this.autoSaveMinutes || (!this.isConnected() && !this.needsReconnect)) return;
    const { fileId, viewOnly } = this.getMapLink(mapId);
    if (!fileId || viewOnly) return;
    const tree = snapshot();
    const pending = this.autoSaveJobs.get(fileId);
    if (pending) {
      Object.assign(pending, { mapId, name, tree });
      return;
    }
    const job = { mapId, name, tree };
    this.autoSaveJobs.set(fileId, job);
    this.scheduleAutoSave(fileId, job);
  }

  cancelAutoSave(fileId) {
    this.failedAutoSaves.delete(fileId);
    const job = this.autoSaveJobs.get(fileId);
    if (!job) return;
    clearTimeout(job.timer);
    this.autoSaveJobs.delete(fileId);
  }

  scheduleAutoSave(fileId, job, delay = this.autoSaveMinutes * 60_000) {
    job.paused = false;
    job.due = false;
    // With a short interval, a save that keeps failing must not retry and warn every second.
    if (delay && this.failedAutoSaves.has(fileId)) delay = Math.max(delay, RETRY_AFTER_ERROR);
    // Each save sends the whole file, videos included.
    if (delay && this.videoIds(job.tree).length) delay = Math.max(delay, VIDEO_SAVE_INTERVAL);
    job.timer = setTimeout(async () => {
      if (this.getMapLink(job.mapId).fileId !== fileId) return this.cancelAutoSave(fileId);
      if (!this.isConnected()) {
        job.paused = true;
        return;
      }
      // An upload can outlast the interval. The job stays, so it takes later edits, and runs next.
      if (this.autoSavesRunning.has(fileId)) {
        job.due = true;
        return;
      }
      this.autoSaveJobs.delete(fileId);
      this.autoSavesRunning.add(fileId);
      try {
        const { name, tree } = job;
        let content = JSON.stringify({ version: '1.0', name, savedAt: new Date().toISOString(), tree });
        if (this.videoIds(content).length) content = await this.addVideos(content);
        const result = await this.saveLinkedMap(job.mapId, name, content, {});
        this.failedAutoSaves.delete(fileId);
        this.onAutoSaved?.(job.mapId, name, result.name);
      } catch (error) {
        if (error.code === 'DRIVE_RECONNECT' && this.needsReconnect && this.autoSaveMinutes && !this.autoSaveJobs.has(fileId)) {
          job.paused = true;
          this.autoSaveJobs.set(fileId, job);
        } else {
          this.failedAutoSaves.add(fileId);
          this.onAutoSaveError?.(error);
        }
      } finally {
        this.autoSavesRunning.delete(fileId);
        const next = this.autoSaveJobs.get(fileId);
        if (next?.due) this.scheduleAutoSave(fileId, next, this.failedAutoSaves.has(fileId) ? undefined : 0);
      }
    }, delay);
  }

  async reserveFileId() {
    const response = await this.request('https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive');
    const data = await response.json();
    if (!response.ok || !data.ids?.[0]) {
      throw new Error(data.error?.message || 'Không thể tạo mã tệp trên Google Drive.');
    }
    return requireDriveId(data.ids[0]);
  }

  // Serialize snapshots in submission order. Web Locks also coordinates open tabs.
  // Unless overwrite is set, a file changed elsewhere since our last read is left alone.
  async saveLinkedMap(mapId, name, content, options, overwrite = false) {
    const version = this.authVersion;
    const edits = this.edits;
    const checkSession = () => {
      if (version !== this.authVersion) throw driveError('DRIVE_CHANGED', 'Google Drive session changed.');
      if (!this.isConnected()) throw reconnectError();
    };
    const upload = async () => {
      checkSession();
      let link = this.getMapLink(mapId);
      for (const id of [link.fileId, link.reservedId, link.folderId]) {
        if (id != null) requireDriveId(id);
      }
      if (!link.fileId && !link.reservedId) {
        link = { ...link, reservedId: await this.reserveFileId() };
        checkSession();
        // Persist before uploading so a lost response or reload can retry the same ID.
        this.setMapLink(mapId, link);
      }
      let fileName = name;
      if (link.fileId && link.md5) {
        const meta = await this.getFileMeta(link.fileId, link.resourceKey);
        if (!overwrite && meta.md5Checksum && meta.md5Checksum !== link.md5) {
          throw driveError('DRIVE_CONFLICT', 'The Drive file was changed elsewhere.');
        }
        // Renamed on Drive but not here: saving must not bring the old name back.
        if (link.name && meta.name && meta.name !== link.name && mapTitle(link.name) === mapTitle(name)) fileName = meta.name;
      }
      const hints = await options;
      checkSession();
      const result = await this.saveFile(fileName, content, link.fileId, {
        ...hints, createId: link.reservedId, folderId: link.folderId, resourceKey: link.resourceKey
      });
      checkSession();
      this.setMapLink(mapId, {
        fileId: link.fileId || requireDriveId(result.id),
        resourceKey: link.resourceKey,
        md5: result.md5Checksum,
        name: result.name,
        account: this.loginHint || undefined,
        edited: this.edits !== edits || undefined
      });
      return result;
    };

    if (globalThis.navigator?.locks) {
      return navigator.locks.request(`mindflow-drive-save-${mapId}`, upload);
    }
    const previous = this.mapSaves.get(mapId) || Promise.resolve();
    const next = previous.catch(() => {}).then(upload);
    this.mapSaves.set(mapId, next);
    try {
      return await next;
    } finally {
      if (this.mapSaves.get(mapId) === next) this.mapSaves.delete(mapId);
    }
  }

  /**
   * Save or update mindmap file on Google Drive with custom thumbnail, indexable text, and metadata.
   * ALWAYS uses uploadType=multipart for both POST and PATCH so thumbnail and indexable text
   * travel with the file content in a single request.
   *
   * @param {string} filename 
   * @param {string|Object} contentString 
   * @param {string|null} [driveFileId=null] If specified, updates existing file via PATCH
   * @param {Object} [opts={}]
   * @param {string} [opts.thumbnailBase64Url] URL-safe base64 encoded thumbnail image data
   * @param {string} [opts.thumbnailMimeType='image/png']
   * @param {string} [opts.indexableText] Full-text searchable content
   * @param {string} [opts.folderId] Parent folder ID (only applied when creating new file)
   * @returns {Promise<Object>} File resource with id, name, hasThumbnail, thumbnailLink
   */
  async saveFile(filename, contentString, driveFileId = null, opts = {}) {
    if (driveFileId != null) requireDriveId(driveFileId);
    if (opts.createId != null) requireDriveId(opts.createId);
    if (opts.folderId != null) requireDriveId(opts.folderId);
    let targetName = filename;
    if (!targetName.endsWith('.mindflow') && !targetName.endsWith('.json')) {
      targetName = `${targetName}.mindflow`;
    }

    const fileMeta = {
      name: targetName,
      mimeType: MINDFLOW_MIME
    };

    if (!driveFileId && opts.createId) fileMeta.id = opts.createId;

    // Folder destination (only when creating new file)
    if (!driveFileId && opts?.folderId) {
      fileMeta.parents = [opts.folderId];
    }

    // Google Drive custom content hints (thumbnail & indexable full-text)
    const contentHints = {};
    if (opts?.thumbnailBase64Url) {
      contentHints.thumbnail = {
        image: opts.thumbnailBase64Url,
        mimeType: opts.thumbnailMimeType || 'image/png'
      };
    }
    if (opts?.indexableText) {
      // Drive v3 accepts one UTF-8 string up to 128 KB, including multi-byte characters.
      const bytes = new Uint8Array(128_000);
      const { read } = new TextEncoder().encodeInto(opts.indexableText, bytes);
      contentHints.indexableText = opts.indexableText.slice(0, read);
    }
    if (Object.keys(contentHints).length > 0) {
      fileMeta.contentHints = contentHints;
    }

    const video = typeof contentString?.stream === 'function'; // A Blob, unlike other maps.
    const content = video || typeof contentString === 'string' ? contentString : JSON.stringify(contentString);

    // RFC 2046 multipart body
    const boundary = 'foo_bar_baz_mindflow';
    const delimiter = "\r\n--" + boundary + "\r\n";
    const close_delim = "\r\n--" + boundary + "--";

    const parts = [
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(fileMeta) +
      delimiter +
      'Content-Type: application/json\r\n\r\n',
      content,
      close_delim
    ];
    const body = video ? new Blob(parts) : parts.join('');

    const url = driveFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(driveFileId)}?uploadType=multipart&fields=id,name,md5Checksum,hasThumbnail,thumbnailLink`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,md5Checksum,hasThumbnail,thumbnailLink`;

    const method = driveFileId ? 'PATCH' : 'POST';

    const fileHeaders = driveFileId && this._headers(driveFileId, opts.resourceKey);
    const res = video && await this.sendLargeFile(url, method, fileHeaders, fileMeta, content) || await this.request(url, {
      method,
      headers: {
        ...fileHeaders,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: body
    });

    if (driveFileId && res.status === 404) {
      throw driveError('DRIVE_MISSING_FILE', 'Tệp không còn trên Drive hoặc tài khoản hiện tại không có quyền. Hãy kiểm tra tệp, tài khoản và Client ID đã dùng khi tạo tệp.');
    }
    if (res.status === 409 && !driveFileId && opts.createId) {
      // Drive already accepted an earlier POST with our pre-generated ID.
      return this.saveFile(filename, contentString, opts.createId, opts);
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || `Failed to ${driveFileId ? 'update' : 'save'} .mindflow file on Google Drive`);
    }

    return await res.json();
  }

  /**
   * Google asks for a resumable upload above 5 MB, which a map with a video soon reaches.
   * @returns {Promise<Response|null>} null if the content could not be sent this way
   */
  async sendLargeFile(url, method, headers, fileMeta, content) {
    const start = await this.request(url.replace('uploadType=multipart', 'uploadType=resumable'), {
      method,
      headers: { ...headers, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/json' },
      body: JSON.stringify(fileMeta)
    });
    if (!start.ok) return start;
    const address = start.headers.get('Location');
    return address && this.request(address, { method: 'PUT', body: content }).catch(error => {
      if (error instanceof TypeError) return null; // The connection failed. The caller sends it in one request.
      throw error;
    });
  }

  /**
   * List maps on Google Drive, newest first, including ones shared by other people.
   * With the whole Drive in reach, plain .json files are left out: most belong to other apps.
   */
  async listFiles() {
    this.folders.clear();
    const maps = `(name contains '.mindflow' or mimeType = '${MINDFLOW_MIME}')`;
    const [files, shared] = await Promise.all([
      this.queryFiles(`${maps} and mimeType != '${FOLDER_MIME}'`),
      this.listSharedFolders(maps).catch(error => {
        if (['DRIVE_RECONNECT', 'DRIVE_CHANGED'].includes(error.code)) throw error;
        console.warn('Could not read shared folders:', error);
        return [];
      })
    ]);
    // Drive matches whole words of a name, so "mindflow" alone also finds folders and other documents.
    return [...new Map([...files, ...shared].map(file => [file.id, file])).values()]
      .filter(({ name, mimeType }) => mimeType === MINDFLOW_MIME || (mimeType !== FOLDER_MIME && /\.mindflow$/i.test(name)))
      .sort((a, b) => (b.modifiedTime || '').localeCompare(a.modifiedTime || ''));
  }

  /** Drive marks only the top folder as shared with me, so walk down to the maps inside it. */
  async listSharedFolders(maps) {
    const found = [];
    const seen = new Set();
    let level = await this.queryFiles(`sharedWithMe = true and mimeType = '${FOLDER_MIME}'`);
    while (level.length) {
      const ids = level.map(folder => requireDriveId(folder.id)).filter(id => !seen.has(id)).slice(0, MAX_SHARED_FOLDERS - seen.size);
      ids.forEach(id => seen.add(id));
      const chunks = [];
      for (let i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
      const items = (await Promise.all(chunks.map(chunk => this.queryFiles(
        `(${chunk.map(id => `'${id}' in parents`).join(' or ')}) and (mimeType = '${FOLDER_MIME}' or ${maps})`)))).flat();
      level = items.filter(item => item.mimeType === FOLDER_MIME);
      found.push(...items.filter(item => item.mimeType !== FOLDER_MIME));
    }
    return found;
  }

  /**
   * The folders that lead to a listed file, outermost first.
   * @returns {Promise<{names: string[], inMyDrive: boolean}>} names leaves out My Drive itself
   */
  async folderPath(file) {
    const names = [];
    let id = file.parents?.[0];
    const rootId = id && (await this.readFolder('root'))?.id;
    while (id && id !== rootId && names.length < 50) {
      const folder = await this.readFolder(id);
      if (!folder) break;
      names.unshift(folder.name);
      id = folder.parents?.[0];
    }
    return { names, inMyDrive: Boolean(id && id === rootId) };
  }

  /** Where a file is in Drive now, read again so a move or rename shows. */
  async fileLocation(fileId, resourceKey) {
    this.folders.clear();
    const file = await this.getFileMeta(fileId, resourceKey);
    return { name: file.name, folderId: file.parents?.[0], ownedByMe: file.ownedByMe, ...await this.folderPath(file) };
  }

  /** Files of one folder share its lookup. A folder this account may not open gives null. */
  readFolder(id) {
    if (!this.folders.has(id)) {
      this.folders.set(id, this.request(`https://www.googleapis.com/drive/v3/files/${requireDriveId(id)}?fields=id,name,parents`)
        .then(res => {
          if (res.ok) return res.json();
          if (res.status === 404) return null;
          throw new Error(`Failed to read folder: ${res.status}`);
        }));
    }
    return this.folders.get(id);
  }

  async queryFiles(query) {
    const files = [];
    let pageToken = '';
    do {
      const params = new URLSearchParams({
        q: `${query} and trashed = false`,
        fields: 'nextPageToken,files(id,name,mimeType,parents,modifiedTime,ownedByMe,owners(displayName),capabilities(canEdit))',
        pageSize: 1000, orderBy: 'modifiedTime desc', ...(pageToken && { pageToken })
      });
      const res = await this.request(`https://www.googleapis.com/drive/v3/files?${params}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error?.message || 'Failed to list Google Drive files');
      files.push(...(data.files || []));
      pageToken = data.nextPageToken;
    } while (pageToken);
    return files;
  }

  /**
   * Load file content from Google Drive
   */
  async loadFile(fileId) {
    const text = await this.downloadFileText(fileId);
    try {
      return JSON.parse(text);
    } catch (e) {
      return text;
    }
  }

  onChange(cb) {
    this.listeners.push(cb);
  }

  notify() {
    this.listeners.forEach(cb => cb({ isConnected: this.isConnected(), user: this.user }));
  }
}
