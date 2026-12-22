import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cert, getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const STATE_COLLECTION = 'bot_state';
let stateStore = createLocalJsonStateStore();
const pendingWrites = new Map();

function localPath(key) {
  return key instanceof URL ? fileURLToPath(key) : key;
}

function firestoreDocumentId(key) {
  const resolved = key instanceof URL ? fileURLToPath(key) : String(key);
  return path.basename(resolved);
}

function stateKey(key) {
  return stateStore.isRemote
    ? firestoreDocumentId(key)
    : path.resolve(localPath(key));
}

export function createLocalJsonStateStore() {
  return {
    async read(key) {
      try {
        return JSON.parse(await readFile(localPath(key), 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async write(key, state) {
      await writeFile(localPath(key), `${JSON.stringify(state, null, 2)}\n`);
    },
    isRemote: false,
  };
}

export function createFirestoreJsonStateStore(firestore) {
  function document(key) {
    return firestore.collection(STATE_COLLECTION).doc(firestoreDocumentId(key));
  }

  return {
    async read(key) {
      const snapshot = await document(key).get();
      if (!snapshot.exists) return null;
      const data = snapshot.data();
      if (typeof data.value !== 'string') {
        throw new Error(`Firebase state document ${firestoreDocumentId(key)} has no serialized value.`);
      }
      try {
        return JSON.parse(data.value);
      } catch (error) {
        throw new Error(`Firebase state document ${firestoreDocumentId(key)} contains invalid JSON.`, { cause: error });
      }
    },
    async write(key, state) {
      const value = JSON.stringify(state);
      if (value === undefined) throw new Error(`State ${firestoreDocumentId(key)} is not JSON-serializable.`);
      await document(key).set({
        value,
        updatedAt: new Date().toISOString(),
      });
    },
    async import(key, state, { overwrite = false } = {}) {
      const reference = document(key);
      const value = JSON.stringify(state);
      if (value === undefined) throw new Error(`State ${firestoreDocumentId(key)} is not JSON-serializable.`);
      const data = { value, updatedAt: new Date().toISOString() };
      if (overwrite) {
        await reference.set(data);
      } else {
        await reference.create(data);
      }
    },
    isRemote: true,
  };
}

export async function initializeJsonStateStore({ firestore } = {}) {
  if (stateStore.isRemote) return;
  if (firestore) {
    stateStore = createFirestoreJsonStateStore(firestore);
    return;
  }

  const rawServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!rawServiceAccount) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is required to use Firebase state storage.');
  }

  let serviceAccount;
  try {
    serviceAccount = JSON.parse(rawServiceAccount);
  } catch (error) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid service-account JSON.', { cause: error });
  }
  if (
    typeof serviceAccount.project_id !== 'string'
    || typeof serviceAccount.client_email !== 'string'
    || typeof serviceAccount.private_key !== 'string'
  ) {
    throw new Error('Firebase service-account JSON must include project_id, client_email, and private_key.');
  }

  const appName = 'macinka-state';
  const app = getApps().some(existing => existing.name === appName)
    ? getApp(appName)
    : initializeApp({
      credential: cert(serviceAccount),
      projectId: serviceAccount.project_id,
    }, appName);
  stateStore = createFirestoreJsonStateStore(getFirestore(app));
}

export async function readJsonState(key) {
  const pendingWrite = pendingWrites.get(stateKey(key));
  if (pendingWrite) await pendingWrite;
  return stateStore.read(key);
}

export async function writeJsonState(key, state) {
  const serialized = JSON.stringify(state);
  if (serialized === undefined) throw new Error(`State ${firestoreDocumentId(key)} is not JSON-serializable.`);
  const snapshot = JSON.parse(serialized);
  const keyId = stateKey(key);
  const previousWrite = pendingWrites.get(keyId);
  const write = (previousWrite ? previousWrite.catch(() => {}) : Promise.resolve())
    .then(() => stateStore.write(key, snapshot));
  pendingWrites.set(keyId, write);
  void write.then(
    () => { if (pendingWrites.get(keyId) === write) pendingWrites.delete(keyId); },
    () => { if (pendingWrites.get(keyId) === write) pendingWrites.delete(keyId); },
  );
  return write;
}

// Resolves once every write started so far has finished. Failed writes are reported by whoever started them.
export async function flushJsonState() {
  await Promise.allSettled([...pendingWrites.values()]);
}

export async function importJsonState(key, state, options) {
  if (!stateStore.isRemote) {
    throw new Error('Initialize Firebase before importing state.');
  }
  return stateStore.import(key, state, options);
}
