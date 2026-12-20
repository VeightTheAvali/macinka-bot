import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { isDeveloper, replyNotDeveloper } from '../../lib/developers.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import {
  commandKey,
  emptyUsageState,
  pruneDays,
  recordUse,
  registeredCommandKeys,
  summarizeUsage,
} from './usage.js';

const STATE_PATH = '.command-usage.json';
const SAVE_DELAY_MS = 30_000;
const MAX_ROWS = 25;

export const usageCommand = new SlashCommandBuilder()
  .setName('usage')
  .setDescription('Developers: which commands people use and which nobody touches')
  .addStringOption(option => option
    .setName('period')
    .setDescription('Time range (default: last 30 days)')
    .addChoices(
      { name: 'Last 7 days', value: '7' },
      { name: 'Last 30 days', value: '30' },
      { name: 'All time', value: 'all' },
    ));

function localDay(date, timeZone) {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function truncateList(items, maxLength) {
  const shown = [];
  let length = 0;
  for (const [index, item] of items.entries()) {
    const more = ` and ${items.length - index} more`;
    const added = (shown.length ? 2 : 0) + item.length;
    const isLast = index === items.length - 1;
    if (length + added + (isLast ? 0 : more.length) > maxLength) return `${shown.join(', ')}${more}`;
    shown.push(item);
    length += added;
  }
  return shown.join(', ');
}

export function createUsageEmbed(summary, { periodLabel, since }) {
  const lines = summary.rows.slice(0, MAX_ROWS).map((row, index) => (
    `${index + 1}. \`/${row.key}\`: ${row.uses} ${row.uses === 1 ? 'use' : 'uses'} by ${row.users} ${row.users === 1 ? 'person' : 'people'}`
  ));
  if (summary.rows.length > MAX_ROWS) lines.push(`…and ${summary.rows.length - MAX_ROWS} more.`);

  const embed = new EmbedBuilder()
    .setTitle(`Command usage: ${periodLabel}`)
    .setDescription([
      `Counting since <t:${Math.floor(Date.parse(since) / 1000)}:D>. ${summary.totalUses} ${summary.totalUses === 1 ? 'use' : 'uses'} in this period.`,
      '',
      lines.length ? lines.join('\n') : 'No commands used in this period.',
    ].join('\n'));

  if (summary.unused.length) {
    embed.addFields({
      name: `Not used (${summary.unused.length})`,
      value: truncateList(summary.unused.map(key => `/${key}`), 1024),
    });
  }
  return embed;
}

export async function createCommandUsageFeature(client, {
  statePath = STATE_PATH,
  timeZone = WEATHER_TIMEZONE,
  saveDelayMs = SAVE_DELAY_MS,
  now = () => new Date(),
} = {}) {
  const state = await readJsonState(statePath) || emptyUsageState(now());
  state.commands ??= {};
  state.since ??= now().toISOString();
  let saveTimer;
  let dirty = false;

  async function save() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!dirty) return;
    dirty = false;
    pruneDays(state, localDay(now(), timeZone));
    await writeJsonState(statePath, state);
  }

  function scheduleSave() {
    dirty = true;
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      void save().catch(error => {
        console.error('Failed to save command usage:', error);
      });
    }, saveDelayMs);
    saveTimer.unref?.();
  }

  function track(interaction) {
    if (!interaction.isChatInputCommand?.()) return;
    recordUse(state, commandKey(interaction), interaction.user?.id, localDay(now(), timeZone), now());
    scheduleSave();
  }

  async function registeredKeys(guild) {
    const commands = await guild.commands.fetch();
    return registeredCommandKeys([...commands.values()].map(command => (
      typeof command.toJSON === 'function' ? command.toJSON() : command
    )));
  }

  async function replyWithUsage(interaction) {
    if (!isDeveloper(interaction)) {
      await replyNotDeveloper(interaction);
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const period = interaction.options.getString('period') ?? '30';
    const days = period === 'all' ? null : Number(period);
    let registered = [];
    try {
      registered = await registeredKeys(interaction.guild);
    } catch (error) {
      console.error('Failed to list registered commands for /usage:', error);
    }
    const summary = summarizeUsage(state, { days, today: localDay(now(), timeZone), registered });
    await interaction.editReply({
      embeds: [createUsageEmbed(summary, {
        periodLabel: days ? `last ${days} days` : 'all time',
        since: state.since,
      })],
    });
  }

  function handleInteraction(interaction) {
    track(interaction);
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== usageCommand.name) return;
    console.log('Received /usage.');
    void replyWithUsage(interaction).catch(error => {
      console.error('Failed to reply to /usage:', error);
    });
  }

  async function initialize() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Usage command registration');
    await channel.guild.commands.create(usageCommand.toJSON());
  }

  return {
    initialize,
    handleInteraction,
    flush: save,
    getState: () => state,
  };
}
