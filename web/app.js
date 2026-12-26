// Sign-in and storage for the standalone site. The app itself is written for the
// Claude artifact runtime, so this offers the same `claude.use(...)` calls on top
// of Google sign-in, Firestore and our own /api routes.
import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider, connectAuthEmulator, deleteUser, getAuth, onAuthStateChanged,
  reauthenticateWithCredential, reauthenticateWithPopup, signInWithCredential, signInWithPopup, signOut,
} from 'firebase/auth';
import {
  addDoc, collection, connectFirestoreEmulator, deleteDoc, doc, getDocs,
  initializeFirestore, onSnapshot, setDoc, writeBatch,
} from 'firebase/firestore';

const $ = (id) => document.getElementById(id);
const app = initializeApp(__FIREBASE_CONFIG__);
const auth = getAuth(app);
const store = initializeFirestore(app, { ignoreUndefinedProperties: true });
if (__EMULATORS__) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(store, '127.0.0.1', 8080);
}

// The tests have no Google to talk to, so the emulator build signs in with a made-up
// account instead of the pop-up. This branch is not in the real build.
const testAccount = () => GoogleAuthProvider.credential(
  JSON.stringify({ sub: window.testEmail, email: window.testEmail, email_verified: true }),
);
const askGoogle = () => (__EMULATORS__
  ? signInWithCredential(auth, testAccount())
  : signInWithPopup(auth, new GoogleAuthProvider()));
const askGoogleAgain = () => (__EMULATORS__
  ? reauthenticateWithCredential(auth.currentUser, testAccount())
  : reauthenticateWithPopup(auth.currentUser, new GoogleAuthProvider()));

let user = null;
const mine = (name) => collection(store, 'users', user.uid, name);

/* ---------- what the app asks for ---------- */
const db = {
  // The app names its own path; here each account always gets its own collection.
  collection: () => ({
    doc: (id) => ({
      set: (data) => setDoc(doc(mine('items'), id), data),
      delete: () => deleteDoc(doc(mine('items'), id)),
    }),
    onSnapshot: (next, fail) => onSnapshot(mine('items'), { includeMetadataChanges: true }, next, fail),
  }),
};

async function shrink(file) {
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error('That image could not be opened. Try a JPEG or PNG.');
  });
  const scale = Math.min(1, 1568 / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return { type: 'image/jpeg', data: canvas.toDataURL('image/jpeg', 0.85).split(',')[1] };
}

async function ask(messages, { images, webSearch, onText } = {}) {
  const body = { messages, webSearch: !!webSearch };
  if (images?.[0]) body.image = await shrink(images[0]);
  const reply = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await auth.currentUser.getIdToken()}` },
    body: JSON.stringify(body),
  });
  const raise = ({ code, message }) => {
    throw Object.assign(new Error(message), { code: code === 'rate_limited' ? code : undefined });
  };
  if (!reply.ok) raise((await reply.json().catch(() => ({}))).error || { message: 'Something went wrong. Try again.' });

  const reader = reply.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '', pending = '', finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const lines = (pending + value).split('\n');
    pending = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const part = JSON.parse(line);
      if (part.error) raise(part.error);
      if (part.done) finished = true;
      if (part.text) {
        text += part.text;
        onText?.({ text });
      }
    }
  }
  if (!finished) raise({ message: 'The answer was cut off. Try again.' });
  return { text };
}

export function findJson(text) {
  // Claude can put a sentence before or after the JSON, so try each opening bracket.
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{' && text[i] !== '[') continue;
    const close = text[i] === '{' ? '}' : ']';
    for (let j = text.lastIndexOf(close); j > i; j = text.lastIndexOf(close, j - 1)) {
      try { return JSON.parse(text.slice(i, j + 1)); } catch { /* keep looking */ }
    }
  }
  throw new Error('The answer was not readable. Try again.');
}

const sample = (messages, options) => ask(messages, options);
sample.json = async (prompt, options) => findJson((await ask([{ role: 'user', content: prompt }], options)).text);
sample.limits = async () => ({ images: true, webSearch: true });

// Everyone sees MIT's public calendar plus the events they added themselves.
const calendar = {
  watchTool(_server, _tool, _args, notify) {
    let shared = null, own = null;
    const send = () => {
      if (!shared || !own) return;
      const from = Date.now() - 6 * 36e5;
      const events = [...own, ...shared].filter((e) => new Date(e.end?.dateTime || e.start.dateTime).getTime() > from);
      notify({ type: 'data', result: { payload: { events } } });
    };
    fetch('/api/events')
      .then((r) => (r.ok ? r.json() : { events: [] }))
      .catch(() => ({ events: [] }))
      .then((r) => { shared = r.events; send(); });
    const unsubscribe = onSnapshot(
      mine('events'),
      (snap) => { own = snap.docs.map((d) => ({ ...d.data(), own: true })); send(); },
      () => { own = []; send(); },
    );
    return { unsubscribe };
  },
  async callTool(_server, tool, a) {
    if (tool !== 'create_event') throw new Error('Not available here.');
    await addDoc(mine('events'), {
      summary: String(a.summary).slice(0, 200),
      start: { dateTime: a.startTime },
      end: { dateTime: a.endTime },
      location: String(a.location || '').slice(0, 300),
      description: String(a.description || '').slice(0, 2000),
    });
  },
};

const parts = { db, sample, mcp: calendar, user: { id: async () => user.uid } };
window.claude = { use: async (name) => parts[name] };

/* ---------- sign-in ---------- */
const say = (text) => { $('gmsg').textContent = text; };
const forgetBrowserCopy = () => {
  for (const key of Object.keys(localStorage)) if (key.startsWith('cp_')) localStorage.removeItem(key);
};

const PROBLEMS = {
  'auth/popup-closed-by-user': 'The Google window was closed before you finished. Try again.',
  'auth/cancelled-popup-request': '',
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
  'auth/unauthorized-domain': 'This web address is not set up for sign-in yet. The app owner needs to add it in Firebase.',
  'auth/requires-recent-login': 'Sign in again, then retry.',
};
const problem = (error) => PROBLEMS[error.code] ?? 'Google sign-in did not work. Try again.';

$('gbtn').onclick = async () => {
  $('gbtn').disabled = true;
  say('');
  try {
    await askGoogle();
  } catch (error) {
    say(problem(error));
  }
  $('gbtn').disabled = false;
};

let started = false;
function start() {
  started = true;
  // A shared computer must not show one person's chat to the next.
  if (localStorage.getItem('cp_uid') !== user.uid) forgetBrowserCopy();
  localStorage.setItem('cp_uid', user.uid);
  $('gate').hidden = true;
  const script = document.createElement('script');
  script.textContent = $('app-code').textContent;
  document.body.append(script);
  $('acct').textContent = (user.displayName || user.email || '?').trim()[0].toUpperCase();
  $('acct').hidden = false;
  $('acctmail').textContent = user.email || '';
}

onAuthStateChanged(auth, (now) => {
  if (started && now?.uid !== user.uid) {
    // Signed out, here or in another tab: reload so nothing stays on screen.
    forgetBrowserCopy();
    location.reload();
    return;
  }
  user = now;
  if (user && !started) start();
  if (!user) {
    $('gate').hidden = false;
    $('gload').hidden = true;
    $('gform').hidden = false;
  }
});

/* ---------- account menu ---------- */
$('acct').onclick = () => $('acctd').showModal();
$('acctx').onclick = () => $('acctd').close();
$('acctout').onclick = () => signOut(auth);
$('acctdel').onclick = () => { $('acctdel').hidden = true; $('acctsure').hidden = false; };
$('acctno').onclick = () => { $('acctdel').hidden = false; $('acctsure').hidden = true; };
$('acctyes').onclick = async () => {
  $('acctyes').disabled = true;
  try {
    // Google asks who you are again, so nobody can erase an account left open.
    await askGoogleAgain();
    for (const name of ['items', 'events']) {
      const { docs } = await getDocs(mine(name));
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(store);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
    await deleteUser(auth.currentUser);
  } catch (error) {
    $('acctmsg').textContent = error.code?.startsWith('auth/') ? problem(error) : 'Could not delete everything. Try again.';
    $('acctyes').disabled = false;
  }
};
