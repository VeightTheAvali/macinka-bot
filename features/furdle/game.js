import { readFileSync } from 'node:fs';

export const MAX_GUESSES = 6;
export const MIN_LENGTH = 2;
export const MAX_LENGTH = 16;
export const MAX_RAW_LENGTH = 32;
const RAW_PATTERN = /^[\p{L}\p{N} _\/.'-]+$/u;

// The word that is actually guessed: accents removed, uppercase, and only
// letters and digits kept. "Nyx_Bikerfox" -> "NYXBIKERFOX", "Darren Bridges" -> "DARRENBRIDGES".
export function normalizeName(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

// Splits a display name into its normalized alphanumeric parts (e.g. "Darren Bridges" -> ["DARREN", "BRIDGES"]).
export function nameParts(displayName) {
  return String(displayName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter(Boolean);
}

// Returns the lengths of each part of a display name, e.g. "Akira Gold" -> [5, 4].
export function namePartLengths(displayName) {
  const parts = nameParts(displayName);
  return parts.length ? parts.map(part => part.length) : [normalizeName(displayName).length];
}

// Returns a short structure label for multi-part names (e.g. "5 + 4"), or null for single-word names.
export function formatWordStructure(displayName) {
  const lengths = namePartLengths(displayName);
  return lengths.length > 1 ? lengths.join(' + ') : null;
}

// Bonus Fur Points awarded on top of the base Furdle reward for faster solves.
export function solveBonus(guessCount) {
  if (guessCount <= 2) return 5;
  if (guessCount <= 4) return 2;
  return 0;
}

// Returns an error message, or null when the name can be used.
export function validateName(raw) {
  if (typeof raw !== 'string') return 'not text';
  const name = raw.trim();
  if (name.length > MAX_RAW_LENGTH) return `longer than ${MAX_RAW_LENGTH} characters`;
  if (!RAW_PATTERN.test(name)) return 'only letters, digits, spaces and _ / . \' - are allowed';
  const length = normalizeName(name).length;
  if (length < MIN_LENGTH || length > MAX_LENGTH) return `must have ${MIN_LENGTH}-${MAX_LENGTH} letters or digits`;
  return null;
}

// Adds new names to the list, skipping duplicates (ignoring case, spaces and symbols,
// so "Sky The Dragon" counts as a duplicate of "SkyTheDragon").
export function mergeNames(existing, incoming) {
  const seen = new Set(existing.map(normalizeName));
  const names = [...existing];
  const added = [];
  const duplicates = [];
  const invalid = [];
  for (const raw of incoming) {
    const name = String(raw).trim();
    if (!name) continue;
    const error = validateName(name);
    if (error) {
      invalid.push({ name, error });
      continue;
    }
    const key = normalizeName(name);
    if (seen.has(key)) {
      duplicates.push(name);
      continue;
    }
    seen.add(key);
    names.push(name);
    added.push(name);
  }
  return { names, added, duplicates, invalid };
}

// Removes a name from the list (matching by normalized form).
export function removeName(existing, target) {
  const key = normalizeName(target);
  if (!key) return { names: [...existing], removed: null };
  const index = existing.findIndex(name => normalizeName(name) === key);
  if (index === -1) return { names: [...existing], removed: null };
  const removed = existing[index];
  const names = existing.filter((_, i) => i !== index);
  return { names, removed };
}

// Splits pasted text or a .txt file into names: one per line, or separated by commas.
export function parseNameList(text) {
  return String(text)
    .replace(/^\uFEFF/, '')
    .split(/[\r\n,]+/)
    .map(name => name.trim())
    .filter(Boolean);
}

// Reads the fursuiter list and drops any duplicates.
export function loadNames(path) {
  return validateNames(JSON.parse(readFileSync(path, 'utf8')));
}

export function validateNames(names) {
  if (!Array.isArray(names) || names.length === 0) {
    throw new Error('Furdle names file must be a non-empty array of names.');
  }
  const invalid = names.filter(name => validateName(name) !== null);
  if (invalid.length > 0) {
    throw new Error(`Invalid Furdle names in names.json: ${invalid.join(', ')}`);
  }
  return mergeNames([], names).names;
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
  if (g.length !== answer.length) return `The name has ${answer.length} letters; your guess has ${g.length}.`;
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

function splitByPartLengths(items, lengths) {
  if (lengths.length <= 1) return [items];
  const groups = [];
  let offset = 0;
  for (const length of lengths) {
    groups.push(items.slice(offset, offset + length));
    offset += length;
  }
  return groups;
}

export function scoreToSquares(score, partLengths = [score.length]) {
  const squares = score.map(cell => SQUARES[cell]);
  return splitByPartLengths(squares, partLengths).map(group => group.join('')).join(' ');
}

export function renderBoard(game) {
  const partLengths = namePartLengths(game.displayName ?? game.answer);
  const rows = game.guesses.map(({ word, score }) => {
    const letters = splitByPartLengths(word.split(''), partLengths).map(group => group.join(' ')).join('  ');
    return `${scoreToSquares(score, partLengths)}  \`${letters}\``;
  });
  const emptyRow = partLengths.map(length => '⬜'.repeat(length)).join(' ');
  for (let i = game.guesses.length; i < MAX_GUESSES; i += 1) rows.push(emptyRow);
  return rows.join('\n');
}

export function shareText(game, { dayNumber, summary } = {}) {
  const tries = game.status === 'won' ? game.guesses.length : 'X';
  const partLengths = namePartLengths(game.displayName ?? game.answer);
  const heading = dayNumber ? `Furdle #${dayNumber} ${tries}/${MAX_GUESSES}` : `Furdle ${tries}/${MAX_GUESSES}`;
  const lines = [heading, ...game.guesses.map(({ score }) => scoreToSquares(score, partLengths))];
  if (summary) lines.push(summary);
  return lines.join('\n');
}

const RANK = { absent: 1, present: 2, correct: 3 };
// Best status seen for each guessed character, like Wordle's keyboard colours.
export function letterStatuses(game) {
  const statuses = {};
  for (const { word, score } of game.guesses) {
    word.split('').forEach((char, i) => {
      if (!statuses[char] || RANK[score[i]] > RANK[statuses[char]]) statuses[char] = score[i];
    });
  }
  return statuses;
}

const KEYBOARD_ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
const ANSI = { correct: '1;32', present: '1;33', absent: '1;30', untried: '0;37' };

// A keyboard in a Discord "ansi" code block. Each key also has a marker so it still
// reads without colours: [A] right spot, (A) wrong spot, "." not in the name, plain A not tried.
export function renderKeyboard(game) {
  const statuses = letterStatuses(game);
  const key = char => {
    const status = statuses[char] || 'untried';
    const text = { correct: `[${char}]`, present: `(${char})`, absent: ' . ', untried: ` ${char} ` }[status];
    return `\u001b[${ANSI[status]}m${text}\u001b[0m`;
  };
  const rows = KEYBOARD_ROWS.map((row, index) => ' '.repeat(index * 2) + row.split('').map(key).join(''));
  // Digits only appear once guessed, so they do not give the name away.
  const digits = '0123456789'.split('').filter(char => statuses[char]);
  if (digits.length) rows.push(digits.map(key).join(''));
  return ['```ansi', ...rows, '```'].join('\n');
}

export const KEYBOARD_LEGEND = '🟩 `[A]` right spot · 🟨 `(A)` wrong spot · ⬛ `.` not in name · plain = not tried';
