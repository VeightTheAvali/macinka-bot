import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createStatsFeature } from './index.js';
import { emptyStats, hourChart, lastDaysLines, recordMessage, sparkline, topEntries, weekdayIndex } from './stats.js';

test('records messages by user, hour, weekday, channel and day', () => {
  const stats = emptyStats(new Date('2026-12-14T10:00:00Z'));
  // 10:30 UTC is 11:30 in Prague; 2026-12-14 is a Monday.
  recordMessage(stats, { userId: '1', channelId: 'c', at: new Date('2026-12-14T10:30:00Z') });
  recordMessage(stats, { userId: '1', channelId: 'c', at: new Date('2026-12-14T10:40:00Z') });
  recordMessage(stats, { userId: '2', channelId: 'd', at: new Date('2026-12-15T20:00:00Z') });
  assert.equal(stats.total, 3);
  assert.equal(stats.users['1'].count, 2);
  assert.equal(stats.users['1'].hours[11], 2);
  assert.equal(stats.hours[21], 1);
  assert.deepEqual(stats.weekdays, [2, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(stats.channels, { c: 2, d: 1 });
  assert.deepEqual(stats.days, { '2026-12-14': 2, '2026-12-15': 1 });
  assert.equal(weekdayIndex('2026-12-20'), 6);
});

test('keeps only the last 30 days', () => {
  const stats = emptyStats();
  for (let day = 0; day < 35; day += 1) {
    recordMessage(stats, { userId: '1', channelId: 'c', at: new Date(Date.UTC(2026, 10, 1 + day, 12)) });
  }
  assert.equal(Object.keys(stats.days).length, 30);
  assert.equal(stats.total, 35);
});

test('formats charts', () => {
  assert.equal(sparkline([0, 4, 8]), '▁▄█');
  assert.equal(sparkline([0, 0]), '▁▁');
  assert.match(hourChart(Array(24).fill(1)), /█{24}/);
  assert.deepEqual(topEntries({ a: 1, b: 3, c: 0 }, 5), [['b', 3], ['a', 1]]);
  assert.match(lastDaysLines({ '2026-12-14': 5 }, '2026-12-14'), /14\.12\. █{10}` 5$/);
});

test('counts guild messages from people and saves them', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'stats-'));
  const statePath = path.join(dir, 'stats.json');
  try {
    const feature = await createStatsFeature({}, { statePath });
    feature.handleMessageCreate({ guild: {}, author: { id: '1', bot: false }, channelId: 'c', createdAt: new Date() });
    feature.handleMessageCreate({ guild: {}, author: { id: '2', bot: true }, channelId: 'c' });
    feature.handleMessageCreate({ guild: null, author: { id: '3' }, channelId: 'dm' });
    await feature.flush();
    const saved = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(saved.total, 1);
    assert.deepEqual(Object.keys(saved.users), ['1']);

    let reply;
    feature.handleInteraction({
      isChatInputCommand: () => true,
      commandName: 'stats',
      user: { id: '1', username: 'one' },
      options: { getSubcommand: () => 'server', getUser: () => null },
      reply: async payload => { reply = payload; },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reply.embeds[0].data.title, '📊 Server activity');
    assert.match(reply.embeds[0].data.fields[0].value, /<@1> — 1 \(100%\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
