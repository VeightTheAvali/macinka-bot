import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  applyGuess, createGame, formatWordStructure, letterStatuses, loadNames, mergeNames, namePartLengths,
  normalizeName, parseNameList, removeName, renderBoard, renderKeyboard, scoreGuess, shareText, solveBonus,
  validateGuess, validateName,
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
  assert.match(validateGuess('rex', 'REXY'), /4 letters/);
  assert.equal(validateGuess('Re-xy', 'REXY'), null);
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

test('loads names from JSON', () => {
  const directory = mkdtempSync(join(tmpdir(), 'furdle-names-'));
  const path = join(directory, 'names.json');
  try {
    writeFileSync(path, JSON.stringify(['Roxy', 'Zip']));
    assert.deepEqual(loadNames(path), ['Roxy', 'Zip']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('tracks used and unused letters with their best status', () => {
  const game = createGame('Mango');
  applyGuess(game, 'MONEY');
  applyGuess(game, 'OMEGA');
  const statuses = letterStatuses(game);
  assert.equal(statuses.M, 'correct');
  assert.equal(statuses.O, 'present');
  assert.equal(statuses.E, 'absent');
  const text = renderKeyboard(game).replace(/\u001b\[[0-9;]*m/g, '');
  assert.match(text, /\[M\]/);
  assert.match(text, /\[G\]/);
  assert.match(text, /\(O\)/);
  assert.match(text, /\(A\)/);
  // E and Y are not in MANGO, so they are shown as ".", not as letters.
  assert.doesNotMatch(text, /[EY]/);
  // Letters that were never guessed stay visible.
  assert.match(text, / Q  W /);
});

test('names with spaces and symbols are guessed by their letters only', () => {
  assert.equal(normalizeName('Nyx_Bikerfox'), 'NYXBIKERFOX');
  assert.equal(normalizeName('Darren Bridges'), 'DARRENBRIDGES');
  assert.equal(normalizeName('Blue/SIlver'), 'BLUESILVER');
  assert.equal(normalizeName('Dráček'), 'DRACEK');
  const game = createGame('Akira Gold');
  applyGuess(game, 'akira gold');
  assert.equal(game.status, 'won');
});

test('validates new names', () => {
  assert.equal(validateName('JD'), null);
  assert.equal(validateName('Mikey/Finn'), null);
  assert.match(validateName('X'), /2-16/);
  assert.match(validateName('A'.repeat(17)), /2-16/);
  assert.match(validateName('Bad<script>'), /only letters/);
});

test('merging skips duplicates ignoring case, spaces and symbols', () => {
  const result = mergeNames(['SkyTheDragon', 'Roxy'], ['sky the dragon', 'NEWBIE', 'newbie', 'roxy', 'X', '']);
  assert.deepEqual(result.added, ['NEWBIE']);
  assert.deepEqual(result.duplicates, ['sky the dragon', 'newbie', 'roxy']);
  assert.deepEqual(result.invalid.map(({ name }) => name), ['X']);
  assert.deepEqual(result.names, ['SkyTheDragon', 'Roxy', 'NEWBIE']);
});

test('parses names from lines or commas', () => {
  assert.deepEqual(parseNameList('\uFEFFRexy\r\nAkira Gold\n\n  Nova , Zip\n'), ['Rexy', 'Akira Gold', 'Nova', 'Zip']);
});

test('shows word structure on the board and share text for multi-part names', () => {
  assert.deepEqual(namePartLengths('Darren Bridges'), [6, 7]);
  assert.deepEqual(namePartLengths('Mikey/Finn'), [5, 4]);
  assert.deepEqual(namePartLengths('Nyx_Bikerfox'), [3, 8]);
  assert.equal(formatWordStructure('Roxy'), null);
  assert.equal(formatWordStructure('Akira Gold'), '5 + 4');

  const game = createGame('Akira Gold');
  const emptyBoard = renderBoard(game).split('\n')[0];
  assert.equal(emptyBoard, '⬜⬜⬜⬜⬜ ⬜⬜⬜⬜');

  applyGuess(game, 'akira gold');
  const firstRow = renderBoard(game).split('\n')[0];
  assert.equal(firstRow, '🟩🟩🟩🟩🟩 🟩🟩🟩🟩  `A K I R A  G O L D`');
  assert.equal(
    shareText(game, { dayNumber: 7, summary: 'First to solve today! 🎉' }),
    'Furdle #7 1/6\n🟩🟩🟩🟩🟩 🟩🟩🟩🟩\nFirst to solve today! 🎉',
  );
});

test('computes performance bonus by guess count', () => {
  assert.equal(solveBonus(1), 5);
  assert.equal(solveBonus(2), 5);
  assert.equal(solveBonus(3), 2);
  assert.equal(solveBonus(4), 2);
  assert.equal(solveBonus(5), 0);
  assert.equal(solveBonus(6), 0);
});

test('removes a name matching by normalized form', () => {
  const result = removeName(['Roxy', 'Akira Gold', 'Zip'], 'akira   gold');
  assert.equal(result.removed, 'Akira Gold');
  assert.deepEqual(result.names, ['Roxy', 'Zip']);

  const missing = removeName(['Roxy'], 'Nobody');
  assert.equal(missing.removed, null);
  assert.deepEqual(missing.names, ['Roxy']);
});
