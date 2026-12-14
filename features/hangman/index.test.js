import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, guess, maskedWord, normalizeWord } from './game.js';
import { createHangmanFeature, loadWords } from './index.js';

test('letters ignore accents and reveal every match', () => {
  const game = createGame('kočička', 'cs');
  assert.equal(normalizeWord('Kočička'), 'kocicka');
  assert.equal(guess(game, 'c', 'u').result, 'hit');
  assert.equal(maskedWord(game), '_ _ Č _ Č _ _');
  assert.equal(guess(game, 'C', 'u').result, 'repeat');
  assert.equal(guess(game, 'z', 'u').result, 'miss');
  assert.equal(guess(game, '1', 'u').result, 'invalid');
  assert.equal(guess(game, 'kocicka', 'w').result, 'won');
  assert.equal(game.solvedBy, 'w');
  assert.equal(maskedWord(game), 'K O Č I Č K A');
});

test('six wrong guesses lose the game', () => {
  const game = createGame('pes', 'cs');
  const results = ['a', 'b', 'c', 'd', 'f', 'g'].map(letter => guess(game, letter, 'u').result);
  assert.deepEqual(results, ['miss', 'miss', 'miss', 'miss', 'miss', 'lost']);
  assert.equal(game.over, true);
  assert.equal(game.solvedBy, null);
});

test('word lists load', () => {
  assert.ok(loadWords('cs').length > 100);
  assert.ok(loadWords('en').length > 100);
});

test('plays a game through slash commands', async () => {
  const feature = createHangmanFeature({}, { random: () => 0, words: () => ['les'] });
  const replies = [];
  const run = (subcommand, value, userId = '1') => feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'hangman',
    channelId: 'c',
    user: { id: userId },
    options: { getSubcommand: () => subcommand, getString: () => value },
    reply: async payload => replies.push(payload),
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  run('start', 'cs'); await settle();
  run('guess', 'l'); await settle();
  run('guess', 'e'); await settle();
  run('guess', 's', '2'); await settle();
  assert.match(replies[0].embeds[0].data.description, /`_ _ _`/);
  assert.match(replies.at(-1).embeds[0].data.description, /<@2> got it! The word was \*\*LES\*\*/);
  assert.equal(feature.games.size, 0);
});
