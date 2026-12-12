import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UPLOAD_PROMPT_MARKER, createFurdleFeature } from './index.js';

function setup(names = ['Roxy', 'Zip']) {
  const namesPath = join(mkdtempSync(join(tmpdir(), 'furdle-')), 'names.json');
  writeFileSync(namesPath, JSON.stringify(names));
  const client = { user: { id: 'bot' } };
  const fetchImpl = async () => ({ ok: true, text: async () => 'Kibbit\nroxy\nAkira Gold\nKibbit\n' });
  const feature = createFurdleFeature(client, { namesPath, fetchImpl });
  return { feature, namesPath };
}

function uploadMessage({ promptContent = `${UPLOAD_PROMPT_MARKER}\nReply...`, authorId = 'bot', fileName = 'names.txt' } = {}) {
  const replies = [];
  const message = {
    author: { bot: false, tag: 'user#0' },
    reference: { messageId: 'prompt' },
    attachments: new Map([['1', { name: fileName, size: 50, url: 'https://cdn.example/names.txt' }]]),
    fetchReference: async () => ({ author: { id: authorId }, content: promptContent }),
    reply: async payload => { replies.push(payload); },
  };
  return { message, replies };
}

async function settle() {
  for (let i = 0; i < 10; i += 1) await new Promise(resolve => setImmediate(resolve));
}

test('adds names from a .txt reply to the upload prompt, skipping duplicates', async () => {
  const { feature, namesPath } = setup();
  const { message, replies } = uploadMessage();
  feature.handleMessageCreate(message);
  await settle();

  assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip', 'Kibbit', 'Akira Gold']);
  assert.match(replies[0].content, /Added \*\*2\*\* names/);
  assert.match(replies[0].content, /Already on the list \(skipped\): roxy, Kibbit/);
});

test('ignores files that are not replies to the upload prompt', async () => {
  for (const options of [{ authorId: 'someone' }, { promptContent: 'hello' }, { fileName: 'names.png' }]) {
    const { feature, namesPath } = setup();
    const { message, replies } = uploadMessage(options);
    feature.handleMessageCreate(message);
    await settle();
    assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip']);
    assert.equal(replies.length, 0);
  }
});

test('/furdle add with names adds them', async () => {
  const { feature, namesPath } = setup();
  let reply;
  feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'furdle',
    user: { id: '1', tag: 'user#0' },
    options: { getSubcommand: () => 'add', getString: () => 'Nova, zip, Dolfy' },
    reply: async payload => { reply = payload; },
  });
  await settle();
  assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip', 'Nova', 'Dolfy']);
  assert.match(reply.content, /Added \*\*2\*\* names/);
});
