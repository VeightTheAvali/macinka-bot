import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createWrappedFeature } from './index.js';
import { isWrappedWindow } from './snapshot.js';

function createFixtureDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'wrapped-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const paths = {
    serverStats: join(dir, 'server-stats.json'),
    goon: join(dir, 'goon.json'),
    furPoints: join(dir, 'fur-points.json'),
    furdle: join(dir, 'furdle.json'),
    trivia: join(dir, 'trivia.json'),
    counting: join(dir, 'counting.json'),
    quoteBoard: join(dir, 'quote-board.json'),
    casino: join(dir, 'casino.json'),
    commandUsage: join(dir, 'command-usage.json'),
    wordleCache: join(dir, 'wordle.json'),
    memesIndex: join(dir, 'library.json'),
  };

  const hours = Array(24).fill(0);
  hours[22] = 120;
  writeFileSync(paths.serverStats, JSON.stringify({
    total: 200,
    hours,
    weekdays: [10, 20, 30, 40, 50, 30, 20],
    channels: { 'ch-1': 200 },
    users: { '111': { count: 120, hours }, '222': { count: 80, hours } },
    days: {},
  }));
  writeFileSync(paths.goon, JSON.stringify({
    season: 2027,
    counts: {},
    history: { '111': ['2026-06-01T12:00:00.000Z', '2026-06-02T12:00:00.000Z'] },
    seasons: {
      2026: {
        counts: { '111': 42 },
        ranks: { '111': { elo: 1845, tier: 'Platinum', division: 'II', lp: 45, label: 'Platinum II', activeDays: 38, bestStreak: 14, consistency: 74 } },
      },
    },
  }));
  writeFileSync(paths.furPoints, JSON.stringify({
    balances: { '111': 1500, '222': 300 },
    titles: { '111': 'Thunder Wolf' },
  }));
  writeFileSync(paths.furdle, JSON.stringify({
    stats: { '111': { played: 10, won: 9, maxStreak: 5, totalGuesses: 27 } },
  }));
  writeFileSync(paths.wordleCache, JSON.stringify({
    stats: { players: [{ userId: '111', games: 15, wins: 14, winRate: 14 / 15, averageGuesses: 3.4, bestStreak: 7 }] },
  }));
  writeFileSync(paths.trivia, JSON.stringify({
    scores: { '111': { answered: 12, correct: 10, points: 24, bestStreak: 4 } },
  }));
  writeFileSync(paths.counting, JSON.stringify({
    highScore: 88,
    counted: { '111': 35 },
    ruined: { '111': 1 },
  }));
  writeFileSync(paths.quoteBoard, JSON.stringify({ q1: {}, q2: {}, q3: {} }));
  writeFileSync(paths.casino, JSON.stringify({
    weeks: { '2026-12-28': { '111': { win: { points: 500, game: 'pawlympus' }, loss: { points: 100, game: 'slots' }, worstStreak: 4 } } },
  }));
  writeFileSync(paths.commandUsage, JSON.stringify({
    commands: { 'furdle guess': { total: 40, users: ['111'] }, 'goon use': { total: 30, users: ['111', '222'] } },
  }));
  writeFileSync(paths.memesIndex, JSON.stringify({
    memes: [{ id: 'm1', name: 'epic_wolf', addedBy: '111', addedAt: Date.parse('2026-08-10T12:00:00Z'), votes: { '222': 1, '333': 1 } }],
  }));

  return { dir, statePath: join(dir, 'wrapped.json'), paths };
}

function commandInteraction({ userId = '111', view = 'personal', preview = false, isDev = false } = {}) {
  const replies = [];
  return {
    replies,
    isChatInputCommand: () => true,
    isButton: () => false,
    commandName: 'wrapped',
    user: { id: userId, username: `user${userId}` },
    inCachedGuild: () => true,
    member: { roles: { cache: isDev ? [{ name: 'Developer' }] : [] } },
    options: {
      getString: name => (name === 'view' ? view : null),
      getBoolean: name => (name === 'preview' ? preview : null),
    },
    deferReply: async () => {},
    reply: async payload => { replies.push(payload); },
    editReply: async payload => { replies.push(payload); },
  };
}

function buttonInteraction(customId, userId = '111') {
  const updates = [];
  const followUps = [];
  const replies = [];
  return {
    updates,
    followUps,
    replies,
    isChatInputCommand: () => false,
    isButton: () => true,
    customId,
    user: { id: userId },
    update: async payload => { updates.push(payload); },
    followUp: async payload => { followUps.push(payload); },
    reply: async payload => { replies.push(payload); },
  };
}

test('isWrappedWindow allows only January 1 through January 15', () => {
  assert.equal(isWrappedWindow('2026-12-31'), false);
  assert.equal(isWrappedWindow('2027-01-01'), true);
  assert.equal(isWrappedWindow('2027-01-15'), true);
  assert.equal(isWrappedWindow('2027-01-16'), false);
  assert.equal(isWrappedWindow('2027-02-01'), false);
});

test('blocks regular users outside Jan 1–15 and allows Developer preview without locking', async t => {
  const { statePath, paths } = createFixtureDir(t);
  const feature = await createWrappedFeature({}, {
    statePath,
    sourcePaths: paths,
    now: () => new Date('2026-12-31T16:00:00.000Z'),
  });

  const blocked = commandInteraction({ isDev: false });
  await feature.handleInteraction(blocked);
  assert.equal(blocked.replies[0].flags, 64);
  assert.match(blocked.replies[0].content, /Jan 1–15/);

  const preview = commandInteraction({ preview: true, isDev: true });
  await feature.handleInteraction(preview);
  assert.match(preview.replies[0].content, /Developer preview/);
  assert.match(preview.replies[0].embeds[0].data.title, /2026 Wrapped/);
  // Preview must NOT lock or persist a snapshot.
  assert.equal(feature.getSnapshot(2026), null);
});

test('locks stats on Jan 1 so subsequent changes do not affect Wrapped, and navigates/shares slides', async t => {
  const { statePath, paths } = createFixtureDir(t);
  let clock = new Date('2027-01-01T00:05:00.000Z');
  const feature = await createWrappedFeature({}, {
    statePath,
    sourcePaths: paths,
    now: () => clock,
  });

  const locked = await feature.checkSchedule();
  assert.equal(locked, true);
  assert.ok(feature.getSnapshot(2026));
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).snapshots['2026'].chat.total, 200);

  // Mutate underlying live stats on Jan 2 -> locked 2026 Wrapped MUST remain unchanged!
  clock = new Date('2027-01-02T12:00:00.000Z');
  writeFileSync(paths.serverStats, JSON.stringify({
    total: 9999,
    hours: Array(24).fill(0),
    weekdays: Array(7).fill(0),
    channels: {},
    users: { '111': { count: 9999, hours: Array(24).fill(0) } },
    days: {},
  }));
  assert.equal(await feature.checkSchedule(), false);

  const ix = commandInteraction({ userId: '111', view: 'personal' });
  await feature.handleInteraction(ix);
  const first = ix.replies[0];
  assert.match(first.embeds[0].data.title, /2026 Wrapped/);
  assert.match(first.embeds[0].data.description, /120/);
  assert.doesNotMatch(first.embeds[0].data.description, /9,999/);

  const navButtons = first.components[0].components.map(c => c.data);
  assert.equal(navButtons[0].disabled, true); // Back disabled on slide 1
  const nextId = navButtons[1].custom_id;
  const shareId = navButtons[2].custom_id;

  // Step forward to slide 2.
  const step = buttonInteraction(nextId, '111');
  await feature.handleInteraction(step);
  assert.match(step.updates[0].embeds[0].data.title, /Chatting Vibe/);

  // Share summary posts publicly and disables share button.
  const share = buttonInteraction(shareId, '111');
  await feature.handleInteraction(share);
  assert.equal(share.updates[0].components[0].components[2].data.disabled, true);
  assert.equal(share.followUps.length, 1);
  assert.match(share.followUps[0].embeds[0].data.title, /2026 Wrapped Summary/);

  // Server Wrapped view works cleanly.
  const serverIx = commandInteraction({ userId: '111', view: 'server' });
  await feature.handleInteraction(serverIx);
  assert.match(serverIx.replies[0].embeds[0].data.title, /Server 2026 Wrapped/);
});
