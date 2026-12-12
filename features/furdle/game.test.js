import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  applyGuess, createGame, loadNames, scoreGuess, shareText, validateGuess,
} from './game.js';

test('scores exact, present and absent letters', () => {
  assert.deepEqual(scoreGuess('MANGO', 'MANGO'), Array(5).fill('correct'));
  assert.deepEqual(scoreGuess('OMANG', 'MANGO'), Array(5).fill('present'));
  assert.deepEqual(scoreGuess('BLAZE', 'MANGO'), ['absent', 'absent', 'present', 'absent', 'absent']);
});

test('handles repeated letters like Wordle', () => {
  // Only one Z in ZIGGY's first slot is right; the second guessed Z is absent.
  assert.deepEqual(scoreGuess('ZZZZZ', 'ZIGGY'), ['correct', 'absent', 'absent', 'absent', 'absent']);
  // Two Gs in the answer: both guessed Gs count.
  assert.deepEqual(scoreGuess('GGXXX', 'ZIGGY'), ['present', 'present', 'absent', 'absent', 'absent']);
});

test('validates guess length and characters', () => {
  assert.equal(validateGuess('rexy', 'REXY'), null);
  assert.match(validateGuess('rex', 'REXY'), /4 characters/);
  assert.match(validateGuess('re-x', 'REXY'), /letters and digits/);
});

test('game ends on win or after six guesses', () => {
  const won = createGame('Nova');
  applyGuess(won, 'nova');
  assert.equal(won.status, 'won');
  assert.equal(shareText(won), 'Furdle 1/6\n🟩🟩🟩🟩');

  const lost = createGame('Nova');
  for (let i = 0; i < 6; i += 1) applyGuess(lost, 'ABCD');
  assert.equal(lost.status, 'lost');
});

test('the bundled names file is valid', () => {
  const names = loadNames(fileURLToPath(new URL('./names.json', import.meta.url)));
  assert.ok(names.length > 0);
});
