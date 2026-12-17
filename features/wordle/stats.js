// Result posts summarize the previous day, so this is the day before the timestamp.
export function getResultDate(timestamp, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value])
  );
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day) - 1))
    .toISOString()
    .slice(0, 10);
}

export function parseWordleResultText(text) {
  if (typeof text !== 'string') return [];

  const results = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/(?:^|\s)([1-6X])\/6\s*:\s*(.*)$/i);
    if (!match) continue;

    const userIds = new Set(
      [...match[2].matchAll(/<@!?(\d+)>/g)].map(([, userId]) => userId)
    );
    for (const userId of userIds) {
      results.push({
        userId,
        guesses: match[1].toUpperCase() === 'X' ? null : Number(match[1]),
      });
    }
  }
  return results;
}

function isNextDay(previous, current) {
  return Date.parse(`${current}T00:00:00Z`) - Date.parse(`${previous}T00:00:00Z`)
    === 24 * 60 * 60 * 1000;
}

export function calculateWordleStats(messages, timeZone) {
  const orderedMessages = [...messages].sort(
    (left, right) => left.createdTimestamp - right.createdTimestamp
  );
  const users = new Map();
  let resultMessageCount = 0;

  for (const message of orderedMessages) {
    const results = parseWordleResultText(message.content);
    if (!results.length) continue;
    resultMessageCount += 1;
    const date = getResultDate(message.createdTimestamp, timeZone);
    for (const result of results) {
      if (!users.has(result.userId)) {
        users.set(result.userId, { dailyResults: new Map(), displayName: null });
      }
      const user = users.get(result.userId);
      const displayName = message.usernames?.[result.userId];
      if (typeof displayName === 'string' && displayName.trim()) {
        user.displayName = displayName.trim();
      }
      user.dailyResults.set(date, result.guesses);
    }
  }

  const players = [...users].map(([userId, user]) => {
    const { dailyResults, displayName } = user;
    const results = [...dailyResults].sort(([left], [right]) => left.localeCompare(right));
    const distribution = Array(6).fill(0);
    let wins = 0;
    let guessTotal = 0;
    let currentStreak = 0;
    let bestStreak = 0;
    let previousDate = '';

    for (const [date, guesses] of results) {
      if (guesses === null) {
        currentStreak = 0;
      } else {
        distribution[guesses - 1] += 1;
        wins += 1;
        guessTotal += guesses;
        currentStreak = previousDate && isNextDay(previousDate, date)
          ? currentStreak + 1
          : 1;
        bestStreak = Math.max(bestStreak, currentStreak);
      }
      previousDate = date;
    }

    const games = results.length;
    return {
      userId,
      displayName,
      games,
      wins,
      losses: games - wins,
      winRate: games ? wins / games : 0,
      averageGuesses: wins ? guessTotal / wins : null,
      distribution,
      currentStreak,
      bestStreak,
      lastPlayed: results.at(-1)[0],
    };
  });

  return { resultMessageCount, players };
}

const INACTIVE_AFTER_DAYS = 7;

// True when the player's last Wordle is at most a week before `now`.
export function isRecentlyActive(player, timeZone, now = Date.now()) {
  // getResultDate gives the day before a timestamp, so move one day ahead to get today.
  const today = getResultDate(now + 24 * 60 * 60 * 1000, timeZone);
  const daysAgo = (Date.parse(today) - Date.parse(player.lastPlayed)) / (24 * 60 * 60 * 1000);
  return daysAgo <= INACTIVE_AFTER_DAYS;
}
