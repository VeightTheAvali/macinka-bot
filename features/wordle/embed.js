import { EmbedBuilder } from 'discord.js';
import { CHANNELS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getLocalDateTime } from '../../lib/time.js';

const WORDLE_SOURCE_CHANNEL_ID = CHANNELS.wordleSource;

export function createWordleStatusEmbed(description) {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle('Wordle stats')
    .setDescription(description);
}

export function createWordleStatsEmbeds(stats) {
  const updatedAt = getLocalDateTime();
  const description = stats.players.length
    ? `All-time results from ${stats.resultMessageCount} Wordle posts in <#${WORDLE_SOURCE_CHANNEL_ID}>. Average guesses count wins only.`
    : `No Wordle result posts found in <#${WORDLE_SOURCE_CHANNEL_ID}>.`;
  const players = [...stats.players].sort(
    (left, right) => right.games - left.games || right.wins - left.wins
  );
  const pageCount = Math.max(1, Math.ceil(players.length / 25));
  if (pageCount > 10) {
    throw new Error(`Wordle stats exceed Discord's 10-embed message limit (${players.length} players).`);
  }

  return Array.from({ length: pageCount }, (_, page) => {
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(pageCount > 1 ? `Wordle stats (${page + 1}/${pageCount})` : 'Wordle stats')
      .setDescription(description)
      .setFooter({ text: `Updated ${updatedAt.date} ${updatedAt.time} (${WEATHER_TIMEZONE})` });
    const fields = players.slice(page * 25, (page + 1) * 25).map(player => {
      const average = player.averageGuesses === null
        ? '—'
        : player.averageGuesses.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
      return {
        name: player.displayName || `Player ${player.userId.slice(-4)}`,
        value: [
          `Games: ${player.games} · Wins: ${player.wins} (${(player.winRate * 100).toFixed(0)}%) · Avg: ${average}`,
          `Guesses 1–6: ${player.distribution.join('/')} · Unsolved: ${player.losses}`,
          `Streak: ${player.currentStreak} · Best: ${player.bestStreak}`,
        ].join('\n'),
        inline: false,
      };
    });
    if (fields.length) embed.addFields(...fields);
    return embed;
  });
}
