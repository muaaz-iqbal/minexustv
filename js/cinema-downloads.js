/* Mizanflix Cinema — authorized direct-media offline library.
   Loads as an ES module. No third-party download-page scraping, embed proxying,
   DRM bypass, or automatic background fetch after the tab has been closed. */
import {
  MAX_DIRECT_DOWNLOAD_BYTES,
  buildDownloadPath,
  formatBytes,
  isDirectFileSource,
  makeDownloadId,
  normalizeDownloadSettings,
  sanitizeDownloadFilename
} from './media-downloads-core.mjs';

const win = typeof window !== 'undefined' ? window : globalThis;
const DB_NAME = 'mizanflix-cinema-offline';
const STORE = 'videos';
const listeners = new Set();
const removed = new Set();
let settings = normalizeDownloadSettings(win.MXFX && win.MXFX._state && win.MXFX._state.downloadSettings);
let dbPromise = null;
let processing = null;
let active = null;
let modal = null;
let objectUrl = null;
let initialized = false;

const esc = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const now = () => Date.now();

function emit() {
  for (const listener of listeners) {
    try { listener(); } catch (_) { /* a UI listener must not stop the queue */ }
  }
  if (modal && modal.classList.contains('open')) renderLibrary().catch(() => {});
}

function openDb() {
  if (dbPromise) return dbPromise;
  if (!win.indexedDB) return Promise.reject(new Error('indexeddb_unavailable'));
  dbPromise = new Promise((resolve, reject) => {
    let request;
    try { request = win.indexedDB.open(DB_NAME, 1); } catch (error) { reject(error); return; }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('indexeddb_open_failed'));
    request.onblocked = () => reject(new Error('indexeddb_blocked'));
  }).catch((error) => { dbPromise = null; throw error; });
  return dbPromise;
}

function runTx(mode, operation) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    let tx;
    let result;
    try {
      tx = db.transaction(STORE, mode);
      result = operation(tx.objectStore(STORE));
    } catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(result && typeof result === 'object' && 'result' in result ? result.result : result);
    tx.onerror = () => reject(tx.error || new Error('indexeddb_transaction_failed'));
    tx.onabort = () => reject(tx.error || new Error('indexeddb_transaction_aborted'));
  }));
}

const getRecord = (id) => runTx('readonly', (store) => store.get(id));
const putRecord = (record) => runTx('readwrite', (store) => store.put(record));
const deleteRecord = (id) => runTx('readwrite', (store) => store.delete(id));
const getAllRecords = () => runTx('readonly', (store) => store.getAll());

function publicRecord(record) {
  if (!record) return null;
  const { blob, ...metadata } = record;
  return { ...metadata, hasBlob: Boolean(blob), size: blob ? blob.size : Number(record.size) || 0 };
}

function cleanItem(item) {
  const data = item && typeof item === 'object' ? item : { id: item == null ? '' : String(item) };
  const result = {};
  for (const key of ['id', 'imdbId', 'tmdbId', 'title', 'type', 'season', 'episode', 'year', 'poster', 'backdrop']) {
    const value = data[key];
    if (value == null || !['string', 'number', 'boolean'].includes(typeof value)) continue;
    result[key] = typeof value === 'string' ? value.slice(0, 240) : value;
  }
  result.title = String(result.title || result.id || 'Mizanflix video').slice(0, 160);
  if (!result.id) result.id = String(result.imdbId || result.tmdbId || result.title || 'unknown').slice(0, 240);
  result.type = result.type === 'series' || result.type === 'episode' ? 'series' : 'movie';
  return result;
}

function makeRecord(item, source, status = 'queued') {
  const data = cleanItem(item);
  const id = makeDownloadId(data, source);
  const timestamp = now();
  return {
    id,
    item: data,
    source: {
      url: source.url,
      type: String(source.type || 'mp4').toLowerCase(),
      server: String(source.server || '').slice(0, 80),
      key: String(source.key || '').slice(0, 80),
      quality: String(source.quality || settings.quality || 'auto').slice(0, 30),
      language: String(source.language || source.lang || settings.audio || 'auto').slice(0, 40)
    },
    filename: sanitizeDownloadFilename(data.title, source),
    status,
    progress: 0,
    received: 0,
    total: 0,
    size: 0,
    error: '',
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

function friendlyError(error) {
  const code = String(error && error.message || error || 'failed');
  const messages = {
    downloads_disabled: 'Downloads are disabled by the administrator.',
    unsupported_source: 'Only direct MP4/WebM sources can be downloaded.',
    too_large: 'This file exceeds the configured download limit.',
    host_not_allowed: 'This host is not approved for downloads.',
    blocked_host: 'This host is blocked by the media security policy.',
    not_media: 'The source did not return a media file.',
    upstream_unreachable: 'The source server could not be reached.',
    indexeddb_unavailable: 'This browser does not support offline storage.'
  };
  return messages[code] || (code.startsWith('HTTP_') ? `Download failed (HTTP ${code.slice(5)}).` : code);
}

async function saveBlob(item, source, blob) {
  if (!isDirectFileSource(source)) throw new Error('unsupported_source');
  if (!blob || typeof blob.size !== 'number') throw new Error('invalid_blob');
  const mime = String(blob.type || '').split(';', 1)[0].trim().toLowerCase();
  if (!['video/mp4', 'video/webm', 'application/mp4', 'application/octet-stream', 'binary/octet-stream'].includes(mime)) throw new Error('not_media');
  const data = cleanItem(item);
  const id = makeDownloadId(data, source);
  const previous = await getRecord(id);
  const base = makeRecord(data, source, 'complete');
  const record = {
    ...base,
    ...(previous && previous.createdAt ? { createdAt: previous.createdAt } : {}),
    blob,
    status: 'complete',
    progress: 100,
    received: blob.size,
    total: blob.size,
    size: blob.size,
    error: '',
    updatedAt: now()
  };
  await putRecord(record);
  removed.delete(id);
  emit();
  return publicRecord(record);
}

async function queue(item, source) {
  if (!settings.enabled) throw new Error('downloads_disabled');
  if (!isDirectFileSource(source)) throw new Error('unsupported_source');
  const data = cleanItem(item);
  const id = makeDownloadId(data, source);
  const previous = await getRecord(id);
  if (previous && previous.status === 'complete' && previous.blob) return publicRecord(previous);
  const record = makeRecord(data, source, 'queued');
  if (previous && previous.createdAt) record.createdAt = previous.createdAt;
  await putRecord(record);
  removed.delete(id);
  emit();
  // Do not block the click until a large file finishes. The persisted record
  // lets the same queue resume after a reload or when the app is reopened.
  setTimeout(() => { resume().catch(() => {}); }, 0);
  return publicRecord(record);
}

async function downloadRecord(record) {
  if (removed.has(record.id)) return;
  const controller = new AbortController();
  active = { id: record.id, controller };
  let current = { ...record, status: 'downloading', error: '', updatedAt: now() };
  try {
    const path = buildDownloadPath(record.source, record.filename);
    if (!path) throw new Error('unsupported_source');
    await putRecord(current);
    if (removed.has(record.id)) {
      await deleteRecord(record.id).catch(() => {});
      return;
    }
    emit();
    const endpoint = win.MX_API ? win.MX_API(path) : path;
    const response = await fetch(endpoint, { signal: controller.signal });
    if (!response.ok) {
      let code = `HTTP_${response.status}`;
      try {
        const body = await response.json();
        if (body && body.error) code = String(body.error);
      } catch (_) { /* non-JSON error response */ }
      throw new Error(code);
    }
    if (removed.has(record.id)) {
      try { await response.body?.cancel(); } catch (_) { /* noop */ }
      return;
    }
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    const safeContentType = ['application/octet-stream', 'binary/octet-stream', 'application/mp4'].includes(contentType.split(';', 1)[0].trim()) || /^video\/(mp4|webm)(?:;|$)/.test(contentType);
    if (!safeContentType) {
      try { await response.body?.cancel(); } catch (_) { /* noop */ }
      throw new Error('not_media');
    }
    const limit = Math.min(settings.maxBytes || MAX_DIRECT_DOWNLOAD_BYTES, MAX_DIRECT_DOWNLOAD_BYTES);
    const total = Number(response.headers.get('content-length') || 0);
    if (total > limit) {
      try { await response.body?.cancel(); } catch (_) { /* noop */ }
      throw new Error('too_large');
    }
    const chunks = [];
    let received = 0;
    let lastPaint = 0;
    const paint = (force = false) => {
      current = {
        ...current,
        received,
        total: total || received,
        progress: total > 0 ? Math.min(99, Math.round((received / total) * 100)) : 0,
        updatedAt: now()
      };
      if (force || now() - lastPaint > 250) { lastPaint = now(); emit(); }
    };
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (removed.has(record.id)) {
          try { await reader.cancel(); } catch (_) { /* noop */ }
          return;
        }
        if (!value) continue;
        received += value.length;
        if (received > limit) {
          try { await reader.cancel(); } catch (_) { /* noop */ }
          throw new Error('too_large');
        }
        chunks.push(value);
        paint();
      }
    } else {
      const buffer = new Uint8Array(await response.arrayBuffer());
      received = buffer.byteLength;
      if (received > limit) throw new Error('too_large');
      chunks.push(buffer);
      paint(true);
    }
    if (!received || removed.has(record.id)) {
      if (removed.has(record.id)) return;
      throw new Error('not_media');
    }
    const blobType = /^video\/(mp4|webm)(?:;|$)/.test(contentType)
      ? contentType
      : (record.source.type === 'webm' ? 'video/webm' : 'video/mp4');
    const blob = new Blob(chunks, { type: blobType });
    current = {
      ...current,
      blob,
      status: 'complete',
      progress: 100,
      received: blob.size,
      total: blob.size,
      size: blob.size,
      error: '',
      updatedAt: now()
    };
    await putRecord(current);
    if (removed.has(record.id)) {
      await deleteRecord(record.id).catch(() => {});
      return;
    }
    emit();
  } catch (error) {
    if (removed.has(record.id)) return;
    const aborted = error && error.name === 'AbortError';
    current = {
      ...current,
      status: aborted ? 'paused' : 'error',
      error: aborted ? 'Paused' : friendlyError(error),
      updatedAt: now()
    };
    await putRecord(current).catch(() => {});
    emit();
  } finally {
    if (active && active.id === record.id) active = null;
  }
}

async function resume() {
  if (!settings.enabled) return;
  if (processing) return processing;
  processing = (async () => {
    // Re-scan after every item: items queued while another download is active
    // must not be left waiting until the next app reopen.
    for (;;) {
      if (!settings.enabled) break;
      const records = await getAllRecords();
      const pending = records.filter((record) => record.status === 'queued' || record.status === 'downloading');
      if (!pending.length) break;
      let attempted = false;
      for (const record of pending) {
        if (!settings.enabled || removed.has(record.id)) continue;
        attempted = true;
        // A downloading record left by a closed tab is interrupted, not completed.
        const next = record.status === 'downloading'
          ? { ...record, status: 'queued', progress: 0, received: 0, error: '' }
          : record;
        await downloadRecord(next);
      }
      if (!attempted) break;
    }
  })().catch((error) => {
    // IndexedDB/network failure is represented on the next library render;
    // never turn a background queue failure into an unhandled rejection.
    console.warn('[CinemaDownloads] queue paused:', error && error.message || error);
  }).finally(() => { processing = null; });
  return processing;
}

async function cancel(id) {
  const record = await getRecord(id);
  if (!record || record.status === 'complete') return;
  if (active && active.id === id) {
    try { active.controller.abort(); } catch (_) { /* noop */ }
  }
  const next = { ...record, status: 'paused', error: 'Paused', updatedAt: now() };
  await putRecord(next);
  emit();
}

async function remove(id) {
  removed.add(id);
  if (active && active.id === id) {
    try { active.controller.abort(); } catch (_) { /* noop */ }
  }
  await deleteRecord(id);
  if (objectUrl && modal && modal.querySelector('video')?.src === objectUrl) {
    try { modal.querySelector('video').pause(); } catch (_) { /* noop */ }
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  emit();
  setTimeout(() => removed.delete(id), 1000);
}

async function retry(id) {
  const record = await getRecord(id);
  if (!record || record.status === 'complete') return;
  await putRecord({ ...record, status: 'queued', error: '', progress: 0, received: 0, updatedAt: now() });
  removed.delete(id);
  emit();
  await resume();
}

async function list() {
  const records = await getAllRecords();
  return records.map(publicRecord).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function ensureModal() {
  if (modal || typeof document === 'undefined') return modal;
  modal = document.createElement('div');
  modal.id = 'mxOfflineModal';
  modal.className = 'mx-offline-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Offline media library');
  modal.innerHTML = `
    <div class="mx-offline-backdrop" data-mx-offline-close></div>
    <section class="mx-offline-panel" aria-labelledby="mxOfflineTitle">
      <header class="mx-offline-header">
        <div><span class="mx-offline-kicker">MIZANFLIX LIBRARY</span><h2 id="mxOfflineTitle">Offline downloads</h2></div>
        <button type="button" class="mx-offline-close" data-mx-offline-close aria-label="Close offline library">×</button>
      </header>
      <p class="mx-offline-note">Authorized direct MP4/WebM files only. Queue resumes when you reopen the app; keep this tab open for uninterrupted large downloads.</p>
      <div class="mx-offline-layout">
        <div class="mx-offline-list" id="mxOfflineList" aria-live="polite"><p>Loading library…</p></div>
        <div class="mx-offline-player">
          <video id="mxOfflineVideo" controls playsinline preload="metadata"></video>
          <div class="mx-offline-player-caption" id="mxOfflineCaption">Choose a downloaded title to play here — no external player.</div>
        </div>
      </div>
    </section>`;
  document.body.appendChild(modal);
  modal.addEventListener('click', async (event) => {
    if (event.target.closest('[data-mx-offline-close]')) { closeLibrary(); return; }
    const play = event.target.closest('[data-mx-play]');
    const cancelButton = event.target.closest('[data-mx-cancel]');
    const retryButton = event.target.closest('[data-mx-retry]');
    const removeButton = event.target.closest('[data-mx-remove]');
    try {
      if (play) await playOffline(play.dataset.mxPlay);
      else if (cancelButton) await cancel(cancelButton.dataset.mxCancel);
      else if (retryButton) await retry(retryButton.dataset.mxRetry);
      else if (removeButton && win.confirm(`Remove “${event.target.closest('[data-mx-remove]').dataset.mxTitle || 'this title'}” from offline storage?`)) await remove(removeButton.dataset.mxRemove);
    } catch (error) { win.alert?.(friendlyError(error)); }
  });
  return modal;
}

function openLibrary() {
  const element = ensureModal();
  if (!element) return;
  element.classList.add('open');
  document.body.classList.add('mx-offline-open');
  renderLibrary().catch(() => {});
}

function closeLibrary() {
  if (!modal) return;
  modal.classList.remove('open');
  document.body.classList.remove('mx-offline-open');
}

async function renderLibrary() {
  if (!modal || !modal.classList.contains('open')) return;
  const listElement = modal.querySelector('#mxOfflineList');
  if (!listElement) return;
  const records = await list();
  if (!records.length) {
    listElement.innerHTML = '<div class="mx-offline-empty"><i class="fas fa-download"></i><strong>No downloads yet</strong><span>Use the player Download button on an authorized direct file.</span></div>';
    return;
  }
  listElement.innerHTML = records.map((record) => {
    const title = esc(record.item?.title || record.item?.id || 'Mizanflix video');
    const id = esc(record.id);
    const status = record.status || 'queued';
    const progress = Math.max(0, Math.min(100, Number(record.progress) || 0));
    const actions = status === 'complete'
      ? `<button type="button" data-mx-play="${id}">Play offline</button><button type="button" class="mx-offline-danger" data-mx-remove="${id}" data-mx-title="${title}">Remove</button>`
      : status === 'error'
        ? `<button type="button" data-mx-retry="${id}">Retry</button><button type="button" class="mx-offline-danger" data-mx-remove="${id}" data-mx-title="${title}">Remove</button>`
        : status === 'paused'
          ? `<button type="button" data-mx-retry="${id}">Resume</button><button type="button" class="mx-offline-danger" data-mx-remove="${id}" data-mx-title="${title}">Remove</button>`
          : `<button type="button" data-mx-cancel="${id}">Cancel</button>`;
    return `<article class="mx-offline-item ${esc(status)}">
      <div class="mx-offline-item-top"><strong>${title}</strong><span>${esc(status)}</span></div>
      <small>${esc(record.item?.type || 'movie')}${record.item?.season ? ` · S${esc(record.item.season)} E${esc(record.item.episode || 1)}` : ''} · ${esc(formatBytes(record.size || record.received))}</small>
      ${status !== 'complete' ? `<div class="mx-offline-progress"><span style="width:${progress}%"></span></div><div class="mx-offline-progress-label">${status === 'error' ? esc(record.error || 'Download failed') : `${progress}%`}</div>` : ''}
      <div class="mx-offline-actions">${actions}</div>
    </article>`;
  }).join('');
}

async function playOffline(id) {
  const record = await getRecord(id);
  if (!record || !record.blob) throw new Error('offline_file_missing');
  const element = ensureModal();
  if (!element) throw new Error('player_unavailable');
  const video = element.querySelector('#mxOfflineVideo');
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = URL.createObjectURL(record.blob);
  video.src = objectUrl;
  video.poster = record.item?.backdrop || record.item?.poster || '';
  element.querySelector('#mxOfflineCaption').textContent = `${record.item?.title || 'Offline title'} · saved in this browser`;
  openLibrary();
  try { await video.play(); } catch (_) { /* controls remain available for a manual play */ }
}

function setSettings(raw) {
  settings = normalizeDownloadSettings(raw);
  if (!settings.enabled && active) {
    try { active.controller.abort(); } catch (_) { /* noop */ }
  }
  emit();
  return { ...settings };
}

function init() {
  if (initialized) return;
  initialized = true;
  win.addEventListener('online', () => { resume().catch(() => {}); });
  win.addEventListener('pageshow', () => { resume().catch(() => {}); });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resume().catch(() => {}); });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeLibrary(); });
  }
  // Resume only after the module and IndexedDB are ready. Browsers may suspend
  // a closed tab; the persisted queue is resumed on the next app visit.
  setTimeout(() => { resume().catch(() => {}); }, 350);
}

const api = {
  init,
  queue,
  enqueue: queue,
  saveBlob,
  saveCurrent: saveBlob,
  list,
  get: getRecord,
  play: playOffline,
  openLibrary,
  closeLibrary,
  cancel,
  remove,
  retry,
  resume,
  setSettings,
  getSettings: () => ({ ...settings }),
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
};

if (typeof window !== 'undefined') {
  window.MXCinemaDownloads = api;
  init();
}

export { api as MXCinemaDownloads };
