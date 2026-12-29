// Optional Google Sign-In & Firestore sync module.
// Lazy-loaded ONLY when a user clicks "ورود با گوگل" or previously opted in.
// Guest users NEVER load this file and send 0 bytes to Firebase/Google.

import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  collection,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyAf5tiJ9IssOVgYvdt6Lzc8jRcJ6lUocnk',
  appId: '1:224684490683:web:80130a60e9af8646e00e9e',
  authDomain: 'concentrated-exchange-2c62s.firebaseapp.com',
  messagingSenderId: '224684490683',
  projectId: 'concentrated-exchange-2c62s',
  projectNumber: '224684490683',
  storageBucket: 'concentrated-exchange-2c62s.firebasestorage.app',
  version: '2',
  firestoreDatabaseId: 'domino-scorekeeper-db'
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const provider = new GoogleAuthProvider();

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u ? u.uid : null,
      email: u ? u.email : null,
      emailVerified: u ? u.emailVerified : null,
      isAnonymous: u ? u.isAnonymous : null,
      tenantId: u ? u.tenantId : null,
      providerInfo: u && Array.isArray(u.providerData)
        ? u.providerData.map((p) => ({ providerId: p.providerId, email: p.email }))
        : []
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function sanitizeMatchId(rawId) {
  const cleaned = String(rawId || Date.now()).replace(/[\/#?\[\]]/g, '_').trim();
  return (cleaned || String(Date.now())).slice(0, 120);
}

function normalizeTeamName(val, fallback) {
  const s = String(val || '').trim().slice(0, 40);
  return s || fallback;
}

function toValidMatchDoc(record, uid) {
  const id = sanitizeMatchId(record && record.id);
  const nowIso = new Date().toISOString();
  const dateStr = (record && typeof record.date === 'string' && !Number.isNaN(Date.parse(record.date)))
    ? record.date.slice(0, 40)
    : nowIso;
  const targetNum = Number(record && record.targetScore);
  const targetScore = (Number.isFinite(targetNum) && targetNum >= 1 && targetNum <= 9999)
    ? Math.round(targetNum)
    : 101;
  const sets1Num = Number(record && record.sets1);
  const sets2Num = Number(record && record.sets2);
  const sets1 = (Number.isFinite(sets1Num) && sets1Num >= 0 && sets1Num <= 10000) ? Math.round(sets1Num) : 0;
  const sets2 = (Number.isFinite(sets2Num) && sets2Num >= 0 && sets2Num <= 10000) ? Math.round(sets2Num) : 0;
  const pastHands = Array.isArray(record && record.pastHands)
    ? record.pastHands.slice(0, 200).map((h) => ({
      s1: Number.isFinite(Number(h && h.s1)) ? Number(h.s1) : 0,
      s2: Number.isFinite(Number(h && h.s2)) ? Number(h.s2) : 0,
      winner: Number.isInteger(Number(h && h.winner)) ? Number(h.winner) : 0,
      ...(h && h.partial ? { partial: true } : {})
    }))
    : [];

  return {
    ownerId: uid,
    id,
    date: dateStr,
    team1Name: normalizeTeamName(record && record.team1Name, 'تیم ۱'),
    team2Name: normalizeTeamName(record && record.team2Name, 'تیم ۲'),
    targetScore,
    sets1,
    sets2,
    pastHands,
    updatedAt: nowIso
  };
}

function getStandaloneUrl() {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function subscribeAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

export function getCurrentUser() {
  return auth.currentUser;
}

export async function signInWithGoogle() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return { redirected: true };
  }

  try {
    const result = await signInWithPopup(auth, provider);
    return { user: result.user };
  } catch (err) {
    const code = err && err.code ? err.code : '';
    const isPopupOrDomain = [
      'auth/popup-blocked',
      'auth/popup-closed-by-user',
      'auth/cancelled-popup-request',
      'auth/unauthorized-domain'
    ].includes(code);
    return {
      error: err,
      code,
      needsStandaloneBrowser: isPopupOrDomain || window.self !== window.top,
      fallbackUrl: getStandaloneUrl()
    };
  }
}

export async function signOutUser() {
  await signOut(auth);
}

export async function saveUserProfile(recentTeams) {
  const user = auth.currentUser;
  if (!user) return;
  const path = `users/${user.uid}`;
  const payload = {
    ownerId: user.uid,
    displayName: String(user.displayName || '').trim().slice(0, 100),
    recentTeams: Array.isArray(recentTeams)
      ? recentTeams.map((n) => String(n || '').trim().slice(0, 40)).filter(Boolean).slice(0, 24)
      : [],
    updatedAt: new Date().toISOString()
  };
  try {
    await setDoc(doc(db, 'users', user.uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function upsertMatch(record) {
  const user = auth.currentUser;
  if (!user || !record) return;
  const cleanDoc = toValidMatchDoc(record, user.uid);
  const path = `users/${user.uid}/matches/${cleanDoc.id}`;
  try {
    await setDoc(doc(db, 'users', user.uid, 'matches', cleanDoc.id), cleanDoc);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeMatch(matchId) {
  const user = auth.currentUser;
  if (!user || !matchId) return;
  const safeId = sanitizeMatchId(matchId);
  const path = `users/${user.uid}/matches/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'matches', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function syncLocalAndCloud(localMatches, localRecentTeams) {
  const user = auth.currentUser;
  if (!user) return null;

  const userPath = `users/${user.uid}`;
  const matchesPath = `users/${user.uid}/matches`;

  // 1. Fetch cloud profile (one-time getDoc)
  let cloudRecentTeams = [];
  try {
    const profileSnap = await getDoc(doc(db, 'users', user.uid));
    if (profileSnap.exists()) {
      const pData = profileSnap.data();
      if (Array.isArray(pData && pData.recentTeams)) {
        cloudRecentTeams = pData.recentTeams.filter((n) => typeof n === 'string');
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  // 2. Fetch cloud matches (one-time getDocs, NO realtime listener)
  const cloudMatchesMap = new Map();
  try {
    const snap = await getDocs(collection(db, 'users', user.uid, 'matches'));
    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (d && typeof d.team1Name === 'string' && typeof d.team2Name === 'string') {
        const cleanId = sanitizeMatchId(d.id || docSnap.id);
        cloudMatchesMap.set(cleanId, {
          id: cleanId,
          date: d.date,
          team1Name: d.team1Name,
          team2Name: d.team2Name,
          targetScore: d.targetScore,
          sets1: d.sets1,
          sets2: d.sets2,
          pastHands: Array.isArray(d.pastHands) ? d.pastHands : []
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, matchesPath);
  }

  // 3. Merge local matches into cloud (upload only matches missing from cloud)
  const mergedMap = new Map(cloudMatchesMap);
  let uploadedCount = 0;
  for (const localItem of (Array.isArray(localMatches) ? localMatches : [])) {
    if (!localItem || typeof localItem !== 'object') continue;
    const safeId = sanitizeMatchId(localItem.id);
    if (!mergedMap.has(safeId)) {
      const normalized = { ...localItem, id: safeId };
      mergedMap.set(safeId, normalized);
      await upsertMatch(normalized);
      uploadedCount += 1;
    }
  }

  // 4. Merge recentTeams
  const mergedTeamsSet = [];
  const seen = new Set();
  for (const name of [...(Array.isArray(localRecentTeams) ? localRecentTeams : []), ...cloudRecentTeams]) {
    const clean = String(name || '').trim().slice(0, 40);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    mergedTeamsSet.push(clean);
  }
  const mergedRecentTeams = mergedTeamsSet.slice(0, 12);

  await saveUserProfile(mergedRecentTeams);

  const mergedMatches = Array.from(mergedMap.values()).sort(
    (a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
  );

  return {
    matchHistory: mergedMatches,
    recentTeams: mergedRecentTeams,
    uploadedCount,
    cloudCount: cloudMatchesMap.size
  };
}
