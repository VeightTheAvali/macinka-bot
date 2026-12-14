export const RPS = {
  rock: { emoji: '✊', beats: 'scissors', label: 'Rock' },
  paper: { emoji: '✋', beats: 'rock', label: 'Paper' },
  scissors: { emoji: '✌️', beats: 'paper', label: 'Scissors' },
};

// Returns 'a', 'b' or 'tie'.
export function rpsWinner(pickA, pickB) {
  if (pickA === pickB) return 'tie';
  return RPS[pickA].beats === pickB ? 'a' : 'b';
}
