import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import test from 'node:test';
import { buttons, createTestPlayer, createTestPoints, description, wait } from '../fur-points/testing.js';
import { createRaceFeature, raceCommand } from './index.js';
import { RACERS, TRACK_LENGTH, drawTrack, pickWinner, raceFrames } from './track.js';

test('chances add up and no racer pays back more than it takes', () => {
  const wins = {};
  for (let roll = 0; roll < 100; roll += 1) {
    const winner = pickWinner(() => roll);
    wins[winner] = (wins[winner] ?? 0) + 1;
  }
  for (const [key, { chance, payout }] of Object.entries(RACERS)) {
    assert.equal(wins[key], chance);
    assert.ok(chance * payout >= 9_500 && chance * payout <= 9_700, key);
  }
});

test('racers only move forward and only the winner finishes, at the very end', () => {
  for (let i = 0; i < 300; i += 1) {
    const winner = pickWinner(randomInt);
    const frames = raceFrames(winner, 8, randomInt);
    assert.equal(frames.length, 8);
    for (const key of Object.keys(RACERS)) {
      frames.forEach((frame, index) => {
        assert.ok(index === 0 || frame[key] >= frames[index - 1][key]);
        assert.equal(frame[key] === TRACK_LENGTH, key === winner && index === 7);
      });
    }
    assert.ok(!drawTrack(frames[7]).includes('``'));
  }
});

test('members bet by command or button, then the race pays the winners', async () => {
  const { furPoints } = await createTestPoints({ a: 100, b: 100 });
  // Always the fox: a roll of 0.
  const feature = createRaceFeature({}, { furPoints, randomInt: () => 0, bettingMs: 60, frameMs: 1 });
  const { command, press, submit, sent } = createTestPlayer(feature);
  const opening = await command('race', { bet: 100, racer: 'fox' });
  assert.equal(buttons(opening).length, 5);
  assert.match((await command('race', { bet: 1, racer: 'wolf' })).content, /already bet/);
  assert.equal((await press('race:dragon', 'b')).custom_id, 'race:dragon');
  assert.match((await submit('race:dragon', '1.5', 'b')).content, /whole number/);
  assert.match((await submit('race:dragon', '101', 'b')).content, /only have/);
  assert.match(description(await submit('race:dragon', '40', 'b')), /🦊 <@a>: \*\*100\*\*\n🐲 <@b>: \*\*40\*\*/);
  await wait(200);
  const end = sent.findLast(payload => payload.embeds && /wins!/.test(description(payload)));
  assert.match(description(end), /Fox wins!.*<@a> won \*\*220\*\*.*<@b> lost \*\*40\*\*/s);
  assert.equal(furPoints.available('a'), 320);
  assert.equal(furPoints.available('b'), 60);
  assert.match((await submit('race:fox', '5', 'b')).content, /Betting is over/);
  assert.equal(raceCommand.toJSON().options.length, 2);
});
