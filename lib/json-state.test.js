import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createFirestoreJsonStateStore,
  initializeJsonStateStore,
  readJsonState,
  writeJsonState,
} from './json-state.js';

function createFirestoreMock() {
  const documents = new Map();
  return {
    documents,
    collection(name) {
      assert.equal(name, 'bot_state');
      return {
        doc(id) {
          return {
            get: async () => ({
              exists: documents.has(id),
              data: () => documents.get(id),
            }),
            set: async value => documents.set(id, value),
            create: async value => {
              if (documents.has(id)) throw Object.assign(new Error('Already exists'), { code: 6 });
              documents.set(id, value);
            },
          };
        },
      };
    },
  };
}

test('Firestore state round-trips JSON and omits undefined fields like local JSON storage', async () => {
  const firestore = createFirestoreMock();
  const store = createFirestoreJsonStateStore(firestore);
  const key = 'C:\\state\\bot-status.json';
  const original = { status: 'online', unused: undefined, nested: { ok: true } };

  await store.write(key, original);

  assert.deepEqual(await store.read(key), { status: 'online', nested: { ok: true } });
  assert.ok(firestore.documents.get('bot-status.json').updatedAt);
});

test('Firestore migration creates by default and overwrites only when requested', async () => {
  const store = createFirestoreJsonStateStore(createFirestoreMock());
  const key = '.reminders.json';

  await store.import(key, { reminders: [] });
  await assert.rejects(store.import(key, { reminders: ['new'] }), error => error.code === 6);
  await store.import(key, { reminders: ['new'] }, { overwrite: true });

  assert.deepEqual(await store.read(key), { reminders: ['new'] });
});

test('Firebase storage initialization fails clearly when credentials are missing', async () => {
  const previousCredentials = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  try {
    await assert.rejects(
      initializeJsonStateStore(),
      /FIREBASE_SERVICE_ACCOUNT_JSON is required/,
    );
  } finally {
    if (previousCredentials === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = previousCredentials;
  }
});

test('queued state writes preserve invocation order', async () => {
  const documents = new Map();
  const firestore = {
    collection: () => ({
      doc: id => ({
        get: async () => ({ exists: documents.has(id), data: () => documents.get(id) }),
        set: async value => {
          if (JSON.parse(value.value).version === 1) await new Promise(resolve => setTimeout(resolve, 10));
          documents.set(id, value);
        },
        create: async value => documents.set(id, value),
      }),
    }),
  };
  await initializeJsonStateStore({ firestore });

  await Promise.all([
    writeJsonState('ordered.json', { version: 1 }),
    writeJsonState('ordered.json', { version: 2 }),
  ]);

  assert.deepEqual(await readJsonState('ordered.json'), { version: 2 });
});
