import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createNsfwInactivityFeature, formatLogLine, inactivityAction } from './index.js';

const DAY = 86_400_000;

test('inactivityAction warns before and removes after the limit', () => {
  const base = { lastActive: 0, inactiveDays: 14, warnDays: 2 };
  assert.equal(inactivityAction({ ...base, now: 11 * DAY }), null);
  assert.equal(inactivityAction({ ...base, now: 12 * DAY }), 'warn');
  assert.equal(inactivityAction({ ...base, now: 12 * DAY, warnedAt: 1 }), null);
  assert.equal(inactivityAction({ ...base, now: 14 * DAY, warnedAt: 1 }), 'remove');
  assert.equal(inactivityAction({ ...base, warnDays: 0, now: 13 * DAY }), null);
});

function makeMember(id, roleIds, { bot = false } = {}) {
  const roles = new Set(roleIds);
  const member = {
    id,
    displayName: `Display ${id}`,
    user: { id, bot, username: id, tag: `${id}#0`, displayAvatarURL: () => null },
    dms: [],
    roles: {
      cache: { has: roleId => roles.has(roleId) },
      remove: async ids => { for (const roleId of ids) roles.delete(roleId); },
    },
    send: async payload => member.dms.push(payload.content),
    held: roles,
  };
  return member;
}

async function setup(members) {
  const dir = mkdtempSync(join(tmpdir(), 'nsfw-'));
  const statePath = join(dir, 'state.json');
  const logPath = join(dir, 'logs', 'nsfw.log');
  const clock = { now: 1_000 * DAY };
  const logs = [];
  const roleList = [{ id: 'top', name: 'Top Gooner' }, { id: 'nsfw', name: 'gooner' }, { id: 'irl', name: 'IRL NSFW' }];
  const guild = {
    id: 'g',
    name: 'Server',
    roles: { cache: { get: id => roleList.find(role => role.id === id), find: predicate => roleList.find(predicate) } },
    members: { fetch: async () => new Map(members.map(member => [member.id, member])) },
    channels: { fetch: async id => (id === 'dev' ? { id, send: async payload => logs.push(payload) } : null) },
  };
  const client = { guilds: { cache: new Map([['g', guild]]) } };
  const make = () => createNsfwInactivityFeature(client, { statePath, logPath, nsfwRoleId: '', irlRoleId: 'irl', devChannelId: 'dev', inactiveDays: 14, warnDays: 2, now: () => clock.now });
  return { feature: await make(), make, clock, logs, logPath };
}

test('first run starts counting instead of removing, then warns and removes inactive holders', async () => {
  const idle = makeMember('idle', ['nsfw', 'irl']);
  const active = makeMember('active', ['nsfw']);
  const bot = makeMember('bot', ['nsfw'], { bot: true });
  const { feature, make, clock, logs, logPath } = await setup([idle, active, bot]);

  await feature.check();
  assert.equal(idle.held.size, 2, 'nobody loses roles on the first run');

  clock.now += 12 * DAY;
  feature.handleMessageCreate({ guildId: 'g', author: { id: 'active', bot: false } });
  await feature.check();
  assert.equal(idle.dms.length, 1);
  assert.match(idle.dms[0], /Heads up/);

  // State survives a restart.
  const restarted = await make();
  clock.now += 2 * DAY;
  await restarted.check();
  assert.equal(idle.held.size, 0);
  assert.match(idle.dms[1], /removed/);
  assert.match(idle.dms[1], /nsfw-irl request/);
  assert.equal(active.held.size, 1);
  assert.equal(bot.held.size, 1);
  assert.equal(logs.length, 1, 'only the removal is announced in the dev channel');
  const embed = logs[0].embeds[0].data;
  assert.match(embed.fields[0].value, /<@idle>/);
  assert.match(embed.fields[0].value, /Display idle \(@idle\)/);
  assert.match(embed.fields[1].value, /gooner/);
  assert.match(embed.fields[1].value, /IRL NSFW/);
  assert.deepEqual(logs[0].allowedMentions, { parse: [] });

  const lines = readFileSync(logPath, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /WARNED .*Display idle \(@idle\) \[idle\] \| roles: gooner, IRL NSFW/);
  assert.match(lines[1], /REMOVED .*\[idle\] .*inactive 14 days/);

  let reply;
  restarted.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'nsfw-activity',
    guildId: 'g',
    options: { getSubcommand: () => 'history', getUser: () => null },
    reply: async payload => { reply = payload; },
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(reply.embeds[0].data.description, /<@idle> \(Display idle \(@idle\)\) lost \*\*gooner, IRL NSFW\*\*/);
});

test('formatLogLine writes a readable line', () => {
  const line = formatLogLine({
    at: Date.UTC(2026, 11, 20, 21, 0), action: 'removed', guildName: 'Server', userId: '1', userName: '@pepa',
    roles: ['gooner'], lastActive: Date.UTC(2026, 11, 6, 10, 30), inactiveDays: 14,
  });
  assert.equal(line, '2026-12-20 22:00 | REMOVED | @pepa [1] | roles: gooner | inactive 14 days | last active: 2026-12-06 11:30 | server: Server');
});

test('exempt members keep their roles', async () => {
  const idle = makeMember('idle', ['nsfw']);
  const { feature, clock } = await setup([idle]);
  await feature.check();
  const interaction = {
    isChatInputCommand: () => true,
    commandName: 'nsfw-activity',
    guildId: 'g',
    options: { getSubcommand: () => 'exempt', getUser: () => ({ id: 'idle' }) },
    reply: async () => {},
  };
  feature.handleInteraction(interaction);
  await new Promise(resolve => setTimeout(resolve, 10));
  clock.now += 30 * DAY;
  await feature.check();
  assert.equal(idle.held.size, 1);
});

test('reactions and joining voice count as activity', async () => {
  const idle = makeMember('m', ['nsfw']);
  const { feature, clock } = await setup([idle]);
  await feature.check();
  clock.now += 13 * DAY;
  feature.handleReactionAdd({ message: { guildId: 'g' } }, { id: 'm', bot: false });
  clock.now += 13 * DAY;
  feature.handleVoiceStateUpdate({ channelId: null }, { channelId: 'v', guild: { id: 'g' }, member: { user: { id: 'm', bot: false } } });
  clock.now += 13 * DAY;
  await feature.check();
  assert.equal(idle.held.size, 1);
});
