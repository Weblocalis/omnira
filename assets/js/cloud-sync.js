/*
 * Omnira Cloud Sync & Firebase Authentication module using CDN ESM
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';

let app = null;
let auth = null;
let db = null;

async function initFirebase() {
  if (app) return;
  try {
    const res = await fetch('/firebase-applet-config.json');
    const firebaseConfig = await res.json();
    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
  } catch (e) {
    console.error('Failed to load firebase config:', e);
  }
}

export const CloudSync = {
  currentUser: null,

  async init(callbacks) {
    await initFirebase();
    if (!auth) return;
    onAuthStateChanged(auth, async (user) => {
      this.currentUser = user;
      if (callbacks && typeof callbacks.onAuthChange === 'function') {
        callbacks.onAuthChange(user);
      }
      if (user && db) {
        await this.pullFromCloud(callbacks);
      }
    });
  },

  async signIn() {
    await initFirebase();
    if (!auth) return false;
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      return true;
    } catch (e) {
      console.error('Sign-in error:', e);
      return false;
    }
  },

  async signOutUser() {
    if (!auth) return false;
    try {
      await signOut(auth);
      return true;
    } catch (e) {
      console.error('Sign-out error:', e);
      return false;
    }
  },

  async pushToCloud(data) {
    if (!this.currentUser || !db) return;
    try {
      const ref = doc(db, 'users', this.currentUser.uid);
      await setDoc(ref, {
        ...data,
        updatedAt: Date.now()
      }, { merge: true });
    } catch (e) {
      console.error('Push to cloud error:', e);
    }
  },

  async pullFromCloud(callbacks) {
    if (!this.currentUser || !db) return;
    try {
      const ref = doc(db, 'users', this.currentUser.uid);
      const snap = await getDoc(ref);
      if (snap.exists() && callbacks && typeof callbacks.onDataLoaded === 'function') {
        callbacks.onDataLoaded(snap.data());
      }
    } catch (e) {
      console.error('Pull from cloud error:', e);
    }
  }
};

window.OMNIRA_CLOUD_SYNC = CloudSync;
