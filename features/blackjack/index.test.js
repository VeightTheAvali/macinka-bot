import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFurPointsFeature } from '../fur-points/index.js';
import { isBlackjack, outcome, shuffledDeck, total } from './cards.js';
import { createBlackjackFeature } from './index.js';

const cards = text => text.split(' ').map(rank => ({ rank, suit: '♠' }));

test('counts aces as 11 or 1', () => {
  assert.equal(total(cards('A K')), 21);
  assert.equal(total(cards('A A 9')), 21);
  assert.equal(total(cards('A 9 5')), 15);
  assert.equal(total(cards('10 J Q')), 30);
  assert.equal(isBlackjack(cards('A K')), true);
  assert.equal(isBlackjack(cards('7 7 7')), false);
});

test('a deck has 52 different cards', () => {
  const deck = shuffledDeck(randomInt);
  assert.equal(new Set(deck.map(card => card.rank + card.suit)).size, 52);
});

test('outcomes pay even money, 3:2 for blackjack and return a push', () => {
  assert.equal(outcome(cards('A K'), cards('10 9'), 5).payout, 12);
  assert.equal(outcome(cards('A K'), cards('A Q'), 5).payout, 5);
  assert.equal(outcome(cards('7 7 7'), cards('A Q'), 5).payout, 0);
  assert.equal(outcome(cards('10 9'), cards('10 6 8'), 5).payout, 10);
  assert.equal(outcome(cards('10 6 8'), cards('10 6 8'), 5).payout, 0);
  assert.equal(outcome(cards('10 9'), cards('10 9'), 5).payout, 5);
});

// `deal` lists cards in the order they are drawn: player, player, dealer, dealer, then the rest.
async function setup(deal, { timeoutMs = 60_000 } = {}) {
  const statePath = join(mkdtempSync(join(tmpdir(), 'blackjack-')), 'state.json');
  const furPoints = await createFurPointsFeature({}, { statePath, rewards: { furdle: 10 } });
  await furPoints.award('furdle', 'd', 'a');
  const feature = createBlackjackFeature({}, { furPoints, timeoutMs, makeDeck: () => cards(deal).reverse() });
  const sent = [];
  const record = async payload => { sent.push(payload); };
  let id;
  const start = async (bet, userId = 'a') => {
    await feature.handleInteraction({
      isChatInputCommand: () => true, commandName: 'blackjack', user: { id: userId },
      options: { getInteger: () => bet }, reply: record, editReply: record,
    });
    const button = sent.at(-1).components?.[0]?.components[0];
    if (button) id = button.data.custom_id.split(':')[1];
    return sent.at(-1);
  };
  const press = async (action, userId = 'a') => {
    await feature.handleInteraction({
      isButton: () => true, customId: `blackjack:${id}:${action}`, user: { id: userId },
      reply: record, update: record, editReply: record,
    });
    return sent.at(-1);
  };
  return { furPoints, start, press, sent };
}
const text = payload => payload.embeds[0].data.description;

test('hides the dealer card, then hit and stand play out the hand', async () => {
  const { furPoints, start, press } = await setup('5 6 10 6 9 K');
  const opening = await start(4);
  assert.equal(opening.embeds[0].data.fields[0].value, '`10♠` `??`');
  assert.equal(furPoints.available('a'), 6);
  assert.match((await start(1)).content, /Finish your current/);
  assert.match((await press('hit', 'b')).content, /isn't your hand/);
  const afterHit = await press('hit');
  assert.equal(afterHit.components[0].components[2].data.disabled, true, 'no double after a hit');
  const end = await press('stand');
  assert.match(text(end), /dealer busts! You won \*\*4\*\* Fur Points! Balance: \*\*14\*\*/);
  assert.deepEqual(end.components, []);
  assert.match((await press('hit')).content, /hand is over/);
  assert.equal(furPoints.available('a'), 14);
});

test('going over 21 loses without the dealer drawing', async () => {
  const { furPoints, start, press } = await setup('10 6 10 2 K 9');
  await start(10);
  const end = await press('hit');
  assert.match(text(end), /Bust! You lost \*\*10\*\*/);
  assert.match(end.embeds[0].data.fields[0].value, /\(12\)/);
  assert.equal(furPoints.balance('a'), 0);
});

test('doubling takes a second stake, one card, and needs enough points', async () => {
  const rich = await setup('5 6 10 7 10');
  await rich.start(5);
  assert.match(text(await rich.press('double')), /21 beats 17\. You won \*\*10\*\*/);
  assert.equal(rich.furPoints.balance('a'), 20);

  const poor = await setup('5 6 10 7 10');
  const opening = await poor.start(6);
  assert.equal(opening.components[0].components[2].data.disabled, true);
  assert.match((await poor.press('double')).content, /can't double/);
  assert.equal(poor.furPoints.available('a'), 4);
});

test('blackjack ends the hand at once', async () => {
  const { furPoints, start } = await setup('A K 10 9');
  const end = await start(10);
  assert.match(text(end), /Blackjack! You won \*\*15\*\*/);
  assert.equal(furPoints.balance('a'), 25);
});

test('an abandoned hand stands by itself', async () => {
  const { furPoints, start, sent } = await setup('10 9 10 8', { timeoutMs: 5 });
  await start(10);
  // The bot's timer is unref'd, so something else has to keep the process alive.
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.match(text(sent.at(-1)), /took too long.*19 beats 18/);
  assert.equal(furPoints.available('a'), 20);
});

test('a win chance of 100 or 0 holds whatever the member does below 20', async () => {
  const statePath = join(mkdtempSync(join(tmpdir(), 'blackjack-')), 'state.json');
  const furPoints = await createFurPointsFeature({}, { statePath, rewards: { furdle: 10 } });
  const feature = createBlackjackFeature({}, { furPoints });
  await furPoints.add('a', 1_000_000);
  for (const chance of [100, 0]) {
    await furPoints.setWinChance('a', chance);
    for (let i = 0; i < 400; i += 1) {
      const before = furPoints.balance('a');
      let shown;
      const record = async payload => { shown = payload; };
      await feature.handleInteraction({
        isChatInputCommand: () => true, commandName: 'blackjack', user: { id: 'a' },
        options: { getInteger: () => 10 }, reply: record, editReply: record,
      });
      while (shown.components.length) {
        const upcard = shown.embeds[0].data.fields[0].value.split(' ')[0];
        const id = shown.components[0].components[0].data.custom_id.split(':')[1];
        const mine = Number(shown.embeds[0].data.fields[1].value.match(/\((\d+)\)/)[1]);
        const action = mine >= 20 ? 'stand' : ['hit', 'stand', shown.components[0].components[2].data.disabled ? 'hit' : 'double'][randomInt(3)];
        await feature.handleInteraction({
          isButton: () => true, customId: `blackjack:${id}:${action}`, user: { id: 'a' },
          reply: record, update: record, editReply: record,
        });
        assert.ok(shown.embeds[0].data.fields[0].value.startsWith(upcard), 'the face-up card stays');
      }
      const cardsShown = shown.embeds[0].data.fields.flatMap(field => field.value.match(/`[^`]+`/g));
      assert.equal(new Set(cardsShown).size, cardsShown.length, 'no card twice');
      assert.equal(furPoints.balance('a') > before, chance === 100, shown.embeds[0].data.description);
    }
  }
  await furPoints.flush();
});
