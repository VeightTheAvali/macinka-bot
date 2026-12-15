import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyCount, emptyCountingState, fillRoast, parseCount } from './game.js';
import { createCountingFeature } from './index.js';

test('parses numbers at the start of a message', () => {
  assert.equal(parseCount('42'), 42);
  assert.equal(parseCount(' 7 nice'), 7);
  assert.equal(parseCount('hello 5'), null);
  assert.equal(parseCount('4.5'), null);
  assert.equal(parseCount(''), null);
});

test('counts up, rejects wrong numbers and double turns', () => {
  const state = emptyCountingState();
  assert.equal(applyCount(state, 'a', 1).ok, true);
  assert.equal(applyCount(state, 'b', 2).ok, true);
  assert.deepEqual(applyCount(state, 'b', 3), { ok: false, reason: 'double', streak: 2 });
  assert.equal(state.current, 0);
  assert.equal(state.highScore, 2);
  assert.deepEqual(state.ruined, { b: 1 });
  assert.deepEqual(applyCount(state, 'a', 5), { ok: false, reason: 'wrong', streak: 0 });
  assert.deepEqual(state.ruined, { b: 1 }, 'missing the first number is not a ruined streak');
  assert.equal(fillRoast('{user} {next} {streak}', { userId: '1', next: 3, streak: 2 }), '<@1> 3 2');
});

test('reacts to counts and roasts whoever breaks the streak', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'counting-'));
  try {
    const feature = await createCountingFeature({}, { statePath: path.join(dir, 's.json'), channelId: '', random: () => 0 });
    const channel = { id: 'c', name: 'counting' };
    const log = [];
    const message = (userId, content) => ({
      guild: {},
      channel,
      content,
      author: { id: userId, bot: false },
      react: async emoji => log.push(emoji),
      reply: async payload => log.push(payload.content),
    });
    await feature.handleMessageCreate(message('a', '1'));
    await feature.handleMessageCreate(message('b', '2'));
    await feature.handleMessageCreate(message('a', 'just chatting'));
    await feature.handleMessageCreate(message('a', '4'));
    assert.deepEqual(log.slice(0, 3), ['✅', '✅', '❌']);
    assert.match(log[3], /^<@a> couldn't count to 3\. The streak of 2 is dead/);
    assert.equal(feature.handleMessageCreate({ ...message('a', '1'), channel: { id: 'x', name: 'general' } }), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
