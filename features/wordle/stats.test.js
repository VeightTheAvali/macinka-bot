import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateWordleStats, isRecentlyActive, parseWordleResultText } from './stats.js';

test('parses score groups and ignores lines without user mentions', () => {
  const results = parseWordleResultText([
    'Your group is on a 79 day streak! Here are yesterday results:',
    '👑 3/6: <@111> <@!222>',
    '4/6: <@333>',
    'X/6: <@111>',
    'No result here',
  ].join('\n'));

  assert.deepEqual(results, [
    { userId: '111', guesses: 3 },
    { userId: '222', guesses: 3 },
    { userId: '333', guesses: 4 },
    { userId: '111', guesses: null },
  ]);
});

test('calculates per-user totals, distribution, and consecutive-day streaks', () => {
  const messages = [
    {
      createdTimestamp: Date.parse('2025-01-03T09:37:00Z'),
      content: '👑 3/6: <@111> <@222>',
      usernames: { 111: 'Kot', 222: 'Batsy' },
    },
    {
      createdTimestamp: Date.parse('2025-01-04T09:37:00Z'),
      content: '4/6: <@111>',
      usernames: { 111: 'Kot' },
    },
    {
      createdTimestamp: Date.parse('2025-01-05T09:37:00Z'),
      content: 'X/6: <@111>',
    },
  ];

  const stats = calculateWordleStats(messages, 'UTC');
  assert.equal(stats.resultMessageCount, 3);
  assert.deepEqual(stats.players.find(player => player.userId === '111'), {
    userId: '111',
    displayName: 'Kot',
    games: 3,
    wins: 2,
    losses: 1,
    winRate: 2 / 3,
    averageGuesses: 3.5,
    distribution: [0, 0, 1, 1, 0, 0],
    currentStreak: 0,
    bestStreak: 2,
    lastPlayed: '2025-01-04',
  });
  assert.equal(stats.players.find(player => player.userId === '222').displayName, 'Batsy');
  assert.equal(stats.players.find(player => player.userId === '222').currentStreak, 1);
});

test('uses the server timezone when assigning daily results', () => {
  const messages = [
    {
      createdTimestamp: Date.parse('2025-01-02T23:30:00Z'),
      content: '4/6: <@111>',
    },
    {
      createdTimestamp: Date.parse('2025-01-03T22:30:00Z'),
      content: '3/6: <@111>',
    },
  ];

  const utc = calculateWordleStats(messages, 'UTC').players[0];
  const prague = calculateWordleStats(messages, 'Europe/Prague').players[0];
  assert.equal(utc.games, 2);
  assert.equal(utc.bestStreak, 2);
  assert.equal(prague.games, 1);
});

test('treats a player as inactive when the last game is more than a week old', () => {
  const player = { lastPlayed: '2025-01-01' };
  assert.equal(isRecentlyActive(player, 'UTC', Date.parse('2025-01-08T23:00:00Z')), true);
  assert.equal(isRecentlyActive(player, 'UTC', Date.parse('2025-01-09T01:00:00Z')), false);
});
