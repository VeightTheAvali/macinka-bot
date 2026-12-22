import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { flushJsonState } from '../../lib/json-state.js';
import { createTestPlayer, createTestPoints, description } from '../fur-points/testing.js';
import { createRobFeature } from './index.js';

async function setup(rolls, balances = { a: 100, b: 200, c: 100 }) {
  const { furPoints, dir } = await createTestPoints(balances);
  const clock = { now: Date.UTC(2026, 11, 22) };
  const options = { furPoints, statePath: join(dir, 'rob.json'), randomInt: () => rolls.shift(), now: () => clock.now };
  const make = async () => createTestPlayer(await createRobFeature({}, options));
  const player = await make();
  const rob = (target, userId = 'a', from = player) => from.command('rob', { member: { id: target } }, userId);
  return { furPoints, clock, make, rob };
}

test('a robbery takes 5 to 20% and getting caught pays that much instead', async () => {
  const { furPoints, rob } = await setup([30, 39, 0, 40]);
  const stolen = await rob('b');
  assert.match(description(stolen), /<@a> stole \*\*40\*\* .* from <@b>/);
  assert.deepEqual(stolen.allowedMentions, { users: ['b'] });
  assert.deepEqual([furPoints.balance('a'), furPoints.balance('b')], [140, 160]);
  assert.match(description(await rob('a', 'c')), /got caught and paid them \*\*7\*\*/);
  assert.deepEqual([furPoints.balance('a'), furPoints.balance('c')], [147, 93]);
});

test('robbers and their targets get a break, also after a restart', async () => {
  const { clock, make, rob } = await setup([0, 0, 0, 0, 0, 0]);
  await rob('b');
  assert.match((await rob('c')).content, /lying low/);
  assert.match((await rob('b', 'c')).content, /just robbed/);
  await flushJsonState();
  assert.match((await rob('c', 'a', await make())).content, /lying low/);
  clock.now += 61 * 60_000;
  assert.match(description(await rob('b', 'c')), /stole/);
  clock.now += 61 * 60_000;
  assert.match(description(await rob('b')), /stole/);
});

test('robbing needs a target worth it and points for the fine', async () => {
  const { furPoints, rob } = await setup([], { a: 100, b: 19, c: 10_000 });
  assert.match((await rob('a')).content, /yourself/);
  assert.match((await rob('b')).content, /Not worth it/);
  assert.match((await rob('c')).content, /at least \*\*500\*\*/);
  assert.equal(furPoints.balance('a'), 100);
});
