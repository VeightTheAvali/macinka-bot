import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkHierarchy, createModerationFeature, formatDuration, moderationCommands, parseDuration } from './index.js';

const NOW = Date.UTC(2026, 11, 13, 12, 0);
const member = (id, position, extra = {}) => ({
  id,
  roles: { highest: { position } },
  user: { id, username: `user${id}`, send: async () => {} },
  ...extra,
});

async function setup() {
  const statePath = join(mkdtempSync(join(tmpdir(), 'moderation-')), 'warnings.json');
  const logs = [];
  const modLog = { id: 'log', name: 'mod-log', isTextBased: () => true, send: async payload => { logs.push(payload); } };
  const client = { channels: { fetch: async () => modLog } };
  const make = () => createModerationFeature(client, { statePath, modLogChannelId: 'log', now: () => NOW });
  return { feature: await make(), make, logs };
}

function interaction(commandName, options, { moderator = member('mod', 5), me = member('bot', 10), channel } = {}) {
  const calls = { replies: [], bans: [], kicks: [], timeouts: [] };
  const guild = {
    name: 'Macinka',
    ownerId: 'owner',
    members: {
      me,
      ban: async (id, opts) => { calls.bans.push({ id, opts }); },
      unban: async () => {},
    },
    bans: { fetch: async () => { throw new Error('Unknown Ban'); } },
    roles: { everyone: { id: 'guild' } },
    channels: { cache: { find: () => null } },
  };
  return {
    calls,
    commandName,
    guild,
    guildId: 'g1',
    channel,
    channelId: channel?.id ?? 'c1',
    member: moderator,
    user: moderator.user,
    deferred: false,
    replied: false,
    isChatInputCommand: () => true,
    inGuild: () => true,
    options: {
      getUser: name => options[name]?.user ?? options[name] ?? null,
      getMember: name => (options[name]?.roles ? options[name] : null),
      getString: name => options[name] ?? null,
      getInteger: name => options[name] ?? null,
      getChannel: name => options[name] ?? null,
    },
    reply: async payload => { calls.replies.push(payload); },
    editReply: async payload => { calls.replies.push(payload); },
    deferReply: async function () { this.deferred = true; },
  };
}

test('every command is hidden from members without the matching permission', () => {
  const names = moderationCommands.map(command => command.name);
  assert.deepEqual(names, ['ban', 'unban', 'kick', 'timeout', 'untimeout', 'warn', 'warnings', 'unwarn', 'purge', 'slowmode', 'lock', 'unlock']);
  for (const command of moderationCommands) {
    assert.ok(command.toJSON().default_member_permissions, `/${command.name} has no default permission`);
  }
});

test('parses and formats durations', () => {
  assert.equal(parseDuration('10m'), 600_000);
  assert.equal(parseDuration('1h30m'), 5_400_000);
  assert.equal(parseDuration('2 hours 15 min'), 8_100_000);
  assert.equal(parseDuration('1d'), 86_400_000);
  assert.equal(parseDuration('1.5h'), 5_400_000);
  assert.equal(parseDuration('15'), 900_000);
  assert.equal(parseDuration('30', 's'), 30_000);
  assert.equal(parseDuration('soon'), null);
  assert.equal(parseDuration('10 parsecs'), null);
  assert.equal(parseDuration(''), null);
  assert.equal(formatDuration(5_400_000), '1h 30m');
  assert.equal(formatDuration(86_400_000 + 1_000), '1d 1s');
});

test('role hierarchy decides who can act on whom', () => {
  const moderator = member('mod', 5);
  const me = member('bot', 10);
  const base = { action: 'kick', moderator, me, ownerId: 'owner' };
  assert.equal(checkHierarchy({ ...base, target: member('u', 1) }), null);
  assert.equal(checkHierarchy({ ...base, target: null }), null);
  assert.match(checkHierarchy({ ...base, target: moderator }), /yourself/);
  assert.match(checkHierarchy({ ...base, target: me }), /myself/);
  assert.match(checkHierarchy({ ...base, target: member('owner', 1) }), /server owner/);
  assert.match(checkHierarchy({ ...base, target: member('u', 5) }), /as high as or higher than yours/);
  assert.match(checkHierarchy({ ...base, moderator: member('owner', 1), target: member('u', 12) }), /not below mine/);
  // The owner may act on anyone below the bot, and warnings don't need the bot's role to be higher.
  assert.equal(checkHierarchy({ ...base, moderator: member('owner', 1), target: member('u', 8) }), null);
  assert.equal(checkHierarchy({ ...base, action: 'warn', moderator: member('mod', 20), target: member('u', 12) }), null);
});

test('warnings are saved, listed, logged and removed', async () => {
  const { feature, make, logs } = await setup();
  const target = member('u1', 1);
  const first = interaction('warn', { user: target, reason: 'Spam' });
  await feature.handleInteraction(first);
  assert.match(first.calls.replies[0].content, /Warned <@u1> \(warning #1, 1 in total\)/);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].embeds[0].data.title, 'Member warned');

  await feature.handleInteraction(interaction('warn', { user: target, reason: 'More spam' }));
  const reloaded = await make();
  assert.deepEqual(reloaded.listWarnings('g1', 'u1').map(warning => warning.reason), ['Spam', 'More spam']);

  const list = interaction('warnings', { user: target });
  await reloaded.handleInteraction(list);
  assert.match(list.calls.replies[0].embeds[0].data.description, /#2.*\n.*More spam/);

  const unwarn = interaction('unwarn', { user: target, id: 1 });
  await reloaded.handleInteraction(unwarn);
  assert.match(unwarn.calls.replies[0].content, /Removed warning #1/);
  assert.equal(reloaded.listWarnings('g1', 'u1').length, 1);

  const all = interaction('unwarn', { user: target });
  await reloaded.handleInteraction(all);
  assert.equal(reloaded.listWarnings('g1', 'u1').length, 0);
});

test('a moderator cannot kick someone with a higher role', async () => {
  const { feature, logs } = await setup();
  let kicked = false;
  const target = member('u1', 7, { kick: async () => { kicked = true; } });
  const call = interaction('kick', { user: target, reason: 'x' });
  await feature.handleInteraction(call);
  assert.equal(kicked, false);
  assert.match(call.calls.replies[0].content, /higher than yours/);
  assert.equal(call.calls.replies[0].flags, 64);
  assert.equal(logs.length, 0);
});

test('ban works on users who already left and records the reason', async () => {
  const { feature, logs } = await setup();
  const user = { id: 'gone', username: 'gone', send: async () => {} };
  const call = interaction('ban', { user, reason: 'Raid', delete_messages: 86_400 });
  await feature.handleInteraction(call);
  assert.deepEqual(call.calls.bans, [{ id: 'gone', opts: { reason: 'usermod: Raid', deleteMessageSeconds: 86_400 } }]);
  assert.equal(logs[0].embeds[0].data.title, 'Member banned');
});

test('timeout rejects bad and too long durations', async () => {
  const { feature } = await setup();
  const timeouts = [];
  const target = member('u1', 1, { timeout: async ms => { timeouts.push(ms); }, permissions: { has: () => false } });
  const bad = interaction('timeout', { user: target, duration: 'later' });
  await feature.handleInteraction(bad);
  assert.match(bad.calls.replies[0].content, /don't understand/);
  const long = interaction('timeout', { user: target, duration: '30d' });
  await feature.handleInteraction(long);
  assert.match(long.calls.replies[0].content, /28 days/);
  const ok = interaction('timeout', { user: target, duration: '1h' });
  await feature.handleInteraction(ok);
  assert.deepEqual(timeouts, [3_600_000]);
  assert.match(ok.calls.replies[0].content, /Timed out <@u1> for 1h/);
});

test('purge deletes only the chosen member\'s unpinned messages', async () => {
  const { feature } = await setup();
  const messages = [
    { id: '1', author: { id: 'a' }, pinned: false },
    { id: '2', author: { id: 'b' }, pinned: false },
    { id: '3', author: { id: 'a' }, pinned: true },
    { id: '4', author: { id: 'a' }, pinned: false },
    { id: '5', author: { id: 'a' }, pinned: false },
  ];
  let deletedIds;
  const channel = {
    id: 'c1',
    messages: { fetch: async () => new Map(messages.map(message => [message.id, message])) },
    bulkDelete: async (list, filterOld) => {
      assert.equal(filterOld, true);
      deletedIds = list.map(message => message.id);
      return new Map(list.map(message => [message.id, message]));
    },
  };
  const call = interaction('purge', { amount: 2, user: { id: 'a', username: 'a' } }, { channel });
  await feature.handleInteraction(call);
  assert.deepEqual(deletedIds, ['1', '4']);
  assert.match(call.calls.replies[0].content, /Deleted 2 messages from <@a>/);
});

test('ignores other commands', async () => {
  const { feature } = await setup();
  const call = interaction('help', {});
  await feature.handleInteraction(call);
  assert.equal(call.calls.replies.length, 0);
});
