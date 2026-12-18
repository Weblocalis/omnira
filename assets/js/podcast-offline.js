/* Omnira podcast offline storage — IndexedDB keeps audio Blobs outside localStorage. */
(() => {
  'use strict';

  const DB_NAME = 'omnira-podcast-offline';
  const DB_VERSION = 1;
  const STORE_NAME = 'episodes';
  const MAX_EPISODE_BYTES = 200 * 1024 * 1024;
  const objectUrls = new Map();
  const activeObjectUrls = new Set();
  let dbPromise = null;

  function makeKey(podcastId, episodeId) {
    const podcast = String(podcastId || '').trim();
    const episode = String(episodeId || '').trim();
    if (!podcast || !episode || podcast.length > 200 || episode.length > 200) {
      throw new TypeError('Invalid podcast episode key');
    }
    return podcast + '::' + episode;
  }

  function openDatabase() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB unavailable'));
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
      request.onblocked = () => reject(new Error('IndexedDB upgrade blocked'));
    }).catch((error) => {
      dbPromise = null;
      throw error;
    });
    return dbPromise;
  }

  async function readRecord(key) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || new Error('IndexedDB read failed'));
    });
  }

  async function isDownloaded(podcastId, episodeId) {
    const record = await readRecord(makeKey(podcastId, episodeId));
    return !!(record && record.blob instanceof Blob);
  }

  async function download(podcast, episode) {
    if (!podcast || !episode || !episode.audioUrl) throw new TypeError('Missing episode audio URL');
    const key = makeKey(podcast.id, episode.id);
    const url = new URL(String(episode.audioUrl), location.href);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new TypeError('Unsupported audio URL');
    if (url.username || url.password) throw new TypeError('Credentials in audio URL are not allowed');

    const response = await fetch(url.href, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' });
    if (!response.ok || response.type === 'opaque') throw new Error('Audio download request failed');
    const announcedSize = Number(response.headers.get('content-length') || 0);
    if (announcedSize > MAX_EPISODE_BYTES) throw new Error('Episode exceeds offline size limit');

    const blob = await response.blob();
    if (!blob.size || blob.size > MAX_EPISODE_BYTES) throw new Error('Episode exceeds offline size limit');
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      const estimate = await navigator.storage.estimate();
      if (Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage)
        && estimate.quota - estimate.usage < blob.size + 5 * 1024 * 1024) {
        throw new Error('Insufficient browser storage');
      }
    }

    const record = {
      key,
      podcastId: String(podcast.id),
      episodeId: String(episode.id),
      podcastTitle: String(podcast.title || '').slice(0, 200),
      episodeTitle: String(episode.title || '').slice(0, 300),
      imageUrl: String(episode.imageUrl || podcast.imageUrl || '').slice(0, 2000),
      audioUrl: url.href,
      mimeType: blob.type || response.headers.get('content-type') || 'application/octet-stream',
      size: blob.size,
      savedAt: Date.now(),
      blob
    };
    const db = await openDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    });
    return { size: blob.size, savedAt: record.savedAt };
  }

  async function getObjectUrl(podcastId, episodeId) {
    const key = makeKey(podcastId, episodeId);
    const existing = objectUrls.get(key);
    if (existing) return existing;
    const record = await readRecord(key);
    if (!record || !(record.blob instanceof Blob)) return '';
    const url = URL.createObjectURL(record.blob);
    objectUrls.set(key, url);
    activeObjectUrls.add(url);
    return url;
  }

  async function remove(podcastId, episodeId) {
    const key = makeKey(podcastId, episodeId);
    const db = await openDatabase();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted'));
    });
    // Do not revoke an already-playing Blob URL abruptly; it is released on pagehide.
    objectUrls.delete(key);
  }

  window.addEventListener('pagehide', () => {
    activeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    activeObjectUrls.clear();
    objectUrls.clear();
  });

  window.OMNIRA_PODCAST_OFFLINE = { isDownloaded, download, getObjectUrl, remove };
})();
