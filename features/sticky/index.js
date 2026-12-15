import {
  ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { parseDuration } from '../moderation/index.js';

const STATE_PATH = fileURLToPath(new URL('../../.sticky-messages.json', import.meta.url));
const MIN_DURATION_MS = 60_000;
const MAX_DURATION_MS = 30 * 86_400_000;
const MAX_TIMER_DELAY_MS = 2_147_000_000;
const EXPIRY_RETRY_MS = 60_000;
const UNKNOWN_MESSAGE_CODE = 10008;

export const stickyCommand = new SlashCommandBuilder()
  .setName('sticky')
  .setDescription('Manage a channel sticky message')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(subcommand => subcommand
    .setName('set')
    .setDescription('Set a Markdown message to repost when the channel is active')
    .addStringOption(option => option
      .setName('duration')
      .setDescription('How long it stays active, e.g. 1h or 2d')
      .setRequired(true)
      .setMaxLength(30))
    .addStringOption(option => option
      .setName('message')
      .setDescription('Sticky message content; Markdown is supported')
      .setRequired(true)
      .setMaxLength(2_000))
    .addChannelOption(option => option
      .setName('channel')
      .setDescription('Channel to pin the sticky in (defaults to this channel)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand(subcommand => subcommand
    .setName('remove')
    .setDescription('Remove the sticky message from a channel')
    .addChannelOption(option => option
      .setName('channel')
      .setDescription('Channel to remove it from (defaults to this channel)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)));

function isStickyRecord(record) {
  return record
    && typeof record === 'object'
    && typeof record.content === 'string'
    && Number.isFinite(record.expiresAt)
    && (record.messageId === undefined || typeof record.messageId === 'string');
}

export async function createStickyFeature(client, {
  statePath = STATE_PATH,
  now = () => Date.now(),
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  const saved = await readJsonState(statePath);
  if (saved !== null && (
    typeof saved !== 'object'
    || Array.isArray(saved)
    || !saved.stickies
    || typeof saved.stickies !== 'object'
    || Array.isArray(saved.stickies)
    || Object.values(saved.stickies).some(record => !isStickyRecord(record))
  )) {
    throw new Error('Saved sticky messages must map channel IDs to message content and expiry times.');
  }

  const stickies = saved?.stickies ?? {};
  const timers = new Map();
  const channelQueues = new Map();

  async function save() {
    await writeJsonState(statePath, { stickies });
  }

  function queueChannel(channelId, task) {
    const previous = channelQueues.get(channelId) ?? Promise.resolve();
    const operation = previous.then(task);
    const tracked = operation.catch(() => {});
    channelQueues.set(channelId, tracked);
    void tracked.then(() => {
      if (channelQueues.get(channelId) === tracked) channelQueues.delete(channelId);
    });
    return operation;
  }

  function clearTimer(channelId) {
    const timer = timers.get(channelId);
    if (timer) clearTimeoutImpl(timer);
    timers.delete(channelId);
  }

  async function getChannel(channelId) {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
      throw new Error(`Sticky channel ${channelId} is not a text channel.`);
    }
    return channel;
  }

  async function deletePostedMessage(channelId, sticky) {
    if (!sticky.messageId) return;
    const channel = await getChannel(channelId);
    try {
      const message = await channel.messages.fetch(sticky.messageId);
      await message.delete();
    } catch (error) {
      if (error.code !== UNKNOWN_MESSAGE_CODE) throw error;
    }
  }

  async function postSticky(channel, sticky) {
    const message = await channel.send({
      content: sticky.content,
      allowedMentions: { parse: [] },
    });
    sticky.messageId = message.id;
    await save();
  }

  async function expireSticky(channelId, expectedExpiry) {
    const sticky = stickies[channelId];
    if (!sticky || sticky.expiresAt !== expectedExpiry) return;
    if (sticky.expiresAt > now()) {
      scheduleExpiry(channelId);
      return;
    }

    await deletePostedMessage(channelId, sticky);
    clearTimer(channelId);
    delete stickies[channelId];
    await save();
  }

  function scheduleExpiry(channelId, delayOverride) {
    clearTimer(channelId);
    const sticky = stickies[channelId];
    if (!sticky) return;

    const expiresAt = sticky.expiresAt;
    const delay = Math.min(
      delayOverride ?? Math.max(0, expiresAt - now()),
      MAX_TIMER_DELAY_MS,
    );
    const timer = setTimeoutImpl(() => {
      timers.delete(channelId);
      return queueChannel(channelId, async () => {
        const current = stickies[channelId];
        if (!current || current.expiresAt !== expiresAt) return;
        if (current.expiresAt > now()) {
          scheduleExpiry(channelId);
          return;
        }
        try {
          await expireSticky(channelId, expiresAt);
        } catch (error) {
          console.error(`Failed to expire sticky message in channel ${channelId}:`, error);
          scheduleExpiry(channelId, EXPIRY_RETRY_MS);
        }
      });
    }, delay);
    timer.unref?.();
    timers.set(channelId, timer);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Sticky command registration');
    await channel.guild.commands.create(stickyCommand.toJSON());
  }

  async function initialize() {
    await registerCommands();
    for (const [channelId, sticky] of Object.entries(stickies)) {
      await queueChannel(channelId, async () => {
        if (sticky.expiresAt <= now()) {
          await expireSticky(channelId, sticky.expiresAt);
          return;
        }
        const channel = await getChannel(channelId);
        if (sticky.messageId) {
          try {
            await channel.messages.fetch(sticky.messageId);
          } catch (error) {
            if (error.code !== UNKNOWN_MESSAGE_CODE) throw error;
            await postSticky(channel, sticky);
          }
        } else {
          await postSticky(channel, sticky);
        }
        scheduleExpiry(channelId);
      });
    }
  }

  function isModerator(interaction) {
    return interaction.user.id === interaction.guild?.ownerId
      || interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) === true;
  }

  async function reply(interaction, content) {
    await interaction.reply({
      content,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  async function handleCommand(interaction) {
    if (!interaction.inGuild?.()) {
      await reply(interaction, 'Sticky messages can only be managed in a server.');
      return;
    }
    if (!isModerator(interaction)) {
      await reply(interaction, 'Only moderators or the server owner can manage sticky messages.');
      return;
    }

    const action = interaction.options.getSubcommand();
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
      await reply(interaction, 'Choose a text channel for the sticky message.');
      return;
    }

    if (action === 'remove') {
      let removed = false;
      await queueChannel(channel.id, async () => {
        const existing = stickies[channel.id];
        if (!existing) return;
        await deletePostedMessage(channel.id, existing);
        clearTimer(channel.id);
        delete stickies[channel.id];
        await save();
        removed = true;
      });
      if (!removed) {
        await reply(interaction, `There is no sticky message in <#${channel.id}>.`);
        return;
      }
      await reply(interaction, `Removed the sticky message from <#${channel.id}>.`);
      return;
    }

    const durationText = interaction.options.getString('duration', true);
    const duration = parseDuration(durationText);
    if (!duration || duration < MIN_DURATION_MS || duration > MAX_DURATION_MS) {
      await reply(interaction, 'Duration must be between 1 minute and 30 days (for example, `1h` or `2d`).');
      return;
    }

    const content = interaction.options.getString('message', true);
    const sticky = { content, expiresAt: now() + duration };
    await queueChannel(channel.id, async () => {
      const existing = stickies[channel.id];
      if (existing) await deletePostedMessage(channel.id, existing);
      clearTimer(channel.id);
      stickies[channel.id] = sticky;
      await save();
      scheduleExpiry(channel.id);
      await postSticky(channel, sticky);
    });
    await reply(interaction, `Sticky message set in <#${channel.id}> for ${durationText}. Markdown is supported.`);
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== stickyCommand.name) return;
    try {
      await handleCommand(interaction);
    } catch (error) {
      console.error('Failed to manage a sticky message:', error);
      if (!interaction.replied && !interaction.deferred) {
        await reply(interaction, 'The sticky message could not be updated. Check the bot permissions and try again.');
      }
    }
  }

  function handleMessageCreate(message) {
    if (!message.guild || message.author?.bot || !message.channelId) return Promise.resolve();
    const sticky = stickies[message.channelId];
    if (!sticky) return Promise.resolve();

    return queueChannel(message.channelId, async () => {
      const current = stickies[message.channelId];
      if (!current) return;
      if (current.expiresAt <= now()) {
        await expireSticky(message.channelId, current.expiresAt);
        return;
      }

      await deletePostedMessage(message.channelId, current);
      current.messageId = undefined;
      await save();
      const channel = message.channel?.isTextBased?.() && typeof message.channel.send === 'function'
        ? message.channel
        : await getChannel(message.channelId);
      await postSticky(channel, current);
    });
  }

  return { initialize, handleInteraction, handleMessageCreate, stickies };
}
