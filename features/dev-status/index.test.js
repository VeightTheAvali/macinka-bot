import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevStatusFeature, createStatusEmbed, formatDuration, statusCommand } from './index.js';
import { createInstanceRegistry, onlineInstances } from './instances.js';

function memoryStore() {
  const documents = new Map();
  return {
    read: async key => structuredClone(documents.get(key) ?? null),
    write: async (key, value) => { documents.set(key, structuredClone(value)); },
  };
}

const VERSION = {
  commit: 'abcdef1234567890',
  shortCommit: 'abcdef1',
  committedAt: '2026-12-20T10:00:00Z',
  subject: 'feat: something',
  branch: 'main',
  dirty: false,
};

test('formats uptime', () => {
  assert.equal(formatDuration(42_000), '42s');
  assert.equal(formatDuration(3 * 3_600_000 + 5 * 60_000), '3h 5m');
  assert.equal(formatDuration(2 * 86_400_000), '2d');
});

test('instances share one document and drop out when their heartbeat stops', async () => {
  const store = memoryStore();
  let clock = new Date('2026-12-20T12:00:00Z');
  const now = () => clock;
  const first = createInstanceRegistry({ instanceId: 'pc-1', info: { commit: 'aaa' }, now, ...store });
  const second = createInstanceRegistry({ instanceId: 'pc-2', info: { commit: 'bbb' }, now, ...store });

  await first.heartbeat();
  const online = await second.heartbeat();
  assert.deepEqual(online.map(instance => instance.id), ['pc-1', 'pc-2']);

  clock = new Date('2026-12-20T12:05:00Z');
  assert.deepEqual((await second.heartbeat()).map(instance => instance.id), ['pc-2']);

  await second.remove();
  assert.deepEqual((await first.list()).map(instance => instance.id), ['pc-1']);
  assert.deepEqual(onlineInstances({}, Date.now()), []);
});

test('warns the dev channel once when a second instance shows up', async () => {
  const store = memoryStore();
  const notes = [];
  const other = createInstanceRegistry({ instanceId: 'other-pc', ...store });
  await other.heartbeat();

  const feature = createDevStatusFeature({}, {
    notify: async content => { notes.push(content); },
    readVersion: async () => VERSION,
    createRegistry: info => createInstanceRegistry({ instanceId: 'this-pc', info, ...store }),
  });
  await feature.heartbeat();
  await feature.heartbeat();

  assert.equal(notes.length, 1);
  assert.match(notes[0], /Another copy of the bot is running/);
  assert.match(notes[0], /other-pc/);
});

test('/status shows version, memory and instances to developers only', async () => {
  const store = memoryStore();
  const feature = createDevStatusFeature({ readyAt: new Date('2026-12-20T11:00:00Z'), ws: { ping: 87 } }, {
    readVersion: async () => VERSION,
    createRegistry: info => createInstanceRegistry({ instanceId: 'this-pc', info, ...store }),
    memoryUsage: () => ({ rss: 150 * 1024 * 1024, heapUsed: 60 * 1024 * 1024, heapTotal: 90 * 1024 * 1024 }),
    uptimeMs: () => 90 * 60_000,
  });

  function interaction(roleName) {
    const calls = [];
    return {
      calls,
      commandName: statusCommand.name,
      isChatInputCommand: () => true,
      inCachedGuild: () => true,
      member: { roles: { cache: [{ name: roleName }] } },
      reply: async payload => { calls.push(['reply', payload]); },
      deferReply: async payload => { calls.push(['defer', payload]); },
      editReply: async payload => { calls.push(['edit', payload]); },
    };
  }

  const stranger = interaction('Member');
  feature.handleInteraction(stranger);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(stranger.calls[0][1].content, /Developer role/);

  const developer = interaction('Developer');
  feature.handleInteraction(developer);
  await new Promise(resolve => setImmediate(resolve));
  const embed = developer.calls.find(([kind]) => kind === 'edit')[1].embeds[0].data;
  const fields = Object.fromEntries(embed.fields.map(field => [field.name, field.value]));
  assert.equal(embed.title, 'Bot status: 🟢 online');
  assert.match(fields.Version, /`abcdef1` on main: feat: something/);
  assert.equal(fields['Memory'], '150 MB RSS, heap 60 MB / 90 MB');
  assert.equal(fields['Discord ping'], '87 ms');
  assert.match(fields.Uptime, /^1h 30m/);
  assert.match(fields['Instances online (1)'], /\*\*this one\*\*.*`abcdef1`/);
});

test('flags several instances in the embed', () => {
  const embed = createStatusEmbed({
    version: null,
    instances: [
      { id: 'a', host: 'pc', pid: 1, startedAt: '2026-12-20T10:00:00Z' },
      { id: 'b', host: 'pc', pid: 2, startedAt: '2026-12-20T11:00:00Z' },
    ],
    ownId: 'a',
    uptimeMs: 1000,
    readyAt: null,
    memory: { rss: 0, heapUsed: 0, heapTotal: 0 },
    ping: -1,
    nodeVersion: 'v22',
  }).data;
  assert.equal(embed.title, 'Bot status: ⚠️ several instances');
  assert.match(embed.fields.at(-1).value, /answered twice/);
  assert.equal(embed.fields[0].value, 'unknown (not a git checkout)');
});
