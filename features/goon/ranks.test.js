import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSeasonStats, rankFromElo } from './ranks.js';

test('maps ELO to all League of Legends tiers and divisions', () => {
  assert.equal(rankFromElo(0).label, 'Unranked');
  assert.equal(rankFromElo(50).label, 'Iron IV');
  assert.equal(rankFromElo(50).lp, 50);
  assert.equal(rankFromElo(399).label, 'Iron I');
  assert.equal(rankFromElo(400).label, 'Bronze IV');
  assert.equal(rankFromElo(950).label, 'Silver III');
  assert.equal(rankFromElo(1420).label, 'Gold II');
  assert.equal(rankFromElo(1600).label, 'Platinum IV');
  assert.equal(rankFromElo(2150).label, 'Emerald III');
  assert.equal(rankFromElo(2799).label, 'Diamond I');
  assert.equal(rankFromElo(2850).label, 'Master');
  assert.equal(rankFromElo(2850).lp, 50);
  assert.equal(rankFromElo(3200).label, 'Grandmaster');
  assert.equal(rankFromElo(3500).label, 'Challenger');
  assert.equal(rankFromElo(3500).lp, 700);
});

test('rewards daily consistency rather than spamming in a single day', () => {
  // 20 uses all on one day.
  const spam = computeSeasonStats({
    year: 2026,
    count: 20,
    timestamps: Array.from({ length: 20 }, (_, i) => `2026-06-01T10:${String(i).padStart(2, '0')}:00.000Z`),
    referenceDate: '2026-06-01',
  });
  assert.equal(spam.activeDays, 1);
  assert.equal(spam.rank.tier, 'Iron');

  // 20 uses spread across 20 consecutive days.
  const consistent = computeSeasonStats({
    year: 2026,
    count: 20,
    timestamps: Array.from({ length: 20 }, (_, i) => `2026-06-${String(i + 1).padStart(2, '0')}T12:00:00.000Z`),
    referenceDate: '2026-06-20',
  });
  assert.equal(consistent.activeDays, 20);
  assert.equal(consistent.currentStreak, 20);
  assert.equal(consistent.bestStreak, 20);
  assert.equal(consistent.consistency, 100);
  assert.ok(consistent.elo > spam.elo * 10);
});

test('reaches Challenger with year-round consistency', () => {
  const timestamps = [];
  const start = Date.UTC(2026, 0, 1, 12, 0, 0);
  for (let day = 0; day < 240; day += 1) {
    timestamps.push(new Date(start + day * 86_400_000).toISOString());
  }
  const stats = computeSeasonStats({
    year: 2026,
    count: 240,
    timestamps,
    referenceDate: '2026-08-29',
  });
  assert.equal(stats.rank.tier, 'Challenger');
  assert.ok(stats.elo >= 3400);
});
