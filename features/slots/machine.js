// Every reel has 20 stops; `stops` is how many of them show the symbol. Payouts multiply
// the bet and include it. Together they pay back about 96% of what is bet.
export const SYMBOLS = [
  { emoji: '🐾', stops: 2, three: 100, two: 5 },
  { emoji: '🦊', stops: 3, three: 25, two: 2 },
  { emoji: '🦴', stops: 4, three: 10, two: 0 },
  { emoji: '🍋', stops: 5, three: 8, two: 0 },
  { emoji: '🍒', stops: 6, three: 5, two: 1 },
];

const REEL = SYMBOLS.flatMap(symbol => Array(symbol.stops).fill(symbol.emoji));

// `randomInt(n)` returns a whole number from 0 to n - 1.
export function spin(randomInt) {
  return [0, 1, 2].map(() => REEL[randomInt(REEL.length)]);
}

export function multiplier(reels) {
  for (const { emoji, three, two } of SYMBOLS) {
    const count = reels.filter(reel => reel === emoji).length;
    if (count === 3) return three;
    if (count === 2) return two;
  }
  return 0;
}

export function payTable() {
  return SYMBOLS.map(({ emoji, three, two }) => `${emoji}${emoji}${emoji} ×${three}${two ? ` · ${emoji}${emoji} ×${two}` : ''}`).join('\n');
}
