import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestPlayer, createTestPoints, description, wait } from '../fur-points/testing.js';
import { createPotFeature, potCommand } from './index.js';

async function setup(ticket) {
  const { furPoints } = await createTestPoints({ a: 100, b: 100 });
  let tickets;
  const feature = createPotFeature({}, { furPoints, openMs: 40, randomInt: total => { tickets = total; return ticket; } });
  return { furPoints, tickets: () => tickets, ...createTestPlayer(feature) };
}

test('the pot goes to one member, with odds by points thrown in', async () => {
  for (const [ticket, winner] of [[29, 'a'], [30, 'b'], [99, 'b']]) {
    const { furPoints, tickets, command, press, submit, sent } = await setup(ticket);
    await command('pot', { bet: 10 });
    assert.equal((await press('pot:add', 'b')).custom_id, 'pot:add');
    assert.match(description(await submit('pot:add', '70', 'b')), /# 80/);
    assert.match(description(await command('pot', { bet: 20 })), /<@b>: \*\*70\*\* \(70%\)\n<@a>: \*\*30\*\* \(30%\)/);
    assert.equal(furPoints.available('a'), 70);
    await wait(80);
    assert.equal(tickets(), 100);
    assert.match(sent.at(-1).content, new RegExp(`<@${winner}> won the pot of \\*\\*100\\*\\*`));
    assert.deepEqual(sent.at(-1).allowedMentions, { users: [winner] });
    assert.equal(furPoints.available('a'), winner === 'a' ? 170 : 70);
    assert.equal(furPoints.available('b'), winner === 'b' ? 130 : 30);
    assert.match((await submit('pot:add', '5', 'b')).content, /is over/);
  }
});

test('a pot with one member gives the points back', async () => {
  const { furPoints, command, sent } = await setup(0);
  await command(potCommand.toJSON().name, { bet: 100 });
  assert.match((await command('pot', { bet: 1 })).content, /only have \*\*0\*\*/);
  await wait(80);
  assert.match(description(sent.at(-1)), /Nobody else joined/);
  assert.equal(furPoints.available('a'), 100);
});
