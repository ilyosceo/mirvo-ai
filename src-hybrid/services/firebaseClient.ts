import { FirebaseError, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  linkWithPopup,
  onAuthStateChanged,
  signInAnonymously,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  Timestamp,
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import type { MirvoBundleManifest } from '../mirvo-runtime/protocol';

const RESOLVED_AUTH_DOMAIN =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'mirvo.uz' || window.location.hostname === 'www.mirvo.uz')
    ? window.location.hostname
    : 'mirvo-uz.firebaseapp.com';

const MIRVO_FIREBASE_CONFIG = {
  projectId: 'mirvo-uz',
  appId: '1:760578373782:web:0ec3aa9a84722ce1cf6ab7',
  storageBucket: 'mirvo-uz.firebasestorage.app',
  apiKey: 'AIzaSyDvRK1vG3xdzlQ6gKrQzIozDr4CurUypE4',
  authDomain: RESOLVED_AUTH_DOMAIN,
  messagingSenderId: '760578373782',
};

const app = getApps().length > 0 ? getApps()[0] : initializeApp(MIRVO_FIREBASE_CONFIG);
export const mirvoAuth = getAuth(app);
export const mirvoDb = getFirestore(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export interface MirvoUserProfile {
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
  personaContext: string | null;
  lastTopic: string | null;
}

export interface SavedMirvoLesson {
  id: string;
  topic: string;
  userContext: string;
  title: string;
  html: string;
  manifest: MirvoBundleManifest;
  createdAtMs: number;
}

function clampNullableStr(val: string | null | undefined, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function stripUndefinedDeep<T>(input: T): T {
  return JSON.parse(JSON.stringify(input)) as T;
}

export function formatFirebaseAuthErrorUz(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Email manzili noto‘g‘ri kiritildi.';
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'Email yoki parol mos kelmadi. Parolni tekshiring yoki yangi hisob oching.';
    case 'auth/email-already-in-use':
      return 'Bu email allaqachon ro‘yxatdan o‘tgan — "Kirish" rejimida parolni kiriting.';
    case 'auth/weak-password':
      return 'Parol kamida 6 ta belgidan iborat bo‘lishi kerak.';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google oynasi yopildi. Qayta urinib ko‘ring.';
    case 'auth/popup-blocked':
      return 'Brauzer qalqib chiquvchi oynani to‘sdi — ruxsat berib qayta bosing.';
    case 'auth/unauthorized-domain':
      return 'Ushbu domen Firebase Auth ruxsatlariga qo‘shilmagan (mirvo-uz.web.app orqali kiring).';
    case 'auth/too-many-requests':
      return 'Urinishlar ko‘payib ketdi. Biroz kutib qayta urinib ko‘ring.';
    case 'auth/network-request-failed':
      return 'Internet aloqasini tekshirib qayta urinib ko‘ring.';
    default:
      return 'Kirishda xatolik yuz berdi. Qayta urinib ko‘ring.';
  }
}

let redirectResultChecked = false;

export function subscribeMirvoAuth(onChange: (user: User | null) => void): () => void {
  if (!redirectResultChecked) {
    redirectResultChecked = true;
    void getRedirectResult(mirvoAuth)
      .then(async (res) => {
        if (res?.user) {
          await syncMirvoUserProfile(res.user);
        }
      })
      .catch(async (err: unknown) => {
        if (err instanceof FirebaseError) {
          const cred = GoogleAuthProvider.credentialFromError(err);
          if (cred) {
            const signed = await signInWithCredential(mirvoAuth, cred).catch(() => null);
            if (signed?.user) {
              await syncMirvoUserProfile(signed.user);
            }
          }
        }
      });
  }
  return onAuthStateChanged(mirvoAuth, onChange);
}

/**
 * Syncs the authenticated user's profile strictly adhering to `firestore.rules`:
 * - Allowed keys (`hasOnly`): `displayName`, `email`, `photoURL`, `personaContext`, `lastTopic`, `createdAt`, `updatedAt`.
 * - Preserves `createdAt` immutability on existing documents via `updateDoc`.
 */
export async function syncMirvoUserProfile(
  user: User,
  patch?: { lastTopic?: string; personaContext?: string; displayNameOverride?: string }
): Promise<MirvoUserProfile | null> {
  try {
    const userRef = doc(mirvoDb, 'users', user.uid);
    const snap = await getDoc(userRef);

    const resolvedName =
      clampNullableStr(patch?.displayNameOverride, 120) ??
      clampNullableStr(user.displayName, 120) ??
      (user.email ? clampNullableStr(user.email.split('@')[0], 120) : null);

    if (!snap.exists()) {
      const createPayload = {
        displayName: resolvedName,
        email: clampNullableStr(user.email, 254),
        photoURL: clampNullableStr(user.photoURL, 1024),
        personaContext: clampNullableStr(patch?.personaContext, 500),
        lastTopic: clampNullableStr(patch?.lastTopic, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, createPayload);
      return {
        displayName: createPayload.displayName,
        email: createPayload.email,
        photoURL: createPayload.photoURL,
        personaContext: createPayload.personaContext,
        lastTopic: createPayload.lastTopic,
      };
    }

    const existing = snap.data() || {};
    const nextDisplayName = resolvedName ?? clampNullableStr(existing.displayName, 120);
    const nextEmail = clampNullableStr(user.email, 254) ?? clampNullableStr(existing.email, 254);
    const nextPhoto =
      clampNullableStr(user.photoURL, 1024) ?? clampNullableStr(existing.photoURL, 1024);
    const nextPersona =
      patch?.personaContext !== undefined
        ? clampNullableStr(patch.personaContext, 500)
        : clampNullableStr(existing.personaContext, 500);
    const nextLastTopic =
      patch?.lastTopic !== undefined
        ? clampNullableStr(patch.lastTopic, 200)
        : clampNullableStr(existing.lastTopic, 200);

    await updateDoc(userRef, {
      displayName: nextDisplayName,
      email: nextEmail,
      photoURL: nextPhoto,
      personaContext: nextPersona,
      lastTopic: nextLastTopic,
      updatedAt: serverTimestamp(),
    });

    return {
      displayName: nextDisplayName,
      email: nextEmail,
      photoURL: nextPhoto,
      personaContext: nextPersona,
      lastTopic: nextLastTopic,
    };
  } catch {
    return null;
  }
}

export async function signInWithGoogleMirvo(): Promise<User> {
  const current = mirvoAuth.currentUser;
  if (current && current.isAnonymous) {
    try {
      const linked = await linkWithPopup(current, googleProvider);
      await syncMirvoUserProfile(linked.user);
      return linked.user;
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';

      // Browser/WebView blocked even the first popup -> fall back to full-page redirect
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(mirvoAuth, googleProvider);
        return await new Promise<User>(() => {});
      }

      // Google account already exists in Firebase: reuse the OAuth credential from Popup #1
      // directly via signInWithCredential (ZERO second popup -> never triggers auth/popup-blocked!)
      if (
        code === 'auth/credential-already-in-use' ||
        code === 'auth/email-already-in-use' ||
        code === 'auth/account-exists-with-different-credential'
      ) {
        const existingCred =
          err instanceof FirebaseError
            ? GoogleAuthProvider.credentialFromError(err)
            : GoogleAuthProvider.credentialFromError(err as FirebaseError);

        if (existingCred) {
          const guestLessons = await fetchRecentMirvoLessons(current, 4).catch(() => []);
          const signedIn = await signInWithCredential(mirvoAuth, existingCred);
          if (guestLessons.length > 0) {
            const existingLessons = await fetchRecentMirvoLessons(signedIn.user, 6).catch(() => []);
            const existingTopics = new Set(
              existingLessons.map((item) => item.topic.trim().toLowerCase())
            );
            for (const lesson of [...guestLessons].reverse()) {
              if (!existingTopics.has(lesson.topic.trim().toLowerCase())) {
                await saveMirvoLessonToFirestore(signedIn.user, {
                  topic: lesson.topic,
                  userContext: lesson.userContext,
                  manifest: lesson.manifest,
                  html: lesson.html,
                });
              }
            }
          }
          await syncMirvoUserProfile(signedIn.user);
          return signedIn.user;
        }
      }

      throw err;
    }
  }

  try {
    const cred = await signInWithPopup(mirvoAuth, googleProvider);
    await syncMirvoUserProfile(cred.user);
    return cred.user;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
    if (code === 'auth/popup-blocked') {
      await signInWithRedirect(mirvoAuth, googleProvider);
      return await new Promise<User>(() => {});
    }
    throw err;
  }
}

export async function signInWithEmailMirvo(
  mode: 'signin' | 'signup',
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  const cleanEmail = email.trim();
  if (mode === 'signup') {
    const cred = await createUserWithEmailAndPassword(mirvoAuth, cleanEmail, password);
    const cleanName = displayName?.trim().slice(0, 80);
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    }
    await syncMirvoUserProfile(cred.user, { displayNameOverride: cleanName });
    return cred.user;
  }

  const cred = await signInWithEmailAndPassword(mirvoAuth, cleanEmail, password);
  await syncMirvoUserProfile(cred.user);
  return cred.user;
}

export async function signInGuestMirvo(): Promise<User> {
  const cred = await signInAnonymously(mirvoAuth);
  await syncMirvoUserProfile(cred.user);
  return cred.user;
}

export async function signOutMirvo(): Promise<void> {
  await signOut(mirvoAuth);
}

/**
 * Saves a freshly generated interactive simulation lesson under `users/{uid}/lessons`
 * strictly adhering to `isValidLesson` in `firestore.rules`.
 */
export async function saveMirvoLessonToFirestore(
  user: User,
  params: {
    topic: string;
    userContext: string;
    manifest: MirvoBundleManifest;
    html: string;
  }
): Promise<SavedMirvoLesson | null> {
  const cleanTopic = params.topic.trim().slice(0, 240);
  if (!cleanTopic || !params.html || params.html.length > 345000) {
    return null;
  }

  try {
    const cleanManifest = stripUndefinedDeep(params.manifest);
    const title = (params.manifest.titleUz || cleanTopic).trim().slice(0, 240);
    const cleanContext = params.userContext.trim().slice(0, 500);

    const lessonsCol = collection(mirvoDb, 'users', user.uid, 'lessons');
    const docRef = await addDoc(lessonsCol, {
      topic: cleanTopic,
      userContext: cleanContext || null,
      title,
      html: params.html,
      manifest: cleanManifest,
      summary: null,
      usedAnalogies: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    void syncMirvoUserProfile(user, {
      lastTopic: cleanTopic,
      personaContext: cleanContext || undefined,
    });

    return {
      id: docRef.id,
      topic: cleanTopic,
      userContext: cleanContext,
      title,
      html: params.html,
      manifest: cleanManifest,
      createdAtMs: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function fetchRecentMirvoLessons(
  user: User,
  maxItems = 4
): Promise<SavedMirvoLesson[]> {
  try {
    const lessonsCol = collection(mirvoDb, 'users', user.uid, 'lessons');
    const q = query(lessonsCol, orderBy('createdAt', 'desc'), limit(maxItems));
    const snap = await getDocs(q);
    const list: SavedMirvoLesson[] = [];

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || typeof d.topic !== 'string' || typeof d.html !== 'string' || !d.manifest) {
        return;
      }
      const ts = d.createdAt instanceof Timestamp ? d.createdAt.toMillis() : Date.now();
      list.push({
        id: docSnap.id,
        topic: d.topic,
        userContext: typeof d.userContext === 'string' ? d.userContext : '',
        title: typeof d.title === 'string' && d.title ? d.title : d.topic,
        html: d.html,
        manifest: d.manifest as MirvoBundleManifest,
        createdAtMs: ts,
      });
    });

    return list;
  } catch {
    return [];
  }
}
