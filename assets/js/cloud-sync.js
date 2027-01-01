/*
 * Omnira Cloud Sync & Firebase Authentication module (CDN ESM, zero build step).
 * Syncs radio favorites/history/custom/world stations, podcast library/history/progress,
 * equalizer preset, and user preferences live across signed-in devices.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

const MAX_LIMITS = {
  favorites: 500,
  history: 24,
  customStations: 100,
  worldStations: 100,
  podcastFavorites: 200,
  customPodcasts: 100,
  podcastHistory: 24,
  podcastProgress: 100,
  collections: 24
};

const VALID_THEMES = new Set(['light', 'dark', 'auto']);
const VALID_SORTS = new Set(['popular', 'alpha', 'recent']);
const VALID_EQ = new Set(['flat', 'rock', 'pop', 'classical', 'vocal', 'jazz', 'bass']);
const VALID_RATES = new Set([1, 1.25, 1.5, 2]);
const VALID_VISUALIZERS = new Set(['aurora', 'waves', 'bars']);

let app = null;
let auth = null;
let db = null;
let initPromise = null;
let unsubscribeSnapshot = null;
let pushTimer = null;
let lastPushedSignature = '';
let isApplyingRemote = false;
let authInitialized = false;
let activeCallbacks = null;

function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth && auth.currentUser ? auth.currentUser.uid : null,
      email: auth && auth.currentUser ? auth.currentUser.email : null,
      emailVerified: auth && auth.currentUser ? auth.currentUser.emailVerified : null,
      isAnonymous: auth && auth.currentUser ? auth.currentUser.isAnonymous : null,
      tenantId: auth && auth.currentUser ? auth.currentUser.tenantId : null,
      providerInfo: auth && auth.currentUser && Array.isArray(auth.currentUser.providerData)
        ? auth.currentUser.providerData.map((p) => ({
            providerId: p.providerId || null,
            email: p.email || null
          }))
        : []
    },
    operationType,
    path
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  return new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  if (!db) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

async function initFirebase() {
  if (app) return true;
  if (!initPromise) {
    initPromise = (async () => {
      try {
        const res = await fetch('/firebase-applet-config.json', { cache: 'no-cache' });
        if (!res.ok) throw new Error('Config fetch failed: ' + res.status);
        const firebaseConfig = await res.json();
        app = initializeApp(firebaseConfig);
        auth = getAuth(app);
        db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
        testConnection();
        return true;
      } catch (e) {
        console.error('Failed to load firebase config:', e);
        initPromise = null;
        return false;
      }
    })();
  }
  return initPromise;
}

function sanitizeStringArray(value, maxItems, maxLen = 120) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > maxLen || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeObjectArray(value, maxItems) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
    .slice(0, maxItems);
}

function sanitizeProgressMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = Object.entries(raw)
    .filter(([k, v]) => k && k.length <= 240 && v && typeof v === 'object')
    .map(([k, v]) => [
      k,
      {
        currentTime: Number.isFinite(Number(v.currentTime)) ? Math.max(0, Math.floor(Number(v.currentTime))) : 0,
        durationSec: Number.isFinite(Number(v.durationSec)) ? Math.max(0, Math.floor(Number(v.durationSec))) : 0,
        completed: v.completed === true,
        updatedAt: Number.isFinite(Number(v.updatedAt)) ? Math.max(0, Math.floor(Number(v.updatedAt))) : 0
      }
    ])
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_LIMITS.podcastProgress);

  const out = {};
  for (const [k, v] of entries) out[k] = v;
  return out;
}

function sanitizeCollections(value) {
  if (!Array.isArray(value)) return [];
  const seenIds = new Set();
  const out = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      name,
      stationIds: sanitizeStringArray(raw.stationIds, 100, 120),
      updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Math.max(0, Math.floor(Number(raw.updatedAt))) : 0
    });
    if (out.length >= MAX_LIMITS.collections) break;
  }
  return out;
}

function sanitizePreferences(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const prefs = {};
  if (VALID_THEMES.has(raw.theme)) prefs.theme = raw.theme;
  if (typeof raw.language === 'string' && raw.language.trim() && raw.language.trim().length <= 16) {
    prefs.language = raw.language.trim();
  }
  if (VALID_SORTS.has(raw.sort)) prefs.sort = raw.sort;
  if (typeof raw.autoFailover === 'boolean') prefs.autoFailover = raw.autoFailover;
  if (typeof raw.dataSaver === 'boolean') prefs.dataSaver = raw.dataSaver;
  if (VALID_EQ.has(raw.eqPreset)) prefs.eqPreset = raw.eqPreset;
  const rate = Number(raw.podcastPlaybackRate);
  if (VALID_RATES.has(rate)) prefs.podcastPlaybackRate = rate;
  if (typeof raw.podcastAutoPlayNext === 'boolean') prefs.podcastAutoPlayNext = raw.podcastAutoPlayNext;
  if (VALID_VISUALIZERS.has(raw.visualizerMode)) prefs.visualizerMode = raw.visualizerMode;
  return prefs;
}

function sanitizePayload(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    favorites: sanitizeStringArray(src.favorites, MAX_LIMITS.favorites),
    history: sanitizeStringArray(src.history, MAX_LIMITS.history),
    customStations: sanitizeObjectArray(src.customStations, MAX_LIMITS.customStations),
    worldStations: sanitizeObjectArray(src.worldStations, MAX_LIMITS.worldStations),
    podcastFavorites: sanitizeStringArray(src.podcastFavorites, MAX_LIMITS.podcastFavorites),
    customPodcasts: sanitizeObjectArray(src.customPodcasts, MAX_LIMITS.customPodcasts),
    podcastHistory: sanitizeObjectArray(src.podcastHistory, MAX_LIMITS.podcastHistory),
    podcastProgress: sanitizeProgressMap(src.podcastProgress),
    collections: sanitizeCollections(src.collections),
    preferences: sanitizePreferences(src.preferences)
  };
}

function payloadSignature(clean) {
  try {
    return JSON.stringify(clean);
  } catch (e) {
    return '';
  }
}

function setSyncStatus(status, detail) {
  if (activeCallbacks && typeof activeCallbacks.onSyncStatus === 'function') {
    activeCallbacks.onSyncStatus(status, detail || null);
  }
}

function stopLiveListener() {
  if (unsubscribeSnapshot) {
    try { unsubscribeSnapshot(); } catch (e) { /* already detached */ }
    unsubscribeSnapshot = null;
  }
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
}

function startLiveListener(uid) {
  stopLiveListener();
  if (!db || !uid) return;
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  unsubscribeSnapshot = onSnapshot(
    ref,
    (snapshot) => {
      if (!snapshot.exists()) return;
      if (snapshot.metadata && snapshot.metadata.hasPendingWrites) return;
      const cleanRemote = sanitizePayload(snapshot.data());
      const sig = payloadSignature(cleanRemote);
      if (sig === lastPushedSignature) return;
      lastPushedSignature = sig;
      if (activeCallbacks && typeof activeCallbacks.onDataLoaded === 'function') {
        isApplyingRemote = true;
        try {
          activeCallbacks.onDataLoaded(cleanRemote, snapshot.data().updatedAt || 0, false);
          setSyncStatus('synced', Date.now());
        } finally {
          isApplyingRemote = false;
        }
      }
    },
    (error) => {
      setSyncStatus('error', error instanceof Error ? error.message : String(error));
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (e) {
        // Logged via handleFirestoreError; keep UI resilient.
      }
    }
  );
}

export const CloudSync = {
  currentUser: null,

  async init(callbacks) {
    activeCallbacks = callbacks || null;
    const ready = await initFirebase();
    if (!ready || !auth) {
      setSyncStatus('offline');
      return;
    }
    if (authInitialized) return;
    authInitialized = true;

    onAuthStateChanged(auth, async (user) => {
      this.currentUser = user;
      lastPushedSignature = '';
      if (!user) {
        stopLiveListener();
        setSyncStatus('idle');
        if (activeCallbacks && typeof activeCallbacks.onAuthChange === 'function') {
          activeCallbacks.onAuthChange(null);
        }
        return;
      }

      if (activeCallbacks && typeof activeCallbacks.onAuthChange === 'function') {
        activeCallbacks.onAuthChange(user);
      }

      setSyncStatus('syncing');
      await this.syncInitial(user.uid);
      startLiveListener(user.uid);
    });
  },

  async syncInitial(uid) {
    if (!db || !uid) return;
    const path = `users/${uid}`;
    const ref = doc(db, 'users', uid);
    try {
      const snap = await getDoc(ref);
      const hasRemote = snap.exists();
      const remoteData = hasRemote ? sanitizePayload(snap.data()) : null;
      const remoteUpdatedAt = hasRemote ? Number(snap.data().updatedAt) || 0 : 0;

      if (hasRemote && activeCallbacks && typeof activeCallbacks.onDataLoaded === 'function') {
        isApplyingRemote = true;
        try {
          activeCallbacks.onDataLoaded(remoteData, remoteUpdatedAt, true);
        } finally {
          isApplyingRemote = false;
        }
      }

      if (activeCallbacks && typeof activeCallbacks.getSnapshot === 'function') {
        const mergedClean = sanitizePayload(activeCallbacks.getSnapshot());
        const mergedSig = payloadSignature(mergedClean);
        const remoteSig = remoteData ? payloadSignature(remoteData) : '';
        if (!hasRemote || mergedSig !== remoteSig) {
          await this.pushToCloud(mergedClean, true);
        } else {
          lastPushedSignature = remoteSig;
          setSyncStatus('synced', Date.now());
        }
      } else {
        setSyncStatus('synced', Date.now());
      }
    } catch (error) {
      setSyncStatus('error', error instanceof Error ? error.message : String(error));
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (e) {
        // Logged via handleFirestoreError
      }
    }
  },

  async signIn() {
    const ready = await initFirebase();
    if (!ready || !auth) return false;
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      return true;
    } catch (e) {
      if (e && (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request')) {
        return false;
      }
      console.error('Sign-in error:', e);
      setSyncStatus('error', e instanceof Error ? e.message : String(e));
      return false;
    }
  },

  async signOutUser() {
    stopLiveListener();
    if (!auth) return false;
    try {
      await signOut(auth);
      return true;
    } catch (e) {
      console.error('Sign-out error:', e);
      return false;
    }
  },

  schedulePush(getSnapshotFn, delayMs = 1500) {
    if (!this.currentUser || !db || isApplyingRemote) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      if (!this.currentUser || isApplyingRemote) return;
      const fn = getSnapshotFn || (activeCallbacks && activeCallbacks.getSnapshot);
      if (typeof fn === 'function') {
        this.pushToCloud(fn(), false);
      }
    }, Math.max(800, delayMs));
  },

  async pushToCloud(data, force = false) {
    if (!this.currentUser || !db || isApplyingRemote) return false;
    const clean = sanitizePayload(data);
    const sig = payloadSignature(clean);
    if (!force && sig === lastPushedSignature) {
      setSyncStatus('synced', Date.now());
      return true;
    }
    const path = `users/${this.currentUser.uid}`;
    setSyncStatus('syncing');
    try {
      const ref = doc(db, 'users', this.currentUser.uid);
      await setDoc(ref, {
        ...clean,
        updatedAt: Date.now()
      }, { merge: false });
      lastPushedSignature = sig;
      setSyncStatus('synced', Date.now());
      return true;
    } catch (error) {
      setSyncStatus('error', error instanceof Error ? error.message : String(error));
      try {
        handleFirestoreError(error, OperationType.WRITE, path);
      } catch (e) {
        // Logged via handleFirestoreError
      }
      return false;
    }
  },

  isGoogleSignedIn() {
    if (!this.currentUser) return false;
    const providers = Array.isArray(this.currentUser.providerData) ? this.currentUser.providerData : [];
    return providers.length === 0 || providers.some((p) => p && p.providerId === 'google.com');
  },

  async getIdToken(forceRefresh = false) {
    if (!this.currentUser || typeof this.currentUser.getIdToken !== 'function') return '';
    try {
      return await this.currentUser.getIdToken(Boolean(forceRefresh));
    } catch (e) {
      return '';
    }
  },

  async syncNow() {
    if (!this.currentUser || !db) return false;
    setSyncStatus('syncing');
    await this.syncInitial(this.currentUser.uid);
    return true;
  }
};

window.OMNIRA_CLOUD_SYNC = CloudSync;
window.dispatchEvent(new CustomEvent('omnira:cloud-sync-ready'));
