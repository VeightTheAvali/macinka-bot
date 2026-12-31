import { getLocalDateTime } from '../../lib/time.js';

// League of Legends rank ladder: 7 tiered divisions (400 ELO each, 100 ELO per division)
// followed by Master, Grandmaster, and Challenger apex tiers.
export const TIERS = [
  { name: 'Iron', emoji: '🪨', color: 0x5C5C5C, minElo: 0, divisions: true },
  { name: 'Bronze', emoji: '🥉', color: 0xA97142, minElo: 400, divisions: true },
  { name: 'Silver', emoji: '🥈', color: 0x95A5A6, minElo: 800, divisions: true },
  { name: 'Gold', emoji: '🥇', color: 0xF1C40F, minElo: 1200, divisions: true },
  { name: 'Platinum', emoji: '💎', color: 0x1ABC9C, minElo: 1600, divisions: true },
  { name: 'Emerald', emoji: '💚', color: 0x2ECC71, minElo: 2000, divisions: true },
  { name: 'Diamond', emoji: '🔷', color: 0x3498DB, minElo: 2400, divisions: true },
  { name: 'Master', emoji: '🔮', color: 0x9B59B6, minElo: 2800, divisions: false },
  { name: 'Grandmaster', emoji: '🔥', color: 0xE74C3C, minElo: 3100, divisions: false },
  { name: 'Challenger', emoji: '👑', color: 0xF39C12, minElo: 3400, divisions: false },
];

const DIVISIONS = ['IV', 'III', 'II', 'I'];
const UNRANKED_COLOR = 0x7F8C8D;

export function rankFromElo(elo) {
  if (!Number.isFinite(elo) || elo <= 0) {
    return {
      tier: 'Unranked',
      division: null,
      lp: 0,
      elo: 0,
      emoji: '❔',
      color: UNRANKED_COLOR,
      label: 'Unranked',
      fullLabel: '❔ Unranked',
    };
  }
  const rounded = Math.max(1, Math.round(elo));
  let matched = TIERS[0];
  for (const tier of TIERS) {
    if (rounded >= tier.minElo) matched = tier;
  }

  if (matched.divisions) {
    const offset = rounded - matched.minElo;
    const divIndex = Math.min(3, Math.floor(offset / 100));
    const lp = offset - divIndex * 100;
    const division = DIVISIONS[divIndex];
    const label = `${matched.name} ${division}`;
    return {
      tier: matched.name,
      division,
      lp,
      elo: rounded,
      emoji: matched.emoji,
      color: matched.color,
      label,
      fullLabel: `${matched.emoji} ${label} · ${lp} LP`,
    };
  }

  // Apex tiers (Master / Grandmaster / Challenger) display cumulative LP above Master (2800).
  const lp = rounded - 2800;
  return {
    tier: matched.name,
    division: null,
    lp,
    elo: rounded,
    emoji: matched.emoji,
    color: matched.color,
    label: matched.name,
    fullLabel: `${matched.emoji} ${matched.name} · ${lp} LP`,
  };
}

function dateToDayNumber(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return null;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000);
}

// Computes consistency metrics, ELO, and LoL rank for a single season year.
export function computeSeasonStats({
  year,
  count = 0,
  timestamps = [],
  referenceDate,
}) {
  const yearPrefix = `${year}-`;
  const uniqueDays = new Set();
  const uniqueWeeks = new Set();

  for (const ts of timestamps) {
    const localDate = getLocalDateTime(ts).date;
    if (!localDate.startsWith(yearPrefix)) continue;
    const dayNum = dateToDayNumber(localDate);
    if (dayNum === null) continue;
    uniqueDays.add(dayNum);
    uniqueWeeks.add(Math.floor(dayNum / 7));
  }

  const sortedDays = [...uniqueDays].sort((a, b) => a - b);
  const activeDays = sortedDays.length;
  const activeWeeks = uniqueWeeks.size;

  let bestStreak = 0;
  let run = 0;
  let prev = null;
  for (const day of sortedDays) {
    run = prev !== null && day === prev + 1 ? run + 1 : 1;
    if (run > bestStreak) bestStreak = run;
    prev = day;
  }

  const refDay = dateToDayNumber(referenceDate ?? `${year}-12-31`);
  let currentStreak = 0;
  if (sortedDays.length > 0 && refDay !== null) {
    const lastDay = sortedDays.at(-1);
    if (lastDay === refDay || lastDay === refDay - 1) {
      currentStreak = 1;
      for (let i = sortedDays.length - 2; i >= 0; i -= 1) {
        if (sortedDays[i] === sortedDays[i + 1] - 1) currentStreak += 1;
        else break;
      }
    }
  }

  let consistency = 0;
  let elo = 0;

  if (activeDays > 0) {
    const firstDay = sortedDays[0];
    const spanEnd = refDay !== null ? Math.max(refDay, sortedDays.at(-1)) : sortedDays.at(-1);
    const spanDays = Math.max(1, spanEnd - firstDay + 1);
    const consistencyRatio = Math.min(1, activeDays / spanDays);
    consistency = Math.round(consistencyRatio * 100);

    // Consistency-driven ELO:
    // - Active days (capped per calendar day so spamming in 1 day does not inflate rank): up to 1400
    // - Consistency ratio ramped over 30 active days: up to 1200
    // - Best streak: up to 600 + current streak momentum: up to 200
    // - Weekly regularity: up to 400
    const ramp = Math.min(1, activeDays / 30);
    const dayScore = Math.min(1400, activeDays * 8);
    const consistencyScore = Math.round(consistencyRatio * 1200 * ramp);
    const streakScore = Math.min(600, bestStreak * 15) + Math.min(200, currentStreak * 5);
    const weekScore = Math.min(400, activeWeeks * 10);
    elo = dayScore + consistencyScore + streakScore + weekScore;
  } else if (count > 0) {
    // Fallback for legacy counts recorded before timestamps existed or moderator adjustments.
    elo = Math.min(800, count * 10);
  }

  const rank = rankFromElo(elo);
  return {
    year,
    count,
    activeDays,
    activeWeeks,
    consistency,
    currentStreak,
    bestStreak,
    elo: rank.elo,
    rank,
  };
}
