// `chance` is the percent chance to win. Payouts are in hundredths, include the bet, and
// together with the chances pay back 95 to 96%.
export const RACERS = {
  fox: { emoji: '🦊', name: 'Fox', chance: 30, payout: 320 },
  wolf: { emoji: '🐺', name: 'Wolf', chance: 25, payout: 380 },
  bunny: { emoji: '🐰', name: 'Bunny', chance: 20, payout: 480 },
  raccoon: { emoji: '🦝', name: 'Raccoon', chance: 15, payout: 640 },
  dragon: { emoji: '🐲', name: 'Dragon', chance: 10, payout: 950 },
};

export const TRACK_LENGTH = 18;

export function pickWinner(randomInt) {
  let roll = randomInt(100);
  for (const [key, { chance }] of Object.entries(RACERS)) {
    if (roll < chance) return key;
    roll -= chance;
  }
  throw new Error('The chances to win the race must add up to 100.');
}

// Splits `distance` into random steps and returns the position after each one.
function run(distance, frames, randomInt) {
  const stops = Array.from({ length: frames - 1 }, () => randomInt(distance + 1)).sort((a, b) => a - b);
  return [...stops, distance];
}

// One { racer: position } per frame. Only the winner reaches the end, in the last frame.
export function raceFrames(winner, frames, randomInt) {
  const runs = Object.keys(RACERS).map(key => [
    key,
    run(key === winner ? TRACK_LENGTH : TRACK_LENGTH - 1 - randomInt(7), frames, randomInt)
      .map((position, frame) => (frame < frames - 1 ? Math.min(position, TRACK_LENGTH - 1) : position)),
  ]);
  return Array.from({ length: frames }, (_, frame) => Object.fromEntries(runs.map(([key, positions]) => [key, positions[frame]])));
}

export function drawTrack(positions) {
  return Object.entries(RACERS)
    .map(([key, { emoji }]) => `\`${'·'.repeat(positions[key])}\`${emoji}\`${'·'.repeat(TRACK_LENGTH - positions[key])}\`🏁`)
    // Inline code can't be empty.
    .join('\n').replaceAll('``', '');
}
