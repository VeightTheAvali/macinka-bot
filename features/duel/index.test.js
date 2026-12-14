import assert from 'node:assert/strict';
import test from 'node:test';
import { createDuelFeature } from './index.js';
import { rpsWinner } from './rules.js';

function fakeGoon(counts) {
  return {
    getCount: id => counts[id] || 0,
    transferCount: async (from, to, amount) => {
      const moved = Math.min(amount, counts[from] || 0);
      counts[from] -= moved;
      counts[to] = (counts[to] || 0) + moved;
      return moved;
    },
  };
}

function command(userId, { opponent = 'b', game = 'rps', bet = 0 } = {}) {
  const log = { replies: [], edits: [] };
  return {
    log,
    interaction: {
      isChatInputCommand: () => true,
      isButton: () => false,
      commandName: 'duel',
      user: { id: userId },
      options: {
        getUser: () => ({ id: opponent, bot: false }),
        getString: () => game,
        getInteger: () => bet,
      },
      reply: async payload => log.replies.push(payload),
      editReply: async payload => log.edits.push(payload),
    },
  };
}

function click(feature, userId, action, id = '1') {
  const log = { replies: [], updates: [] };
  const done = feature.handleInteraction({
    isButton: () => true,
    customId: `duel:${id}:${action}`,
    user: { id: userId },
    guild: {},
    reply: async payload => log.replies.push(payload),
    update: async payload => log.updates.push(payload),
  });
  return done.then(() => log);
}

test('rock paper scissors rules', () => {
  assert.equal(rpsWinner('rock', 'scissors'), 'a');
  assert.equal(rpsWinner('rock', 'paper'), 'b');
  assert.equal(rpsWinner('paper', 'paper'), 'tie');
});

test('a rock paper scissors duel moves the bet to the winner', async () => {
  const counts = { a: 10, b: 5 };
  const feature = createDuelFeature({}, { goon: fakeGoon(counts) });
  const { interaction, log } = command('a', { bet: 3 });
  await feature.handleInteraction(interaction);
  assert.match(log.replies[0].embeds[0].data.description, /<@a> challenges <@b> to rock paper scissors for \*\*3\*\* goon points/);

  assert.match((await click(feature, 'a', 'accept')).replies[0].content, /Only <@b> can accept/);
  await click(feature, 'b', 'accept');
  assert.match((await click(feature, 'a', 'rock')).replies[0].content, /You picked ✊/);
  assert.match((await click(feature, 'c', 'paper')).replies[0].content, /not in this duel/);
  const final = await click(feature, 'b', 'scissors');
  assert.match(final.updates[0].embeds[0].data.description, /<@a> wins!\n<@a> takes \*\*3\*\* goon points from <@b>/);
  assert.deepEqual(counts, { a: 13, b: 2 });
  assert.equal(feature.duels.size, 0);
});

test('a coin flip duel pays out right away', async () => {
  const counts = { a: 1, b: 1 };
  const feature = createDuelFeature({}, { goon: fakeGoon(counts), random: () => 0.9 });
  await feature.handleInteraction(command('a', { game: 'coin', bet: 1 }).interaction);
  const result = await click(feature, 'b', 'accept');
  assert.match(result.updates[0].embeds[0].data.description, /Tails!.*\n🏆 <@b> wins!/s);
  assert.deepEqual(counts, { a: 0, b: 2 });
});

test('refuses bets nobody can cover and lets the opponent decline', async () => {
  const counts = { a: 1, b: 50 };
  const feature = createDuelFeature({}, { goon: fakeGoon(counts) });
  const poor = command('a', { bet: 5 });
  await feature.handleInteraction(poor.interaction);
  assert.match(poor.log.replies[0].content, /You only have \*\*1\*\*/);

  await feature.handleInteraction(command('a').interaction);
  const declined = await click(feature, 'b', 'decline', '1');
  assert.match(declined.updates[0].embeds[0].data.description, /chickened out/);
});

test('an unanswered challenge expires', async () => {
  const feature = createDuelFeature({}, { goon: fakeGoon({}), timeoutMs: 5 });
  const { interaction, log } = command('a');
  await feature.handleInteraction(interaction);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.match(log.edits[0].embeds[0].data.description, /didn't answer in time/);
  assert.equal(feature.duels.size, 0);
});
