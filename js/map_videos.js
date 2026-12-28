/**
 * Videos inside a map. The text of a node only holds a cover picture with the ID of its video,
 * so undo steps, timed saves and maps without a video stay as light as before. The videos are
 * kept once in this browser, and join the map in its .mindflow file, under "videos".
 */
import { $, showToast } from './utils.js';

// All videos of one map together. A browser cannot hold a text over 512 MB, and a file is read as
// one text in which videos take a third more room, so a heavier file could never be opened again.
export const MAX_MAP_MB = 370;
const COVER_SIDE = 640;
const READ_TIMEOUT = 20_000;
const UNUSED_AFTER = 24 * 60 * 60_000;
const idPattern = /^[0-9a-f]{32}$/;
const dataPattern = /^data:(video\/[\w.+-]+)(?:;[^,;]*)*;base64,/i;

/** Every video by ID. Those that the browser could not store last until the page closes. */
const known = new Set();
const unsaved = new Map();
const encoded = new Map();
let database;

function openDatabase() {
  return database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('mindflow_videos', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('videos', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = null;
    throw error;
  });
}

async function transact(mode, act) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('videos', mode);
    const request = act(tx.objectStore('videos'));
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

/** Learn which videos this browser has, also after another tab stored one. */
async function refreshKnown() {
  try {
    for (const id of await transact('readonly', store => store.getAllKeys())) known.add(id);
  } catch { /* Without a database, videos last until the page closes. */ }
}

export const hasVideo = id => known.has(id);

/** Keep a video. Its ID comes from its content, so the same video is stored once. */
async function storeVideo(blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const id = Array.from(hash.slice(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  let stored = true;
  try {
    await transact('readwrite', store => store.put({ id, blob, added: Date.now() }));
  } catch (error) {
    console.warn('The video could not be stored in this browser:', error);
    unsaved.set(id, blob);
    stored = false;
  }
  known.add(id);
  return { id, stored };
}

async function readVideo(id) {
  if (unsaved.has(id)) return unsaved.get(id);
  try {
    return (await transact('readonly', store => store.get(id)))?.blob || null;
  } catch {
    return null;
  }
}

/** The IDs of the videos used in a map, given as an object or as its JSON. */
export function videoIds(map) {
  const text = typeof map === 'string' ? map : JSON.stringify(map) || '';
  return [...new Set(Array.from(text.matchAll(/data-mindflow-video=\\?"([0-9a-f]{32})\\?"/g), match => match[1]))];
}

async function videosSize(ids) {
  const videos = await Promise.all(ids.map(readVideo));
  return videos.reduce((sum, blob) => sum + (blob?.size || 0), 0);
}

const tooHeavy = size => size > MAX_MAP_MB * 1024 * 1024;

async function encodeVideo(id) {
  if (encoded.has(id)) return encoded.get(id);
  const blob = await readVideo(id);
  if (!blob) return null;
  const text = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const part = new Blob([text]);
  encoded.set(id, part);
  return part;
}

/**
 * Add the videos to the JSON of a map file. Without a video the same string comes back.
 * @param {string} json
 * @param {boolean} [partial] leave out a video that this browser does not have, instead of failing
 * @returns {Promise<string|Blob>}
 */
export async function addVideos(json, partial = false) {
  const parts = [];
  const ids = videoIds(json);
  if (tooHeavy(await videosSize(ids))) throw Object.assign(new Error('The videos are too heavy for one map file.'), { code: 'VIDEO_TOO_HEAVY' });
  for (const id of ids) {
    const video = await encodeVideo(id);
    if (video) parts.push(parts.length ? ',' : '', `"${id}":"`, video, '"');
    else if (!partial) throw Object.assign(new Error('A video of this map is not in this browser.'), { code: 'VIDEO_MISSING' });
  }
  if (!parts.length) return json;
  return new Blob([json.slice(0, json.lastIndexOf('}')), ',"videos":{', ...parts, '}}'], { type: 'application/json' });
}

/** Move the videos of an opened map file into this browser. */
export async function takeVideos(file) {
  const videos = file?.videos;
  if (!videos || typeof videos !== 'object') return;
  delete file.videos;
  let stored = true;
  for (const [id, data] of Object.entries(videos)) {
    if (!idPattern.test(id) || typeof data !== 'string' || !dataPattern.test(data)) continue;
    try {
      const type = dataPattern.exec(data)[1];
      const bytes = await (await fetch(data)).arrayBuffer();
      stored = (await storeVideo(new Blob([bytes], { type }))).stored && stored;
    } catch (error) {
      console.warn('A video in this file could not be read:', error);
    }
  }
  if (!stored) document.dispatchEvent(new CustomEvent('mindflow:videonotstored'));
}

/** Delete the videos that no map in this browser uses. Recent ones may still be undone or pasted. */
export async function dropUnusedVideos(maps) {
  const used = new Set(maps.flatMap(videoIds));
  const old = [];
  await transact('readonly', store => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (!used.has(cursor.key) && Date.now() - cursor.value.added > UNUSED_AFTER) old.push(cursor.key);
      cursor.continue();
    };
  });
  if (!old.length) return;
  await transact('readwrite', store => { old.forEach(id => store.delete(id)); });
  for (const id of old) {
    known.delete(id);
    encoded.delete(id);
  }
}

function drawCover(video) {
  const scale = Math.min(1, COVER_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  const width = canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, 0, 0, width, height);
  // The play sign is part of the picture, so exported maps show it too.
  const radius = Math.min(width, height) * 0.16;
  ctx.translate(width / 2, height / 2);
  ctx.fillStyle = 'rgba(15, 10, 30, .72)';
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.moveTo(-radius * 0.32, -radius * 0.5);
  ctx.lineTo(radius * 0.55, 0);
  ctx.lineTo(-radius * 0.32, radius * 0.5);
  ctx.fill();
  const webp = canvas.toDataURL('image/webp', 0.85);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.85);
}

/** A picture of the video near its start. Fails if this browser cannot play the video. */
async function makeCover(blob) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  const reached = event => new Promise((resolve, reject) => {
    video.addEventListener(event, resolve, { once: true });
    video.addEventListener('error', () => reject(video.error), { once: true });
    setTimeout(reject, READ_TIMEOUT, new Error('The video took too long to read'));
  });
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const loaded = reached('loadeddata');
    video.src = url;
    await loaded;
    if (!video.videoWidth) throw new Error('No picture in this video');
    // Recordings often start with an empty frame.
    if (video.duration > 1) {
      const moved = reached('seeked');
      video.currentTime = 0.5;
      await moved;
    }
    return drawCover(video);
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** The first video among pasted, dropped or chosen files. */
export const videoFile = files => Array.from(files || []).find(file => file.type.startsWith('video/'));

function openPlayer(blob, label) {
  const dialog = document.createElement('dialog');
  dialog.className = 'mf-dialog video-dialog';
  const video = document.createElement('video');
  video.controls = video.autoplay = video.playsInline = true;
  const url = video.src = URL.createObjectURL(blob);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn btn-secondary';
  close.textContent = label;
  close.addEventListener('click', () => dialog.close());
  const footer = document.createElement('footer');
  footer.append(close);
  dialog.append(video, footer);
  // The keys belong to the player, not to the map behind it.
  dialog.addEventListener('keydown', event => event.stopPropagation());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    video.pause();
    URL.revokeObjectURL(url);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
}

export function initVideos(app) {
  const t = key => app.i18n.t(key);
  const warnNotStored = () => showToast(t('video.notStored'), 'error', 9000);
  document.addEventListener('mindflow:videonotstored', warnNotStored);
  refreshKnown();
  window.addEventListener('focus', refreshKnown);

  /** A map opened from this browser's copy may lack videos that its Drive file still has. */
  async function fetchFromDrive() {
    const { fileId, resourceKey } = app.gdrive.getMapLink(app.currentMapId);
    if (!fileId || !app.gdrive.isConnected()) return;
    try {
      await takeVideos(JSON.parse(await app.gdrive.downloadFileText(fileId, resourceKey)));
    } catch (error) {
      console.warn('The videos could not be read from Drive:', error);
    }
  }

  async function play(id) {
    let blob = await readVideo(id);
    if (!blob) {
      await fetchFromDrive();
      blob = await readVideo(id);
    }
    if (blob) openPlayer(blob, t('general.close'));
    else showToast(t('video.missing'), 'error', 7000);
  }

  /** The content of the map's Drive file, or null if the person keeps the file as it is. */
  async function contentForDrive(json) {
    const complete = () => addVideos(json).catch(error => {
      if (error.code !== 'VIDEO_MISSING') throw error;
      return null;
    });
    let content = await complete();
    if (content) return content;
    await fetchFromDrive();
    content = await complete();
    return content || (confirm(t('video.saveWithout')) ? addVideos(json, true) : null);
  }

  async function place(file, range, session) {
    // The videos of the map, and those just added in the open editor.
    const ids = videoIds(JSON.stringify(app.mindmap.toJSON()) + $('#right-editor-content').innerHTML);
    if (tooHeavy(file.size + await videosSize(ids))) {
      showToast(t('video.large').replace('{n}', MAX_MAP_MB), 'error', 9000);
      return;
    }
    showToast(t('video.reading'), 'info', 3000);
    let cover;
    try {
      cover = await makeCover(file);
    } catch (error) {
      console.warn('The video could not be read:', error);
      showToast(t('video.unreadable'), 'error', 9000);
      return;
    }
    const { id, stored } = await storeVideo(new Blob([file], { type: file.type }));
    if (app.imageSession !== session || !app.editingRightNodeId) return;
    app.insertEditorImageSources($('#right-editor-content'), range, [{ src: cover, width: 320, alt: file.name, video: id }]);
    if (stored) showToast(t('video.added').replace('{n}', (file.size / 1024 / 1024).toFixed(1)), 'success', 5000);
    else warnNotStored();
  }

  /** Put a video in the open editor. Saving the node waits for it, as for a picture. */
  function insert(file, range) {
    const session = app.imageSession;
    const job = place(file, range?.cloneRange(), session).catch(error => {
      console.error('The video could not be added:', error);
      showToast(t('toast.error'), 'error');
    });
    session.pending.add(job);
    return job.finally(() => session.pending.delete(job));
  }

  app.renderer.onVideoPlay = play;
  $('#right-editor-content').addEventListener('dblclick', event => {
    const id = event.target.dataset?.mindflowVideo;
    if (id) play(id);
  });

  // Nodes of a frozen map do not take clicks, but watching a video is still viewing.
  const canvas = $('#mindmap-canvas');
  let pressed = null;
  canvas.addEventListener('pointerdown', event => { pressed = event; }, true);
  canvas.addEventListener('click', event => {
    if (!document.body.classList.contains('map-frozen') || !pressed ||
        Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > 6) return;
    const button = Array.from(canvas.querySelectorAll('.video-play')).findLast(item => {
      const box = item.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    });
    if (button) play(button.dataset.video);
  }, true);

  return { insert, contentForDrive };
}
