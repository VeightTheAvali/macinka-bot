export const MAX_WRONG = 6;

// Guesses ignore accents, so "c" also reveals "č" and "e" reveals "é" and "ě".
export function baseLetter(letter) {
  return letter.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function normalizeWord(word) {
  return [...word].map(baseLetter).join('');
}

export function createGame(word, language) {
  return { word: word.toLowerCase(), language, guessed: [], wrong: [], solvedBy: null, over: false };
}

export function maskedWord(game) {
  return [...game.word]
    .map(letter => (game.over || game.guessed.includes(baseLetter(letter)) ? letter.toUpperCase() : '_'))
    .join(' ');
}

export function isSolved(game) {
  return [...game.word].every(letter => game.guessed.includes(baseLetter(letter)));
}

// Returns { result } where result is one of: invalid, repeat, hit, miss, won, lost.
export function guess(game, rawGuess, userId) {
  if (game.over) return { result: 'invalid' };
  const value = normalizeWord(rawGuess.trim());
  if (!/^\p{L}+$/u.test(value)) return { result: 'invalid' };

  if (value.length > 1) {
    if (value === normalizeWord(game.word)) {
      for (const letter of value) if (!game.guessed.includes(letter)) game.guessed.push(letter);
      game.over = true;
      game.solvedBy = userId;
      return { result: 'won' };
    }
    game.wrong.push(value);
    if (game.wrong.length >= MAX_WRONG) game.over = true;
    return { result: game.over ? 'lost' : 'miss' };
  }

  if (game.guessed.includes(value) || game.wrong.includes(value)) return { result: 'repeat' };
  if (normalizeWord(game.word).includes(value)) {
    game.guessed.push(value);
    if (isSolved(game)) {
      game.over = true;
      game.solvedBy = userId;
      return { result: 'won' };
    }
    return { result: 'hit' };
  }
  game.wrong.push(value);
  if (game.wrong.length >= MAX_WRONG) game.over = true;
  return { result: game.over ? 'lost' : 'miss' };
}

const BODY = [
  ['   ', '   ', '   '],
  [' O ', '   ', '   '],
  [' O ', ' | ', '   '],
  [' O ', '/| ', '   '],
  [' O ', '/|\\', '   '],
  [' O ', '/|\\', '/  '],
  [' O ', '/|\\', '/ \\'],
];

export function drawGallows(wrongCount) {
  const [head, body, legs] = BODY[Math.min(wrongCount, MAX_WRONG)];
  return [
    '  +---+',
    '  |   |',
    `  |  ${head}`,
    `  |  ${body}`,
    `  |  ${legs}`,
    '  |',
    '=====',
  ].map(line => line.trimEnd()).join('\n');
}
