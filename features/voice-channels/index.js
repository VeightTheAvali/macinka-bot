import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, VOICE_DEFAULT_LIMIT } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.voice-channels.json', import.meta.url));
// Used when CHANNELS.voiceCreate is empty: the first voice channel named like this.
export const CREATE_CHANNEL_NAME = /(join to create|create (a )?(voice|channel)|vytvo[rř]it)/i;
// A member can create one channel per this many ms (stops join/leave spam).
const CREATE_COOLDOWN_MS = 10_000;

export const voiceCommand = new SlashCommandBuilder()
  .setName('voice')
  .setDescription('Manage your temporary voice channel')
  .addSubcommand(subcommand => subcommand.setName('name').setDescription('Rename your channel')
    .addStringOption(option => option.setName('name').setDescription('New name').setRequired(true).setMaxLength(100)))
  .addSubcommand(subcommand => subcommand.setName('limit').setDescription('Set how many people can join (0 = no limit)')
    .addIntegerOption(option => option.setName('limit').setDescription('0-99').setRequired(true).setMinValue(0).setMaxValue(99)))
  .addSubcommand(subcommand => subcommand.setName('transfer').setDescription('Give your channel to someone in it')
    .addUserOption(option => option.setName('member').setDescription('New owner').setRequired(true)))
  .addSubcommand(subcommand => subcommand.setName('claim').setDescription('Take over the channel you are in when its owner has left'));

export function defaultChannelName(member) {
  const name = member.displayName ?? member.user?.globalName ?? member.user?.username ?? 'Someone';
  return `${name}'s channel`.slice(0, 100);
}

export async function createVoiceChannelsFeature(client, {
  statePath = STATE_PATH,
  createChannelId = CHANNELS.voiceCreate,
  defaultLimit = VOICE_DEFAULT_LIMIT,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = { channels: saved.channels && typeof saved.channels === 'object' ? saved.channels : {} };
  const lastCreated = new Map();
  let queue = Promise.resolve();

  function serial(task) {
    const run = queue.then(task);
    queue = run.catch(error => console.error('Voice channels failed:', error));
    return run;
  }

  async function save() {
    await writeJsonState(statePath, state);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Voice command registration');
    await channel.guild.commands.create(voiceCommand.toJSON());
  }

  function isCreateChannel(channel) {
    if (!channel || channel.type !== ChannelType.GuildVoice) return false;
    if (createChannelId) return channel.id === createChannelId;
    return CREATE_CHANNEL_NAME.test(channel.name ?? '');
  }

  async function createFor(member, createChannel) {
    const last = lastCreated.get(member.id) ?? 0;
    if (now() - last < CREATE_COOLDOWN_MS) return;
    // Someone who already owns a temporary channel is moved back into it instead.
    const owned = Object.entries(state.channels).find(([, info]) => info.ownerId === member.id && info.guildId === member.guild.id);
    if (owned) {
      const existing = await member.guild.channels.fetch(owned[0]).catch(() => null);
      if (existing) {
        await member.voice.setChannel(existing).catch(() => {});
        return;
      }
      delete state.channels[owned[0]];
    }
    lastCreated.set(member.id, now());
    const channel = await member.guild.channels.create({
      name: defaultChannelName(member),
      type: ChannelType.GuildVoice,
      // Same category as the create channel, with its permissions.
      parent: createChannel.parentId ?? undefined,
      userLimit: defaultLimit,
      bitrate: createChannel.bitrate,
      reason: `Temporary voice channel for ${member.user?.username ?? member.id}`,
    });
    state.channels[channel.id] = { ownerId: member.id, guildId: member.guild.id, createdAt: now() };
    await save();
    try {
      await member.voice.setChannel(channel);
    } catch (error) {
      // They left before we could move them.
      await removeIfEmpty(channel);
      throw error;
    }
  }

  async function removeIfEmpty(channel) {
    if (!channel || !state.channels[channel.id]) return;
    if ((channel.members?.size ?? 0) > 0) return;
    delete state.channels[channel.id];
    await save();
    await channel.delete('Temporary voice channel is empty').catch(error => {
      if (error.code !== 10003) console.error(`Failed to delete voice channel ${channel.id}:`, error.message);
    });
  }

  function handleVoiceStateUpdate(oldState, newState) {
    if (oldState.channelId === newState.channelId) return;
    void serial(async () => {
      if (oldState.channelId && state.channels[oldState.channelId]) {
        await removeIfEmpty(oldState.channel ?? await oldState.guild.channels.fetch(oldState.channelId).catch(() => null));
      }
      if (newState.channel && newState.member && !newState.member.user?.bot && isCreateChannel(newState.channel)) {
        await createFor(newState.member, newState.channel);
      }
    });
  }

  // Channels left over from before a restart: delete empty ones, forget missing ones.
  async function cleanup() {
    for (const [channelId, info] of Object.entries(state.channels)) {
      const guild = client.guilds.cache.get(info.guildId);
      const channel = await guild?.channels.fetch(channelId).catch(() => null);
      if (!channel) {
        delete state.channels[channelId];
        await save();
        continue;
      }
      await removeIfEmpty(channel);
    }
  }

  async function reply(interaction, content) {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const channel = interaction.member?.voice?.channel;
    const info = channel ? state.channels[channel.id] : null;
    if (!info) {
      await reply(interaction, 'Join your temporary voice channel first. Create one by joining the create channel.');
      return;
    }
    if (subcommand === 'claim') {
      if (info.ownerId === interaction.user.id) return reply(interaction, 'It is already yours.');
      if (channel.members?.has?.(info.ownerId)) return reply(interaction, `<@${info.ownerId}> is still here, so it stays theirs.`);
      info.ownerId = interaction.user.id;
      await save();
      return reply(interaction, 'The channel is yours now.');
    }
    if (info.ownerId !== interaction.user.id) {
      await reply(interaction, `Only the owner, <@${info.ownerId}>, can change this channel.`);
      return;
    }
    if (subcommand === 'name') {
      const name = interaction.options.getString('name', true).trim();
      if (!name) return reply(interaction, 'The name cannot be empty.');
      // Discord allows two renames per channel every ten minutes.
      await channel.setName(name, `Renamed by owner ${interaction.user.id}`).catch(async error => {
        await reply(interaction, `Discord refused the rename (${error.message}). Channels can only be renamed twice every 10 minutes.`);
        throw Object.assign(error, { handled: true });
      });
      return reply(interaction, `Renamed to **${name}**.`);
    }
    if (subcommand === 'limit') {
      const limit = interaction.options.getInteger('limit', true);
      await channel.setUserLimit(limit, `Limit set by owner ${interaction.user.id}`);
      return reply(interaction, limit ? `Limit set to ${limit}.` : 'No limit now.');
    }
    if (subcommand === 'transfer') {
      const target = interaction.options.getUser('member', true);
      if (target.bot || !channel.members?.has?.(target.id)) return reply(interaction, 'They need to be in the channel.');
      info.ownerId = target.id;
      await save();
      return reply(interaction, `<@${target.id}> owns the channel now.`);
    }
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== voiceCommand.name) return;
    console.log(`Received /voice ${interaction.options.getSubcommand()}.`);
    void serial(() => handle(interaction)).catch(error => {
      if (!error?.handled) console.error('Failed to handle /voice:', error);
    });
  }

  async function initialize() {
    await registerCommands();
    await serial(cleanup);
  }

  return { initialize, handleInteraction, handleVoiceStateUpdate, cleanup, owners: () => state.channels, idle: () => queue };
}
