import { MAX_WIN, ORB, SCATTER, SYMBOLS } from './machine.js';

const EMOJI = Object.fromEntries([...SYMBOLS, SCATTER, ORB].map(({ id, emoji }) => [id, emoji]));

const plain = hundredths => `×${hundredths / 100}`;

// The grid as rows of emoji, for when no picture could be made. Orbs all look the same, so their values are listed below.
export function gridText(grid) {
  const rows = grid[0].map((_, row) => grid.map(column => EMOJI[column[row].id]).join(''));
  const orbs = grid.flat().filter(cell => cell.id === 'orb').map(cell => `×${cell.value}`);
  return rows.join('\n') + (orbs.length ? `\n⚡ ${orbs.join(', ')}` : '');
}

export const PAYTABLE_FIELDS = [
  {
    name: 'Pays for 8-9 / 10-11 / 12 or more',
    value: `${SYMBOLS.map(({ emoji, name, pays }) => `${emoji} ${name}: ${pays.map(plain).join(' / ')}`).join('\n')}\n🐺 Thunder wolf: ×3 for 4, ×5 for 5, ×100 for 6 or more`,
  },
  {
    name: 'How it works',
    value: '8 or more of the same symbol anywhere on the grid pay. They vanish, new ones fall in, and this goes on until nothing pays. '
      + `A round can win up to ${plain(MAX_WIN)}.`,
  },
  { name: '⚡ Orbs', value: 'Orbs carry ×2 to ×500. When the symbols stop falling, all orbs on the grid are added up and multiply what the symbols won.' },
  {
    name: '🐺 Free spins',
    value: '4 or more wolves start 15 free spins, and 3 or more during free spins add 5. '
      + 'In free spins, orbs on a winning spin are added to a total multiplier that never resets. It multiplies that whole win. A win without an orb is not multiplied.',
  },
  {
    name: 'Modes',
    value: '**normal** costs your bet.\n**ante** costs 25% more and doubles the chance of free spins. The bet has to be a multiple of 4.\n**buy** costs 100 times your bet and always starts free spins.\n'
      + 'Wins always count from your bet, not from the cost.',
  },
];
