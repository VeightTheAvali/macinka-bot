import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { UPLOAD_PROMPT_MARKER, createFurdleFeature } from './index.js';

async function setup(names = ['Roxy', 'Zip']) {
  const namesPath = join(mkdtempSync(join(tmpdir(), 'furdle-')), 'names.json');
  const snapshotsPath = join(dirname(namesPath), 'snapshots.json');
  writeFileSync(namesPath, JSON.stringify(names));
  const client = { user: { id: 'bot' } };
  const fetchImpl = async () => ({ ok: true, text: async () => 'Kibbit\nroxy\nAkira Gold\nKibbit\n' });
  const feature = await createFurdleFeature(client, {
    namesPath,
    snapshotsPath,
    fetchImpl,
    dailyPath: join(dirname(namesPath), 'daily.json'),
    now: () => new Date('2026-12-15T00:00:00.000Z'),
  });
  return { feature, namesPath, snapshotsPath };
}

function uploadMessage({ promptContent = `${UPLOAD_PROMPT_MARKER}\nReply...`, authorId = 'bot', fileName = 'names.txt' } = {}) {
  const replies = [];
  const message = {
    author: { id: 'uploader', bot: false, tag: 'user#0' },
    reference: { messageId: 'prompt' },
    attachments: new Map([['1', { name: fileName, size: 50, url: 'https://cdn.example/names.txt' }]]),
    fetchReference: async () => ({ author: { id: authorId }, content: promptContent }),
    reply: async payload => { replies.push(payload); },
  };
  return { message, replies };
}

test('adds names from a .txt reply to the upload prompt, skipping duplicates', async () => {
  const { feature, namesPath } = await setup();
  const { message, replies } = uploadMessage();
  await feature.handleMessageCreate(message);

  assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip', 'Kibbit', 'Akira Gold']);
  assert.match(replies[0].content, /Added \*\*2\*\* names/);
  assert.match(replies[0].content, /Already on the list \(skipped\): roxy, Kibbit/);
});

test('ignores files that are not replies to the upload prompt', async () => {
  for (const options of [{ authorId: 'someone' }, { promptContent: 'hello' }, { fileName: 'names.png' }]) {
    const { feature, namesPath } = await setup();
    const { message, replies } = uploadMessage(options);
    await feature.handleMessageCreate(message);
    assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip']);
    assert.equal(replies.length, 0);
  }
});

test('/furdle add with names adds them', async () => {
  const { feature, namesPath } = await setup();
  let reply;
  await feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'furdle',
    user: { id: '1', tag: 'user#0' },
    options: { getSubcommand: () => 'add', getSubcommandGroup: () => null, getString: () => 'Nova, zip, Dolfy' },
    reply: async payload => { reply = payload; },
  });
  assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip', 'Nova', 'Dolfy']);
  assert.match(reply.content, /Added \*\*2\*\* names/);
});

function dispatchFurdle(feature, {
  subcommand,
  group = null,
  userId = 'moderator',
  canManage = true,
  isDeveloperRole = false,
  names,
  snapshotId,
} = {}) {
  return new Promise(resolve => {
    feature.handleInteraction({
      isChatInputCommand: () => true,
      commandName: 'furdle',
      user: { id: userId, tag: `${userId}#0` },
      memberPermissions: { has: () => canManage },
      inCachedGuild: () => true,
      member: {
        roles: {
          cache: isDeveloperRole ? [{ name: 'Developer' }] : [],
        },
      },
      options: {
        getSubcommand: () => subcommand,
        getSubcommandGroup: () => group,
        getString: () => names,
        getInteger: () => snapshotId,
      },
      reply: async payload => resolve(payload),
    });
  });
}

test('snapshots every add with attribution and lets moderators list and restore', async () => {
  const { feature, namesPath, snapshotsPath } = await setup();
  await dispatchFurdle(feature, { subcommand: 'add', userId: 'adder', names: 'Nova' });
  await dispatchFurdle(feature, { subcommand: 'add', userId: 'duplicate-adder', names: 'Roxy' });

  const history = JSON.parse(readFileSync(snapshotsPath, 'utf8'));
  assert.equal(history.snapshots.length, 2);
  assert.deepEqual(history.snapshots[0].names, ['Roxy', 'Zip']);
  assert.deepEqual(history.snapshots[0].addedNames, ['Nova']);
  assert.equal(history.snapshots[0].actorId, 'adder');
  assert.deepEqual(history.snapshots[1].addedNames, []);

  const denied = await dispatchFurdle(feature, { subcommand: 'list', group: 'snapshot', canManage: false });
  assert.match(denied.content, /Manage Messages permission/);

  const listed = await dispatchFurdle(feature, { subcommand: 'list', group: 'snapshot' });
  assert.match(listed.content, /<@adder>/);
  assert.match(listed.content, /Nova/);

  const saved = await dispatchFurdle(feature, { subcommand: 'save', group: 'snapshot' });
  assert.match(saved.content, /snapshot \*\*#3\*\*/);

  const restored = await dispatchFurdle(feature, {
    subcommand: 'restore',
    group: 'snapshot',
    snapshotId: 1,
  });
  assert.match(restored.content, /Restored snapshot \*\*#1\*\*/);
  assert.deepEqual(JSON.parse(readFileSync(namesPath, 'utf8')), ['Roxy', 'Zip']);

  const afterRestore = JSON.parse(readFileSync(snapshotsPath, 'utf8'));
  assert.equal(afterRestore.snapshots.at(-1).action, 'restore');
  assert.equal(afterRestore.snapshots.at(-1).targetId, 1);
  assert.deepEqual(afterRestore.snapshots.at(-1).names, ['Roxy', 'Zip', 'Nova']);
});

test('keeps only the latest 20 Furdle name snapshots', async () => {
  const { feature, snapshotsPath } = await setup();
  for (let index = 0; index < 21; index += 1) {
    await feature.addNames([`TestName${String(index).padStart(2, '0')}`], { id: `user-${index}`, tag: `user-${index}` });
  }

  const history = JSON.parse(readFileSync(snapshotsPath, 'utf8'));
  assert.equal(history.snapshots.length, 20);
  assert.equal(history.snapshots[0].id, 2);
  assert.equal(history.snapshots.at(-1).id, 21);
});

function play(feature, userId, subcommand, name) {
  return new Promise(resolve => {
    feature.handleInteraction({
      isChatInputCommand: () => true,
      commandName: 'furdle',
      user: { id: userId, tag: 'user#0' },
      options: { getSubcommand: () => subcommand, getSubcommandGroup: () => null, getString: () => name },
      reply: async payload => resolve(payload),
      followUp: async () => {},
    });
  });
}

test('/furdle start shows the guess command and gives everyone the same name', async () => {
  const { feature } = await setup(['Roxy', 'Nova']);
  const a = await play(feature, '1', 'start');
  const b = await play(feature, '2', 'start');
  assert.equal(a.embeds[0].data.title, b.embeds[0].data.title);
  const fields = a.embeds[0].data.fields.map(field => field.name);
  assert.deepEqual(fields, ['How to guess', 'Keyboard']);
  assert.match(a.embeds[0].data.fields[0].value, /\/furdle guess name:/);
});

test('a finished game cannot be replayed the same day', async () => {
  const { feature } = await setup(['Roxy', 'Nova']);
  await play(feature, '1', 'start');
  await play(feature, '1', 'giveup');
  const again = await play(feature, '1', 'start');
  assert.match(again.embeds[0].data.footer.text, /already played/);
  const guess = await play(feature, '1', 'guess', 'Roxy');
  assert.match(guess.content, /already finished/);
});

test('solving the Furdle earns Fur Points', async () => {
  const namesPath = join(mkdtempSync(join(tmpdir(), 'furdle-')), 'names.json');
  writeFileSync(namesPath, JSON.stringify(['Roxy']));
  const awards = [];
  const feature = await createFurdleFeature({ user: { id: 'bot' } }, {
    namesPath,
    snapshotsPath: join(dirname(namesPath), 'snapshots.json'),
    dailyPath: join(dirname(namesPath), 'daily.json'),
    getDate: () => '2026-12-17',
    furPoints: { award: async (...args) => (awards.push(args), 10) },
  });
  const replies = [];
  const run = (subcommand, name) => feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'furdle',
    user: { id: 'player', tag: 'player#0' },
    options: { getSubcommand: () => subcommand, getSubcommandGroup: () => null, getString: () => name },
    reply: async payload => replies.push(payload),
    followUp: async payload => replies.push(payload),
  });
  await run('start');
  await run('guess', 'Roxy');
  assert.deepEqual(awards, [['furdle', '2026-12-17', 'player']]);
  assert.ok(JSON.stringify(replies[1].embeds[0].data).includes('+10 Fur Points'));
});

test('/furdle names lists sorted names only for moderators and developers', async () => {
  const { feature } = await setup(['Zip', 'akira', 'Roxy']);

  const denied = await dispatchFurdle(feature, { subcommand: 'names', canManage: false, isDeveloperRole: false });
  assert.equal(denied.flags, 64);
  assert.match(denied.content, /Manage Messages permission or the Developer role/);

  const modReply = await dispatchFurdle(feature, { subcommand: 'names', canManage: true, isDeveloperRole: false });
  assert.equal(modReply.flags, 64);
  assert.equal(modReply.content, 'Available Furdle names (**3**):\nakira, Roxy, Zip');

  const devReply = await dispatchFurdle(feature, { subcommand: 'names', canManage: false, isDeveloperRole: true });
  assert.equal(devReply.flags, 64);
  assert.equal(devReply.content, 'Available Furdle names (**3**):\nakira, Roxy, Zip');

  await dispatchFurdle(feature, { subcommand: 'add', userId: 'adder', names: 'Amber' });
  const updated = await dispatchFurdle(feature, { subcommand: 'names', canManage: true });
  assert.equal(updated.content, 'Available Furdle names (**4**):\nakira, Amber, Roxy, Zip');
});

test('/furdle names attaches a .txt file when the list exceeds Discord message length', async () => {
  const manyNames = Array.from({ length: 250 }, (_, index) => `Fursuiter${String(index).padStart(3, '0')}`);
  const { feature } = await setup(manyNames);

  const reply = await dispatchFurdle(feature, { subcommand: 'names', canManage: true });
  assert.equal(reply.flags, 64);
  assert.match(reply.content, /Available Furdle names \(\*\*250\*\*\)/);
  assert.equal(reply.files.length, 1);
  assert.equal(reply.files[0].name, 'furdle-names.txt');
  const fileText = reply.files[0].attachment.toString('utf8');
  assert.match(fileText, /^Fursuiter000\nFursuiter001\n/);
  assert.equal(fileText.trim().split('\n').length, 250);
});
