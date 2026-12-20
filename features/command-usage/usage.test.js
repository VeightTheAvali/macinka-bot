import assert from 'node:assert/strict';
import test from 'node:test';
import {
  commandKey,
  emptyUsageState,
  pruneDays,
  recordUse,
  registeredCommandKeys,
  shiftDay,
  summarizeUsage,
} from './usage.js';

test('builds keys from commands, groups and subcommands', () => {
  assert.equal(commandKey({ commandName: 'cookie', options: { getSubcommandGroup: () => null, getSubcommand: () => null } }), 'cookie');
  assert.equal(commandKey({ commandName: 'furdle', options: { getSubcommandGroup: () => null, getSubcommand: () => 'guess' } }), 'furdle guess');
  assert.equal(commandKey({ commandName: 'furdle', options: { getSubcommandGroup: () => 'snapshot', getSubcommand: () => 'save' } }), 'furdle snapshot save');
});

test('counts uses and distinct people per period', () => {
  const state = emptyUsageState(new Date('2026-12-01T10:00:00Z'));
  recordUse(state, 'cookie', 'a', '2026-12-01');
  recordUse(state, 'cookie', 'a', '2026-12-19');
  recordUse(state, 'cookie', 'b', '2026-12-20');
  recordUse(state, 'furdle guess', 'a', '2026-12-20');
  recordUse(state, 'furdle guess', 'a', '2026-12-20');
  recordUse(state, 'furdle guess', 'a', '2026-12-20');

  const week = summarizeUsage(state, { days: 7, today: '2026-12-20', registered: ['cookie', 'furdle guess', 'hangman start'] });
  assert.deepEqual(week.rows.map(({ key, uses, users }) => ({ key, uses, users })), [
    { key: 'furdle guess', uses: 3, users: 1 },
    { key: 'cookie', uses: 2, users: 2 },
  ]);
  assert.deepEqual(week.unused, ['hangman start']);
  assert.equal(week.totalUses, 5);

  const allTime = summarizeUsage(state, { today: '2026-12-20' });
  assert.equal(allTime.rows.find(row => row.key === 'cookie').uses, 3);

  const today = summarizeUsage(state, { days: 1, today: '2026-12-20', registered: ['cookie'] });
  assert.equal(today.rows.find(row => row.key === 'cookie').uses, 1);
});

test('lists registered chat commands and their subcommands', () => {
  assert.deepEqual(registeredCommandKeys([
    { name: 'cookie', type: 1, options: [] },
    { name: 'furdle', type: 1, options: [
      { type: 1, name: 'start' },
      { type: 2, name: 'snapshot', options: [{ type: 1, name: 'save' }, { type: 1, name: 'list' }] },
    ] },
    { name: 'Report message', type: 3 },
    { name: 'currency', options: [{ type: 3, name: 'from' }] },
  ]), ['cookie', 'furdle start', 'furdle snapshot save', 'furdle snapshot list', 'currency']);
});

test('drops daily buckets older than the kept window but keeps totals', () => {
  const state = emptyUsageState();
  recordUse(state, 'cookie', 'a', '2026-01-01');
  recordUse(state, 'cookie', 'a', '2026-12-20');
  pruneDays(state, '2026-12-20', 30);
  assert.deepEqual(Object.keys(state.commands.cookie.days), ['2026-12-20']);
  assert.equal(state.commands.cookie.total, 2);
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
});
