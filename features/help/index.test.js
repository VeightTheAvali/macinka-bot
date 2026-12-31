import assert from 'node:assert/strict';
import test from 'node:test';
import { createHelpFeature, helpCommand } from './index.js';

test('registers and replies to the help command', async () => {
  let createdCommand;
  const guild = {
    commands: {
      create: async command => {
        createdCommand = command;
      },
    },
  };
  const client = {
    channels: {
      fetch: async () => ({
        isTextBased: () => true,
        send: async () => {},
        guild,
      }),
    },
  };
  const feature = createHelpFeature(client);
  await feature.initialize();

  assert.equal(createdCommand.name, 'help');

  let replyPayload;
  const interaction = {
    isChatInputCommand: () => true,
    commandName: helpCommand.name,
    reply: async payload => {
      replyPayload = payload;
    },
  };
  feature.handleInteraction(interaction);
  await Promise.resolve();

  assert.equal(replyPayload.flags, 64);
  assert.equal(replyPayload.embeds[0].data.title, 'Bot commands');
  assert.deepEqual(
    replyPayload.embeds[0].data.fields.map(field => field.name),
    ['/help', '/mystats, /stats server|user, /wrapped', 'Developers', '/goon use|stats|leaderboard|reset|decrease|increase|set', '/furdle start|guess|giveup|stats|leaderboard|add|remove|names|snapshot', '/convert file|gif', '/cookie, /currency', '/remind me|channel|list|cancel', '🔥 Quote board', '/counting', '/welcome preview', '/hangman start|guess|stop', '/trivia today|leaderboard', '/furpoints balance|leaderboard|add|chance', '🎰 /slots, /roulette, /blackjack, /crash, /mines, /higherlower, /race, /pawlympus, /zeuswildpaw', '🐾 /pot, /coinflip, /rob', '/meme random|show|add|top|remove', '/daily, /shop list|color|nickname|title|remove', '/casino', '/duel', '/event create|list|edit|kick|cancel', '/voice name|limit|transfer|claim', '/e621', 'Moderators'],
  );
  // Discord refuses an embed over these limits.
  const { title, fields } = replyPayload.embeds[0].data;
  assert.ok(fields.length <= 25);
  assert.ok(fields.every(field => field.name.length <= 256 && field.value.length <= 1024));
  assert.ok(title.length + fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0) <= 6000);
});

test('ignores unrelated interactions', () => {
  const feature = createHelpFeature({});
  let replied = false;
  feature.handleInteraction({
    isChatInputCommand: () => false,
    reply: async () => {
      replied = true;
    },
  });
  assert.equal(replied, false);
});
