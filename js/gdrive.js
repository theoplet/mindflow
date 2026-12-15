/**
 * Google Drive API Integration module for MindFlow
 * Handles Google OAuth 2.0 authentication and Drive REST API v3 operations.
 */

export const MINDFLOW_MIME = 'application/vnd.mindflow+json';
export const DRIVE_AUTO_SAVE_MINUTES = [0, 1, 5, 10, 15, 30];
export const DRIVE_SCOPES = 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.install';

export class GDrive {
  constructor() {
    this.clientId = localStorage.getItem('mindflow_gdrive_client_id') || '';
    this.token = localStorage.getItem('mindflow_gdrive_token') || sessionStorage.getItem('mindflow_gdrive_token') || '';
    this.expiresAt = Number(localStorage.getItem('mindflow_gdrive_expires_at')) || 0;
    this.user = null;
    this.listeners = [];
    this.mapSaves = new Map();
    this.autoSaveMinutes = 0;
    this.autoSaveJobs = new Map();
  }

  init() {
    if (this.isConnected()) this.fetchUserProfile().catch(() => {});
  }

  setClientId(clientId) {
    if (this.clientId !== clientId && this.token) this.disconnect();
    this.clientId = clientId;
    localStorage.setItem('mindflow_gdrive_client_id', clientId);
  }

  hasClientId() {
    return Boolean(this.clientId && this.clientId.trim().length > 0);
  }

  isConnected() {
    return Boolean(this.token && (!this.expiresAt || Date.now() < this.expiresAt));
  }

  async authorize(loginHint = '') {
    if (!this.hasClientId()) throw new Error('Hãy nhập và lưu OAuth Client ID.');
    const oauth = window.google?.accounts?.oauth2;
    if (!oauth) throw new Error('Chưa tải được Google Identity Services. Hãy kiểm tra kết nối rồi mở lại Mindflow.');
    const response = await new Promise((resolve, reject) => {
      const client = oauth.initTokenClient({
        client_id: this.clientId,
        scope: DRIVE_SCOPES,
        login_hint: loginHint || undefined,
        callback: result => result.error ? reject(new Error(result.error_description || result.error)) : resolve(result),
        error_callback: error => reject(new Error(error.type === 'popup_closed'
          ? 'Bạn đã đóng cửa sổ đăng nhập Google.' : 'Không mở được cửa sổ đăng nhập. Hãy cho phép cửa sổ bật lên của Mindflow.'))
      });
      client.requestAccessToken(loginHint ? { prompt: '' } : {});
    });
    if (!response.access_token || (response.scope && !response.scope.split(' ').includes('https://www.googleapis.com/auth/drive.file'))) {
      throw new Error('Hãy kết nối lại và cấp quyền mở, lưu tệp Mindflow trên Google Drive.');
    }
    return this.setToken(response.access_token, response.expires_in);
  }

  async ensureToken(loginHint = '') {
    if (!this.isConnected()) await this.authorize(loginHint);
    return this.token;
  }

  /**
   * Build headers for Google Drive API requests, setting X-Goog-Drive-Resource-Keys if provided.
   * @param {string} [fileId] Drive file ID
   * @param {string} [resourceKey] Drive resource key
   * @param {Record<string, string>} [extraHeaders] Extra headers to include
   * @returns {Record<string, string>}
   */
  _headers(fileId, resourceKey, extraHeaders = {}) {
    const headers = {
      Authorization: `Bearer ${this.token}`,
      ...extraHeaders
    };
    if (fileId && resourceKey) {
      const keyHeader = resourceKey.includes('/') ? resourceKey : `${fileId}/${resourceKey}`;
      headers['X-Goog-Drive-Resource-Keys'] = keyHeader;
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
    if (!this.isConnected()) throw new Error('Not connected to Google Drive');

    const headers = this._headers(fileId, resourceKey);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,parents,modifiedTime`, {
      headers
    });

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
    if (!this.isConnected()) throw new Error('Not connected to Google Drive');

    const headers = this._headers(fileId, resourceKey);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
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

  /**
   * Set Token manually (if user pastes access token directly)
   */
  async setToken(token, lifetimeSeconds = 0) {
    this.expiresAt = Number(lifetimeSeconds) > 0 ? Date.now() + Number(lifetimeSeconds) * 1000 : 0;
    localStorage.setItem('mindflow_gdrive_expires_at', String(this.expiresAt));
    this.token = token;
    localStorage.setItem('mindflow_gdrive_token', token);
    sessionStorage.setItem('mindflow_gdrive_token', token);
    try {
      return await this.fetchUserProfile();
    } catch (error) {
      if (token === this.token) this.disconnect();
      throw error;
    }
  }

  /**
   * Disconnect Google Drive
   */
  disconnect() {
    for (const fileId of this.autoSaveJobs.keys()) this.cancelAutoSave(fileId);
    this.token = '';
    this.expiresAt = 0;
    localStorage.removeItem('mindflow_gdrive_expires_at');
    this.user = null;
    localStorage.removeItem('mindflow_gdrive_token');
    sessionStorage.removeItem('mindflow_gdrive_token');
    this.notify();
  }

  /**
   * Read the connected account through the same Drive API used for saves.
   */
  async fetchUserProfile() {
    if (!this.token) return null;
    const token = this.token;
    const response = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (token !== this.token) return null;
    if (!response.ok) {
      this.checkAuthorization(response, token);
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error?.message || 'Không thể đọc thông tin tài khoản Google Drive.');
    }
    const { user } = await response.json();
    if (token !== this.token) return null;
    this.user = { name: user?.displayName, email: user?.emailAddress, picture: user?.photoLink };
    this.notify();
    return this.user;
  }

  checkAuthorization(response, token) {
    if (response.status !== 401) return;
    if (this.token === token) this.disconnect();
    throw new Error('Phiên Google Drive đã hết hạn. Bấm Lưu lên Drive để kết nối lại.');
  }

  getMapLink(mapId) {
    return JSON.parse(localStorage.getItem(`mindflow_drive_link_${mapId}`)) || {};
  }

  setMapLink(mapId, link) {
    localStorage.setItem(`mindflow_drive_link_${mapId}`, JSON.stringify(link));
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
    if (!this.autoSaveMinutes || !this.isConnected()) return;
    const fileId = this.getMapLink(mapId).fileId;
    if (!fileId) return;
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
    const job = this.autoSaveJobs.get(fileId);
    if (!job) return;
    clearTimeout(job.timer);
    this.autoSaveJobs.delete(fileId);
  }

  scheduleAutoSave(fileId, job) {
    job.timer = setTimeout(async () => {
      this.autoSaveJobs.delete(fileId);
      if (!this.isConnected() || this.getMapLink(job.mapId).fileId !== fileId) return;
      try {
        const { name, tree } = job;
        const content = JSON.stringify({ version: '1.0', name, savedAt: new Date().toISOString(), tree });
        await this.saveLinkedMap(job.mapId, name, content, {});
      } catch (error) {
        this.onAutoSaveError?.(error);
      }
    }, this.autoSaveMinutes * 60_000);
  }

  async reserveFileId() {
    const token = this.token;
    const response = await fetch('https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive', {
      headers: this._headers()
    });
    this.checkAuthorization(response, token);
    const data = await response.json();
    if (!response.ok || !data.ids?.[0]) {
      throw new Error(data.error?.message || 'Không thể tạo mã tệp trên Google Drive.');
    }
    return data.ids[0];
  }

  // Serialize snapshots in submission order. Web Locks also coordinates open tabs.
  async saveLinkedMap(mapId, name, content, options) {
    const upload = async () => {
      let link = this.getMapLink(mapId);
      if (!link.fileId && !link.reservedId) {
        link = { ...link, reservedId: await this.reserveFileId() };
        // Persist before uploading so a lost response or reload can retry the same ID.
        this.setMapLink(mapId, link);
      }
      const hints = await options;
      const result = await this.saveFile(name, content, link.fileId, {
        ...hints, createId: link.reservedId, folderId: link.folderId
      });
      if (!link.fileId) this.setMapLink(mapId, { fileId: result.id });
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
    if (!this.isConnected()) throw new Error('Not connected to Google Drive');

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
      const bytes = new Uint8Array(128_000);
      const { read } = new TextEncoder().encodeInto(opts.indexableText, bytes);
      contentHints.indexableText = opts.indexableText.slice(0, read);
    }
    if (Object.keys(contentHints).length > 0) {
      fileMeta.contentHints = contentHints;
    }

    const content = typeof contentString === 'string' ? contentString : JSON.stringify(contentString);

    // RFC 2046 multipart body
    const boundary = 'foo_bar_baz_mindflow';
    const delimiter = "\r\n--" + boundary + "\r\n";
    const close_delim = "\r\n--" + boundary + "--";

    const body =
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(fileMeta) +
      delimiter +
      'Content-Type: application/json\r\n\r\n' +
      content +
      close_delim;

    const url = driveFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(driveFileId)}?uploadType=multipart&fields=id,name,hasThumbnail,thumbnailLink`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,hasThumbnail,thumbnailLink`;

    const method = driveFileId ? 'PATCH' : 'POST';

    const token = this.token;
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`
      },
      body: body
    });

    this.checkAuthorization(res, token);
    if (res.status === 409 && !driveFileId && opts.createId) {
      // Drive already accepted an earlier POST with our pre-generated ID.
      return this.saveFile(filename, contentString, opts.createId, opts);
    }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (driveFileId && res.status === 404) {
        throw new Error('Tài khoản hoặc ứng dụng Google hiện tại không truy cập được tệp đã liên kết. Hãy kiểm tra tệp trên Drive rồi kết nối bằng tài khoản và Client ID đã tạo tệp.');
      }
      throw new Error(err.error?.message || `Failed to ${driveFileId ? 'update' : 'save'} .mindflow file on Google Drive`);
    }

    return await res.json();
  }

  /**
   * List files saved on Google Drive (.mindflow and .json files)
   */
  async listFiles() {
    if (!this.isConnected()) throw new Error('Not connected to Google Drive');

    const q = encodeURIComponent(`(name contains '.mindflow' or name contains '.json' or mimeType = '${MINDFLOW_MIME}' or mimeType = 'application/json') and trashed = false`);
    const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,size)&orderBy=modifiedTime desc`, {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${this.token}` }
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error?.message || 'Failed to list Google Drive files');
    }

    const data = await res.json();
    return data.files || [];
  }

  /**
   * Load file content from Google Drive
   */
  async loadFile(fileId) {
    if (!this.isConnected()) throw new Error('Not connected to Google Drive');

    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${this.token}` }
    });

    if (!res.ok) {
      throw new Error('Failed to download file from Google Drive');
    }

    const text = await res.text();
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
