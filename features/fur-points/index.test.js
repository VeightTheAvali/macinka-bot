import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { solvedWordleResults } from '../wordle/index.js';
import { FUR_POINTS_MANAGER_IDS } from '../../lib/config.js';
import { createFurPointsFeature, furPointsCommand } from './index.js';

const rewards = { furdle: 10, wordle: 5, trivia: 3 };

async function setup() {
  const statePath = join(mkdtempSync(join(tmpdir(), 'fur-')), 'state.json');
  const clock = { now: Date.UTC(2026, 11, 17) };
  const make = () => createFurPointsFeature({}, { statePath, rewards, now: () => clock.now });
  return { feature: await make(), make, clock };
}

test('rewards each member once per puzzle and keeps balances across restarts', async () => {
  const { feature, make } = await setup();
  assert.equal(await feature.award('furdle', '2026-12-17', 'a'), 10);
  assert.equal(await feature.award('furdle', '2026-12-17', 'a'), 0, 'no duplicate reward');
  assert.equal(await feature.award('furdle', '2026-12-18', 'a'), 10);
  assert.equal(await feature.award('wordle', '2026-12-17', 'a'), 5);
  assert.equal(await feature.award('trivia', '2026-12-17', 'b'), 3);
  assert.equal(await feature.award('unknown', '2026-12-17', 'b'), 0);
  const restarted = await make();
  assert.equal(restarted.balance('a'), 25);
  assert.equal(await restarted.award('wordle', '2026-12-17', 'a'), 0);
  assert.deepEqual(restarted.leaderboard(), [['a', 25], ['b', 3]]);
});

test('concurrent awards for the same puzzle only pay once', async () => {
  const { feature } = await setup();
  const results = await Promise.all([1, 2, 3].map(() => feature.award('trivia', 'd', 'a')));
  assert.deepEqual(results.sort(), [0, 0, 3]);
  assert.equal(feature.balance('a'), 3);
});

test('only solved Wordle results earn points, keyed by the puzzle day', () => {
  const result = {
    createdTimestamp: Date.UTC(2026, 11, 17, 8),
    content: '👑 3/6: <@1> <@2>\n4/6: <@3>\nX/6: <@4>',
  };
  assert.deepEqual(solvedWordleResults(result, 'Europe/Prague'), [
    { userId: '1', puzzleId: '2026-12-16' },
    { userId: '2', puzzleId: '2026-12-16' },
    { userId: '3', puzzleId: '2026-12-16' },
  ]);
  assert.deepEqual(solvedWordleResults(null), []);
});

test('/furpoints balance and leaderboard reply', async () => {
  const { feature } = await setup();
  await feature.award('furdle', 'd', 'a');
  const replies = [];
  const run = subcommand => feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'furpoints',
    user: { id: 'a' },
    options: { getSubcommand: () => subcommand, getUser: () => null },
    reply: async payload => replies.push(payload),
  });
  run('balance');
  run('leaderboard');
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(replies[0].content, /You have \*\*10\*\* Fur Points/);
  assert.match(replies[1].embeds[0].data.description, /<@a> — \*\*10\*\*/);
});

test('held stakes cannot be bet twice and settling pays, loses or returns them', async () => {
  const { feature, make } = await setup();
  await feature.award('furdle', 'd', 'a');
  assert.equal(feature.hold('a', 11), false, 'more than the balance');
  assert.equal(feature.hold('a', 0), false);
  assert.equal(feature.hold('a', 6), true);
  assert.equal(feature.balance('a'), 10);
  assert.equal(feature.available('a'), 4);
  assert.equal(feature.hold('a', 5), false, 'already on the table');
  assert.equal((await make()).available('a'), 10, 'a restart returns the stake');

  assert.equal(feature.settle('a', 6, 12), 16);
  assert.equal(feature.available('a'), 16);
  assert.equal(feature.hold('a', 16), true);
  assert.equal(feature.settle('a', 16, 16), 16, 'push');
  assert.equal(feature.hold('a', 16), true);
  assert.equal(feature.settle('a', 16, 0), 0);
  await feature.flush();
  assert.equal((await make()).balance('a'), 0);
});

test('/furpoints add works for the owner and manager roles or users, and nobody else', async () => {
  const { feature, make } = await setup();
  const run = async ({ userId = 'mod', roles = [], bot = false, reason = null } = {}) => {
    let reply;
    feature.handleInteraction({
      isChatInputCommand: () => true,
      inCachedGuild: () => true,
      commandName: 'furpoints',
      user: { id: userId },
      guild: { ownerId: 'owner' },
      member: { roles: { cache: new Map(roles.map(id => [id, {}])) } },
      options: {
        getSubcommand: () => 'add',
        getUser: () => ({ id: 'a', bot }),
        getInteger: () => 50,
        getString: () => reason,
      },
      reply: async payload => { reply = payload; },
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    await feature.flush();
    return reply;
  };

  assert.equal((await run({ roles: ['other'] })).flags, 64);
  assert.equal(feature.balance('a'), 0);
  assert.ok(FUR_POINTS_MANAGER_IDS.includes('1580599617727500449'));
  for (const id of FUR_POINTS_MANAGER_IDS) await run({ roles: [id] });
  await run({ userId: '1580599617727500449' });
  const reply = await run({ userId: 'owner', reason: 'won the event' });
  assert.match(reply.content, /<@owner> gave <@a> \*\*50\*\* Fur Points\. Balance: \*\*200\*\*\.\nReason: won the event/);
  assert.deepEqual(reply.allowedMentions, { users: ['a'] });
  assert.equal((await run({ userId: 'owner', bot: true })).flags, 64);
  assert.equal((await make()).balance('a'), 200, 'saved');
});

test('/furpoints chance is for admins, and a member chance beats the one for everyone', async () => {
  const { feature, make } = await setup();
  const run = async (subcommand, { userId = 'x', roles = [], admin = false, percent = null, member = null } = {}) => {
    let reply;
    feature.handleInteraction({
      isChatInputCommand: () => true,
      inCachedGuild: () => true,
      commandName: 'furpoints',
      user: { id: userId },
      guild: { ownerId: 'owner' },
      member: { roles: { cache: new Map(roles.map(id => [id, {}])) } },
      memberPermissions: new PermissionsBitField(admin ? PermissionFlagsBits.Administrator : 0n),
      options: { getSubcommand: () => subcommand, getUser: () => member && { id: member }, getInteger: () => percent },
      reply: async payload => { reply = payload; },
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    return reply;
  };

  assert.equal((await run('set', { percent: 90 })).flags, 64);
  assert.equal((await run('set', { percent: 90, roles: ['1579959429317533736'] })).flags, 64, 'moderators are not admins');
  assert.equal((await run('show')).content, 'Only admins can change win chances.');
  assert.equal(feature.winChance('a'), null);

  assert.match((await run('set', { percent: 0, member: 'a', roles: ['1580599617727500449'] })).content, /for <@a> to \*\*0%\*\*/);
  assert.match((await run('set', { percent: 60, admin: true })).content, /for everyone to \*\*60%\*\*.*keep it/);
  assert.equal(feature.winChance('a'), 0);
  assert.equal(feature.winChance('b'), 60);
  assert.equal((await run('show', { userId: 'owner' })).embeds[0].data.description, 'Everyone else: **60%**\n<@a>: **0%**');
  assert.equal((await make()).winChance('a'), 0, 'saved');

  assert.match((await run('reset', { member: 'a', userId: '1580599617727500449' })).content, /back to the \*\*60%\*\* set for everyone/);
  assert.equal(feature.winChance('a'), 60);
  assert.match((await run('reset', { admin: true })).content, /back to normal/);
  assert.equal(feature.winChance('a'), null);
});

test('the command definition is valid', () => {
  assert.deepEqual(furPointsCommand.toJSON().options.map(option => option.name), ['balance', 'leaderboard', 'add', 'chance']);
});
