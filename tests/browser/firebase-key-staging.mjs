import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, GoogleAuthProvider, inMemoryPersistence, setPersistence, signInWithCredential, signInWithPopup, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore } from 'firebase/firestore';

const status = document.querySelector('#status');
const button = document.querySelector('#run');
const production = 'cryptic-form-279508';
const demo = 'demo-paanagam-pos';
const dbName = '(default)';
const loopback = location.origin === 'http://127.0.0.1:4178';
let phase = 'configuration';

async function denied(request) {
  try { await request(); } catch (error) {
    if (error?.code === 'permission-denied') return;
    throw error;
  }
  throw Error('Expected Firestore rule rejection.');
}

try {
  const config = loopback ? {
    projectId: demo, apiKey: 'demo-only', authDomain: demo + '.firebaseapp.com',
  } : await fetch('./firebase-probe-config.json', { redirect: 'error', cache: 'no-store' }).then(response => {
    if (!response.ok) throw Error('Missing staging settings.');
    return response.json();
  });
  const { projectId, apiKey, authDomain, allowedOrigin } = config;
  if (projectId === production || (!loopback && (
    projectId === demo || !/^[a-z][a-z0-9-]{4,29}$/.test(projectId) ||
    typeof apiKey !== 'string' || !/^AIza[A-Za-z0-9_-]{35}$/.test(apiKey) ||
    location.protocol !== 'https:' || allowedOrigin !== location.origin ||
    authDomain !== projectId + '.firebaseapp.com'
  ))) throw Error('Unexpected staging project or origin.');
  const app = initializeApp({ projectId, apiKey, authDomain });
  const auth = getAuth(app);
  const db = getFirestore(app, dbName);
  if (loopback) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  await setPersistence(auth, inMemoryPersistence);
  const allowed = () => getDocFromServer(doc(db, 'browserKeyProbe', 'allowed'));
  const forbidden = () => getDocFromServer(doc(db, 'browserKeyProbe', 'forbidden'));
  button.disabled = false;
  status.textContent = 'Ready';
  button.addEventListener('click', async () => {
    button.disabled = true;
    let failure;
    try {
      phase = 'Google sign-in';
      const { user } = loopback
        ? await signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({
          sub: 'synthetic-browser-key-probe',
          email: 'browser-key-probe@example.test',
          email_verified: true,
        })))
        : await signInWithPopup(auth, new GoogleAuthProvider());
      phase = 'forced token refresh';
      if (!await user.getIdToken(true)) throw Error('Token refresh failed.');
      phase = 'authenticated Firestore read';
      if ((await allowed()).data()?.synthetic !== true) throw Error('Synthetic marker missing.');
      phase = 'forbidden Firestore read';
      await denied(forbidden);
      phase = 'signed-out Firestore read';
      await signOut(auth);
      await denied(allowed);
    } catch {
      failure = phase;
    } finally {
      try { await signOut(auth); } catch { failure ??= 'sign-out'; }
      status.textContent = failure ? 'Failed at ' + failure : 'Passed Google sign-in, token refresh, and Firestore read and deny checks';
      button.disabled = false;
    }
  });
} catch {
  status.textContent = 'Failed at ' + phase;
}
