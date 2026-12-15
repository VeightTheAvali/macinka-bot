import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import {
  busiestHour, emptyStats, hourChart, hourRange, isValidStats, lastDaysLines, recordMessage, topEntries, weekdayLines,
} from './stats.js';

const STATE_PATH = fileURLToPath(new URL('../../.server-stats.json', import.meta.url));
const SAVE_INTERVAL_MS = 60_000;
const COLOR = 0x5865F2;

export const statsCommand = new SlashCommandBuilder()
  .setName('stats')
  .setDescription('Server activity stats')
  .addSubcommand(subcommand => subcommand.setName('server').setDescription('Who talks most, busiest hours, days and channels'))
  .addSubcommand(subcommand => subcommand.setName('user').setDescription("A member's message stats")
    .addUserOption(option => option.setName('user').setDescription('Member (default: you)')));

const sinceText = stats => `Counting since <t:${Math.floor(Date.parse(stats.since) / 1000)}:D>`;

export function buildServerEmbed(stats, today = getLocalDateTime().date) {
  const talkers = topEntries(stats.users, 10, user => user.count);
  const channels = topEntries(stats.channels, 5);
  const peak = busiestHour(stats.hours);
  const medals = ['🥇', '🥈', '🥉'];
  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('📊 Server activity')
    .setDescription(`**${stats.total}** messages from **${Object.keys(stats.users).length}** members. ${sinceText(stats)}.`)
    .addFields(
      {
        name: 'Who talks most',
        value: talkers.map(([id, count], index) => `${medals[index] || `${index + 1}.`} <@${id}> — ${count} (${Math.round((count / stats.total) * 100)}%)`).join('\n') || '-',
      },
      {
        name: `Busiest hours${peak === null ? '' : `: ${hourRange(peak)}`}`,
        value: hourChart(stats.hours),
      },
      { name: 'Busiest days', value: weekdayLines(stats.weekdays), inline: true },
      { name: 'Last 7 days', value: lastDaysLines(stats.days, today), inline: true },
      { name: 'Top channels', value: channels.map(([id, count]) => `<#${id}> — ${count}`).join('\n') || '-' },
    );
}

export function buildUserEmbed(stats, user) {
  const entry = stats.users[user.id];
  const embed = new EmbedBuilder().setColor(COLOR).setTitle(`📊 ${user.displayName ?? user.username}`);
  if (!entry) return embed.setDescription(`No messages counted yet. ${sinceText(stats)}.`);
  const ranking = topEntries(stats.users, Infinity, item => item.count);
  const rank = ranking.findIndex(([id]) => id === user.id) + 1;
  const peak = busiestHour(entry.hours);
  return embed
    .setDescription(`${sinceText(stats)}.`)
    .addFields(
      { name: 'Messages', value: `${entry.count} (${Math.round((entry.count / stats.total) * 100)}% of the server)`, inline: true },
      { name: 'Rank', value: `#${rank} of ${ranking.length}`, inline: true },
      { name: `Most active${peak === null ? '' : `: ${hourRange(peak)}`}`, value: hourChart(entry.hours) },
    );
}

export async function createStatsFeature(client, { statePath = STATE_PATH } = {}) {
  const saved = await readJsonState(statePath);
  let stats = isValidStats(saved) ? saved : emptyStats();
  if (saved && !isValidStats(saved)) console.error('Ignoring invalid server stats file; counting starts again.');
  let dirty = false;
  let version = 0;
  let saveQueue = Promise.resolve();

  async function save() {
    if (!dirty) return;
    const saving = saveQueue.then(async () => {
      if (!dirty) return;
      const versionAtStart = version;
      await writeJsonState(statePath, structuredClone(stats));
      if (version === versionAtStart) dirty = false;
    });
    saveQueue = saving.catch(() => {});
    await saving;
  }

  const timer = setInterval(() => {
    void save().catch(error => console.error('Failed to save server stats:', error));
  }, SAVE_INTERVAL_MS);
  timer.unref?.();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Stats command registration');
    await channel.guild.commands.create(statsCommand.toJSON());
  }

  function handleMessageCreate(message) {
    if (!message.guild || message.author?.bot || message.system) return;
    recordMessage(stats, { userId: message.author.id, channelId: message.channelId, at: message.createdAt ?? new Date() });
    dirty = true;
    version += 1;
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== statsCommand.name) return;
    const subcommand = interaction.options.getSubcommand();
    console.log(`Received /stats ${subcommand}.`);
    try {
      const embed = subcommand === 'user'
        ? buildUserEmbed(stats, interaction.options.getUser('user') ?? interaction.user)
        : buildServerEmbed(stats);
      await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
    } catch (error) {
      console.error('Failed to execute /stats:', error);
    }
  }

  return {
    initialize: registerCommands,
    handleMessageCreate,
    handleInteraction: interaction => void handleInteraction(interaction),
    flush: save,
    getStats: () => stats,
  };
}
