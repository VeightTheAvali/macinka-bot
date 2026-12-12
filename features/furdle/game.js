import { readFileSync } from 'node:fs';

export const MAX_GUESSES = 6;
const NAME_PATTERN = /^[A-Z0-9]{3,12}$/;

export function normalizeName(text) {
  return String(text).trim().toUpperCase();
}

// Reads the fursuiter list. Names may use letters and digits, 3-12 characters.
export function loadNames(path) {
  const names = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(names) || names.length === 0) {
    throw new Error('Furdle names file must be a non-empty array of names.');
  }
  const invalid = names.filter(name => typeof name !== 'string' || !NAME_PATTERN.test(normalizeName(name)));
  if (invalid.length > 0) {
    throw new Error(`Furdle names must be 3-12 letters or digits, no spaces: ${invalid.join(', ')}`);
  }
  return [...new Set(names.map(name => name.trim()))];
}

export function pickName(names, random = Math.random) {
  return names[Math.floor(random() * names.length)];
}

// Standard Wordle scoring, including repeated letters:
// exact matches first, then "present" only while unused copies remain.
export function scoreGuess(guess, answer) {
  const g = normalizeName(guess);
  const a = normalizeName(answer);
  const result = Array(g.length).fill('absent');
  const remaining = {};

  for (let i = 0; i < a.length; i += 1) {
    if (g[i] === a[i]) {
      result[i] = 'correct';
    } else {
      remaining[a[i]] = (remaining[a[i]] || 0) + 1;
    }
  }
  for (let i = 0; i < g.length; i += 1) {
    if (result[i] === 'correct') continue;
    if (remaining[g[i]] > 0) {
      result[i] = 'present';
      remaining[g[i]] -= 1;
    }
  }
  return result;
}

export function validateGuess(guess, answer) {
  const g = normalizeName(guess);
  if (!/^[A-Z0-9]+$/.test(g)) return 'Guesses can only contain letters and digits.';
  if (g.length !== answer.length) return `The name has ${answer.length} characters; your guess has ${g.length}.`;
  return null;
}

export function createGame(answer) {
  return { answer: normalizeName(answer), displayName: answer, guesses: [], status: 'playing' };
}

export function applyGuess(game, guess) {
  const word = normalizeName(guess);
  const score = scoreGuess(word, game.answer);
  game.guesses.push({ word, score });
  if (word === game.answer) game.status = 'won';
  else if (game.guesses.length >= MAX_GUESSES) game.status = 'lost';
  return score;
}

const SQUARES = { correct: '🟩', present: '🟨', absent: '⬛' };

export function scoreToSquares(score) {
  return score.map(cell => SQUARES[cell]).join('');
}

export function renderBoard(game) {
  const rows = game.guesses.map(({ word, score }) => `${scoreToSquares(score)}  \`${word.split('').join(' ')}\``);
  const emptyRow = '⬜'.repeat(game.answer.length);
  for (let i = game.guesses.length; i < MAX_GUESSES; i += 1) rows.push(emptyRow);
  return rows.join('\n');
}

export function shareText(game) {
  const tries = game.status === 'won' ? game.guesses.length : 'X';
  return [`Furdle ${tries}/${MAX_GUESSES}`, ...game.guesses.map(({ score }) => scoreToSquares(score))].join('\n');
}
