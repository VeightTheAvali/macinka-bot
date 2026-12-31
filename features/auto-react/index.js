import {
  ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.auto-react.json', import.meta.url));
// Discord allows up to 20 unique reactions on a single message.
export const MAX_EMOTES_PER_CHANNEL = 20;
const UNKNOWN_MESSAGE_CODE = 10008;
const UNKNOWN_EMOJI_CODE = 10014;

const CHANNEL_TYPES = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
];

export const autoReactCommand = new SlashCommandBuilder()
  .setName('autoreact')
  .setDescription('Moderators: automatically react to every message in a channel')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(subcommand => subcommand
    .setName('set')
    .setDescription('Set emotes the bot will react with on all messages in a channel')
    .addStringOption(option => option
      .setName('emotes')
      .setDescription('Emotes separated by spaces or commas, e.g. 👍 👎 🔥')
      .setRequired(true)
      .setMaxLength(1000))
    .addChannelOption(option => option
      .setName('channel')
      .setDescription('Channel to auto-react in (defaults to this channel)')
      .addChannelTypes(...CHANNEL_TYPES)))
  .addSubcommand(subcommand => subcommand
    .setName('remove')
    .setDescription('Stop auto-reacting in a channel')
    .addChannelOption(option => option
      .setName('channel')
      .setDescription('Channel to stop auto-reacting in (defaults to this channel)')
      .addChannelTypes(...CHANNEL_TYPES)))
  .addSubcommand(subcommand => subcommand
    .setName('list')
    .setDescription('List channels with auto-react enabled'));

// Parses a single unicode emoji or custom Discord emoji (<:name:id> / <a:name:id>).
export function parseEmote(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const custom = /^<(a?):(\w{2,32}):(\d{17,20})>$/.exec(text);
  if (custom) {
    return { key: custom[3], emote: text };
  }
  if (/\s/.test(text) || text.length > 32 || /^[\w\-:.,]+$/.test(text)) return null;
  return { key: text, emote: text };
}

// Parses a space- or comma-separated list of emotes, deduplicating in order.
export function parseEmoteList(input) {
  const tokens = String(input ?? '').trim().split(/[\s,]+/).filter(Boolean);
  const emotes = [];
  const invalid = [];
  const seen = new Set();

  for (const token of tokens) {
    const parsed = parseEmote(token);
    if (!parsed) {
      invalid.push(token);
      continue;
    }
    if (seen.has(parsed.key)) continue;
    seen.add(parsed.key);
    emotes.push(parsed.emote);
  }

  return { emotes, invalid };
}

function isEmoteArray(value) {
  return Array.isArray(value)
    && value.length > 0
    && value.length <= MAX_EMOTES_PER_CHANNEL
    && value.every(item => typeof item === 'string' && parseEmote(item) !== null);
}

function canManage(interaction) {
  return interaction.guild?.ownerId === interaction.user.id
    || interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) === true;
}

export async function createAutoReactFeature(client, { statePath = STATE_PATH } = {}) {
  const saved = await readJsonState(statePath);
  if (saved !== null && (
    typeof saved !== 'object'
    || Array.isArray(saved)
    || !saved.channels
    || typeof saved.channels !== 'object'
    || Array.isArray(saved.channels)
    || Object.values(saved.channels).some(emotes => !isEmoteArray(emotes))
  )) {
    throw new Error('Saved auto-react state must map channel IDs to non-empty lists of emotes.');
  }

  const channels = saved?.channels ? { ...saved.channels } : {};
  let writeQueue = Promise.resolve();

  function save() {
    const snapshot = { channels: structuredClone(channels) };
    const run = writeQueue.then(() => writeJsonState(statePath, snapshot));
    writeQueue = run.catch(() => {});
    return run;
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Auto-react command registration');
    await channel.guild.commands.create(autoReactCommand.toJSON());
  }

  async function handleSet(interaction) {
    const targetChannel = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!targetChannel?.id) {
      await interaction.reply({ content: 'Could not determine which channel to configure.', flags: MessageFlags.Ephemeral });
      return;
    }

    const raw = interaction.options.getString('emotes', true);
    const { emotes, invalid } = parseEmoteList(raw);
    if (invalid.length > 0) {
      await interaction.reply({
        content: `Invalid emote${invalid.length === 1 ? '' : 's'}: ${invalid.slice(0, 5).map(v => `\`${v}\``).join(', ')}. Separate emotes with spaces or commas.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (emotes.length === 0) {
      await interaction.reply({ content: 'Provide at least one emote to react with.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (emotes.length > MAX_EMOTES_PER_CHANNEL) {
      await interaction.reply({
        content: `Discord allows at most ${MAX_EMOTES_PER_CHANNEL} reactions per message (you provided ${emotes.length}).`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    channels[targetChannel.id] = emotes;
    await save();
    console.log(`Auto-react: ${interaction.user.tag} (${interaction.user.id}) set ${emotes.length} emotes for #${targetChannel.id}.`);
    await interaction.reply({
      content: `Auto-react set for <#${targetChannel.id}>: ${emotes.join(' ')}`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handleRemove(interaction) {
    const targetChannel = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!targetChannel?.id || !channels[targetChannel.id]) {
      await interaction.reply({
        content: `Auto-react is not enabled in <#${targetChannel?.id ?? interaction.channelId}>.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    delete channels[targetChannel.id];
    await save();
    console.log(`Auto-react: ${interaction.user.tag} (${interaction.user.id}) removed auto-react for #${targetChannel.id}.`);
    await interaction.reply({
      content: `Removed auto-react from <#${targetChannel.id}>.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handleList(interaction) {
    const entries = Object.entries(channels);
    if (entries.length === 0) {
      await interaction.reply({ content: 'No channels have auto-react enabled.', flags: MessageFlags.Ephemeral });
      return;
    }
    const lines = entries.map(([channelId, emotes]) => `<#${channelId}>: ${emotes.join(' ')}`);
    await interaction.reply({
      content: `Auto-react channels:\n${lines.join('\n')}`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handle(interaction) {
    if (!canManage(interaction)) {
      await interaction.reply({
        content: 'You need the Manage Messages permission to configure auto-reactions.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'set') {
      await handleSet(interaction);
      return;
    }
    if (subcommand === 'remove') {
      await handleRemove(interaction);
      return;
    }
    await handleList(interaction);
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== autoReactCommand.name) return;
    return handle(interaction).catch(error => {
      console.error('Failed to handle /autoreact:', error);
    });
  }

  async function handleMessageCreate(message) {
    if (!message || message.author?.bot) return;
    const emotes = channels[message.channelId];
    if (!emotes?.length) return;

    for (const emote of emotes) {
      try {
        await message.react(emote);
      } catch (error) {
        if (error?.code === UNKNOWN_MESSAGE_CODE) return;
        if (error?.code === UNKNOWN_EMOJI_CODE) continue;
        throw error;
      }
    }
  }

  return { initialize: registerCommands, handleInteraction, handleMessageCreate };
}
