import { EmbedBuilder } from 'discord.js';
import { CHANNELS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getLocalDateTime } from '../../lib/time.js';
import { isRecentlyActive } from './stats.js';

const WORDLE_SOURCE_CHANNEL_ID = CHANNELS.wordleSource;

export function createWordleStatusEmbed(description) {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('Wordle stats')
    .setDescription(description);
}

// Discord allows 6000 characters across all embeds in one message.
const MESSAGE_LENGTH_BUDGET = 5900;
const FIELDS_PER_EMBED = 25;
const BAR_LENGTH = 10;

function getPlayerName(player) {
  return player.displayName || `Player ${player.userId.slice(-4)}`;
}

function formatSummary(player) {
  const average = player.averageGuesses === null
    ? '—'
    : player.averageGuesses.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return [
    `🟩 **Wins:** ${player.wins} of ${player.games} (${(player.winRate * 100).toFixed(0)}%)`,
    `🟨 **Average:** ${average} guesses`,
    `🟥 **Unsolved:** ${player.losses}`,
  ];
}

function formatStreak(player) {
  return `🔥 **Streak:** ${player.currentStreak} · **Best:** ${player.bestStreak}`;
}

function formatDistribution(player) {
  const rows = [
    ...player.distribution.map((count, index) => ({
      label: `${index + 1}️⃣`,
      count,
      square: index < 3 ? '🟩' : '🟨',
    })),
    { label: '❌', count: player.losses, square: '🟥' },
  ];
  const highest = Math.max(1, ...rows.map(row => row.count));
  return rows.map(({ label, count, square }) => {
    const bar = count
      ? square.repeat(Math.max(1, Math.round((count / highest) * BAR_LENGTH)))
      : '⬛';
    return `${label} ${bar} ${count}`;
  });
}

export function createWordleStatsEmbeds(stats, savedAt) {
  const updatedAt = getLocalDateTime(savedAt);
  const description = stats.players.length
    ? `All-time results from ${stats.resultMessageCount} Wordle posts in <#${WORDLE_SOURCE_CHANNEL_ID}>. Average guesses count wins only. Players who have not played for over a week are hidden.\nUse \`/mystats\` to see your own guess chart.\n​`
    : `No Wordle result posts found in <#${WORDLE_SOURCE_CHANNEL_ID}>.`;
  const footer = `Updated ${updatedAt.date} ${updatedAt.time} (${WEATHER_TIMEZONE})`;
  const players = stats.players.filter(
    player => isRecentlyActive(player, WEATHER_TIMEZONE)
  ).sort(
    (left, right) => right.games - left.games || right.wins - left.wins
  );

  const createPage = () => new EmbedBuilder().setColor(0x5865f2);
  const pages = [createPage().setTitle('Wordle stats').setDescription(description)];
  // Leave room for the footer and the "not shown" note.
  let length = pages[0].length + footer.length + 100;
  let shown = 0;

  for (const player of players) {
    const field = {
      name: getPlayerName(player),
      value: [
        ...formatSummary(player),
        `🎯 **Guesses 1–6:** ${player.distribution.join(' / ')}`,
        formatStreak(player),
        '​',
      ].join('\n'),
      inline: false,
    };
    length += field.name.length + field.value.length;
    if (length > MESSAGE_LENGTH_BUDGET) break;
    if (shown && shown % FIELDS_PER_EMBED === 0) pages.push(createPage());
    pages.at(-1).addFields(field);
    shown += 1;
  }

  const hidden = players.length - shown;
  pages.at(-1).setFooter({
    text: hidden ? `${footer} · ${hidden} more players: use /mystats` : footer,
  });
  return pages;
}

export function createPlayerStatsEmbed(player) {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Wordle stats: ${getPlayerName(player)}`)
    .setDescription([
      ...formatSummary(player),
      '',
      '**Guess distribution**',
      ...formatDistribution(player),
      '',
      formatStreak(player),
    ].join('\n'));
}
