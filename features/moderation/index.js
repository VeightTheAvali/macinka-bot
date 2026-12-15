import { ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.moderation-warnings.json', import.meta.url));
const MAX_TIMEOUT_MS = 28 * 86_400_000;
const MAX_REASON = 400;
const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const UNIT_ALIASES = {
  s: 's', sec: 's', secs: 's', second: 's', seconds: 's',
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd',
  w: 'w', week: 'w', weeks: 'w',
};
const COLORS = { ban: 0xd0021b, kick: 0xf5a623, timeout: 0xf8e71c, warn: 0xf8e71c, undo: 0x7ed321, channel: 0x4a90e2 };

const reasonOption = option => option.setName('reason').setDescription('Why (shown in the mod log and the audit log)').setMaxLength(MAX_REASON);
const memberOption = description => option => option.setName('user').setDescription(description).setRequired(true);

export const moderationCommands = [
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption(memberOption('Member to ban'))
    .addStringOption(reasonOption)
    .addIntegerOption(option => option.setName('delete_messages').setDescription('Also delete their recent messages (default: none)').addChoices(
      { name: 'none', value: 0 },
      { name: 'last hour', value: 3_600 },
      { name: 'last 24 hours', value: 86_400 },
      { name: 'last 7 days', value: 604_800 },
    )),
  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Lift a ban')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption(option => option.setName('user').setDescription('User ID or @mention of the banned user').setRequired(true).setMaxLength(40))
    .addStringOption(reasonOption),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(memberOption('Member to kick'))
    .addStringOption(reasonOption),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Mute a member for a while (they cannot chat, react or join voice)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(memberOption('Member to time out'))
    .addStringOption(option => option.setName('duration').setDescription('e.g. 10m, 1h, 2h30m, 1d, 1w (max 28 days)').setRequired(true).setMaxLength(30))
    .addStringOption(reasonOption),
  new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription('End a member\'s timeout early')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(memberOption('Member to unmute'))
    .addStringOption(reasonOption),
  new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Give a member a warning (saved, and sent to them by DM)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(memberOption('Member to warn'))
    .addStringOption(option => reasonOption(option).setRequired(true)),
  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('Show a member\'s warnings')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(memberOption('Member to look up')),
  new SlashCommandBuilder()
    .setName('unwarn')
    .setDescription('Remove one warning, or all of a member\'s warnings')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(memberOption('Member whose warnings to remove'))
    .addIntegerOption(option => option.setName('id').setDescription('Warning number from /warnings (leave empty to remove all)').setMinValue(1)),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Bulk delete recent messages in this channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption(option => option.setName('amount').setDescription('How many messages to delete (1-100)').setRequired(true).setMinValue(1).setMaxValue(100))
    .addUserOption(option => option.setName('user').setDescription('Only delete messages from this member')),
  new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Set how often members can send messages in a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addStringOption(option => option.setName('interval').setDescription('e.g. 5s, 30s, 2m, 1h (max 6h), or off').setRequired(true).setMaxLength(20))
    .addChannelOption(option => option.setName('channel').setDescription('Channel (default: this one)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum)),
  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Stop everyone without a special role from sending messages in a channel')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(option => option.setName('channel').setDescription('Channel (default: this one)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum))
    .addStringOption(reasonOption),
  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Let everyone send messages in a locked channel again')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(option => option.setName('channel').setDescription('Channel (default: this one)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum))
    .addStringOption(reasonOption),
];

const COMMAND_NAMES = new Set(moderationCommands.map(command => command.name));

// "1h30m", "2 hours", "90" (minutes) -> milliseconds; null when it cannot be read.
export function parseDuration(text, defaultUnit = 'm') {
  const input = String(text ?? '').trim().toLowerCase().replace(/,/g, '.');
  if (!input) return null;
  if (/^\d+(\.\d+)?$/.test(input)) return Math.round(Number(input) * UNIT_MS[defaultUnit]);
  const pattern = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let total = 0;
  let consumed = '';
  for (const match of input.matchAll(pattern)) {
    const unit = UNIT_ALIASES[match[2]];
    if (!unit) return null;
    total += Number(match[1]) * UNIT_MS[unit];
    consumed += match[0];
  }
  if (!consumed || consumed.replace(/\s/g, '') !== input.replace(/\s/g, '')) return null;
  return Math.round(total);
}

export function formatDuration(ms) {
  const parts = [];
  let rest = Math.round(ms / 1000);
  for (const [unit, size] of [['d', 86_400], ['h', 3_600], ['m', 60], ['s', 1]]) {
    if (rest >= size) {
      parts.push(`${Math.floor(rest / size)}${unit}`);
      rest %= size;
    }
  }
  return parts.join(' ') || '0s';
}

// Returns why `moderator` may not act on `target`, or null when they may.
// `target` is the GuildMember (null when the user is not in the server).
export function checkHierarchy({ action, moderator, target, me, ownerId }) {
  if (!target) return null;
  if (target.id === moderator.id) return `You can't ${action} yourself.`;
  if (target.id === me.id) return `I can't ${action} myself.`;
  if (target.id === ownerId) return `You can't ${action} the server owner.`;
  if (moderator.id !== ownerId && target.roles.highest.position >= moderator.roles.highest.position) {
    return `<@${target.id}> has a role as high as or higher than yours, so you can't ${action} them.`;
  }
  if (action !== 'warn' && target.roles.highest.position >= me.roles.highest.position) {
    return `<@${target.id}>'s highest role is not below mine. Move my role above theirs in Server Settings > Roles.`;
  }
  return null;
}

function parseUserId(text) {
  return String(text ?? '').match(/\d{17,20}/)?.[0] ?? null;
}

function auditReason(interaction, reason) {
  return `${interaction.user.username}: ${reason || 'no reason given'}`.slice(0, 512);
}

const stamp = (at, style) => `<t:${Math.floor(at / 1000)}:${style}>`;

export async function createModerationFeature(client, {
  statePath = STATE_PATH,
  modLogChannelId = CHANNELS.modLog,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = { nextId: saved.nextId || 1, warnings: Array.isArray(saved.warnings) ? saved.warnings : [] };

  async function save() {
    await writeJsonState(statePath, state);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Moderation command registration');
    for (const command of moderationCommands) {
      await channel.guild.commands.create(command.toJSON());
    }
  }

  async function addWarning({ guildId, userId, moderatorId, reason }) {
    const warning = { id: state.nextId, guildId, userId, moderatorId, reason, createdAt: now() };
    state.nextId += 1;
    state.warnings.push(warning);
    await save();
    return warning;
  }

  function listWarnings(guildId, userId) {
    return state.warnings.filter(warning => warning.guildId === guildId && warning.userId === userId);
  }

  // Removes one warning by id, or every warning of the user when id is missing. Returns what was removed.
  async function removeWarnings(guildId, userId, id) {
    const removed = listWarnings(guildId, userId).filter(warning => id == null || warning.id === id);
    if (removed.length) {
      state.warnings = state.warnings.filter(warning => !removed.includes(warning));
      await save();
    }
    return removed;
  }

  async function findModLogChannel(guild) {
    if (modLogChannelId) {
      return client.channels.fetch(modLogChannelId).catch(error => {
        console.error(`Mod log channel ${modLogChannelId} is not available:`, error.message);
        return null;
      });
    }
    return guild.channels.cache.find(channel => channel.isTextBased?.() && /^mod[-_]?logs?$/i.test(channel.name)) ?? null;
  }

  async function modLog(interaction, { action, color, target, reason, fields = [] }) {
    try {
      const channel = await findModLogChannel(interaction.guild);
      if (!channel?.isTextBased?.() || typeof channel.send !== 'function') return;
      const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(action)
        .addFields(
          ...(target ? [{ name: 'User', value: `<@${target.id}> (${target.username ?? target.id})`, inline: true }] : []),
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          ...fields,
          { name: 'Reason', value: reason || 'No reason given' },
        )
        .setTimestamp(new Date(now()));
      await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    } catch (error) {
      console.error('Failed to write to the mod log:', error);
    }
  }

  async function dmUser(user, text) {
    try {
      await user.send(text);
      return true;
    } catch {
      return false;
    }
  }

  function reply(interaction, content) {
    const payload = { content, allowedMentions: { parse: [] } };
    if (interaction.deferred || interaction.replied) return interaction.editReply(payload);
    return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
  }

  function hierarchyError(interaction, action, target) {
    return checkHierarchy({
      action,
      moderator: interaction.member,
      target,
      me: interaction.guild.members.me,
      ownerId: interaction.guild.ownerId,
    });
  }

  async function handleBan(interaction) {
    const user = interaction.options.getUser('user', true);
    const member = interaction.options.getMember('user');
    const reason = interaction.options.getString('reason');
    const deleteMessageSeconds = interaction.options.getInteger('delete_messages') ?? 0;
    const problem = hierarchyError(interaction, 'ban', member);
    if (problem) return reply(interaction, problem);
    if (user.id === interaction.user.id) return reply(interaction, "You can't ban yourself.");

    // DM first: after the ban the bot no longer shares a server with them.
    const dmSent = member ? await dmUser(user, `You were banned from **${interaction.guild.name}**.${reason ? `\nReason: ${reason}` : ''}`) : false;
    await interaction.guild.members.ban(user.id, { reason: auditReason(interaction, reason), deleteMessageSeconds });
    await modLog(interaction, { action: 'Member banned', color: COLORS.ban, target: user, reason });
    return reply(interaction, `Banned <@${user.id}>.${member && !dmSent ? ' (Could not DM them.)' : ''}`);
  }

  async function handleUnban(interaction) {
    const userId = parseUserId(interaction.options.getString('user', true));
    const reason = interaction.options.getString('reason');
    if (!userId) return reply(interaction, 'Give the user ID (right-click the user > Copy User ID) or mention.');
    let ban;
    try {
      ban = await interaction.guild.bans.fetch(userId);
    } catch {
      return reply(interaction, `<@${userId}> is not banned.`);
    }
    await interaction.guild.members.unban(userId, auditReason(interaction, reason));
    await modLog(interaction, { action: 'Member unbanned', color: COLORS.undo, target: ban.user, reason });
    return reply(interaction, `Unbanned <@${userId}>.`);
  }

  async function handleKick(interaction) {
    const member = interaction.options.getMember('user');
    const reason = interaction.options.getString('reason');
    if (!member) return reply(interaction, 'That user is not in the server.');
    const problem = hierarchyError(interaction, 'kick', member);
    if (problem) return reply(interaction, problem);

    const dmSent = await dmUser(member.user, `You were kicked from **${interaction.guild.name}**.${reason ? `\nReason: ${reason}` : ''}`);
    await member.kick(auditReason(interaction, reason));
    await modLog(interaction, { action: 'Member kicked', color: COLORS.kick, target: member.user, reason });
    return reply(interaction, `Kicked <@${member.id}>.${dmSent ? '' : ' (Could not DM them.)'}`);
  }

  async function handleTimeout(interaction) {
    const member = interaction.options.getMember('user');
    const durationText = interaction.options.getString('duration', true);
    const reason = interaction.options.getString('reason');
    if (!member) return reply(interaction, 'That user is not in the server.');
    const duration = parseDuration(durationText);
    if (!duration || duration < 1_000) return reply(interaction, `I don't understand the duration \`${durationText}\`. Try \`10m\`, \`1h\`, \`2h30m\` or \`1d\`.`);
    if (duration > MAX_TIMEOUT_MS) return reply(interaction, 'Discord allows timeouts of at most 28 days.');
    const problem = hierarchyError(interaction, 'time out', member);
    if (problem) return reply(interaction, problem);
    if (member.permissions?.has(PermissionFlagsBits.Administrator)) return reply(interaction, 'Administrators can\'t be timed out.');

    await member.timeout(duration, auditReason(interaction, reason));
    const until = now() + duration;
    const dmSent = await dmUser(member.user, `You were timed out in **${interaction.guild.name}** until ${stamp(until, 'f')}.${reason ? `\nReason: ${reason}` : ''}`);
    await modLog(interaction, {
      action: 'Member timed out', color: COLORS.timeout, target: member.user, reason,
      fields: [{ name: 'Duration', value: `${formatDuration(duration)} (ends ${stamp(until, 'R')})`, inline: true }],
    });
    return reply(interaction, `Timed out <@${member.id}> for ${formatDuration(duration)}, until ${stamp(until, 'f')}.${dmSent ? '' : ' (Could not DM them.)'}`);
  }

  async function handleUntimeout(interaction) {
    const member = interaction.options.getMember('user');
    const reason = interaction.options.getString('reason');
    if (!member) return reply(interaction, 'That user is not in the server.');
    if (!member.communicationDisabledUntilTimestamp || member.communicationDisabledUntilTimestamp <= now()) {
      return reply(interaction, `<@${member.id}> is not timed out.`);
    }
    const problem = hierarchyError(interaction, 'remove the timeout of', member);
    if (problem) return reply(interaction, problem);
    await member.timeout(null, auditReason(interaction, reason));
    await modLog(interaction, { action: 'Timeout removed', color: COLORS.undo, target: member.user, reason });
    return reply(interaction, `Removed the timeout from <@${member.id}>.`);
  }

  async function handleWarn(interaction) {
    const user = interaction.options.getUser('user', true);
    const member = interaction.options.getMember('user');
    const reason = interaction.options.getString('reason', true);
    if (user.bot) return reply(interaction, 'Bots can\'t be warned.');
    const problem = hierarchyError(interaction, 'warn', member);
    if (problem) return reply(interaction, problem);

    const warning = await addWarning({ guildId: interaction.guildId, userId: user.id, moderatorId: interaction.user.id, reason });
    const total = listWarnings(interaction.guildId, user.id).length;
    const dmSent = await dmUser(user, `You received a warning in **${interaction.guild.name}**.\nReason: ${reason}\nThis is warning number ${total}.`);
    await modLog(interaction, {
      action: 'Member warned', color: COLORS.warn, target: user, reason,
      fields: [{ name: 'Warnings', value: `#${warning.id}, ${total} in total`, inline: true }],
    });
    return reply(interaction, `Warned <@${user.id}> (warning #${warning.id}, ${total} in total).${dmSent ? '' : ' (Could not DM them.)'}`);
  }

  async function handleWarnings(interaction) {
    const user = interaction.options.getUser('user', true);
    const warnings = listWarnings(interaction.guildId, user.id);
    if (!warnings.length) return reply(interaction, `<@${user.id}> has no warnings.`);
    const shown = warnings.slice(-15).reverse();
    const embed = new EmbedBuilder()
      .setColor(COLORS.warn)
      .setTitle(`Warnings for ${user.username}`)
      .setDescription(shown.map(warning => `**#${warning.id}** ${stamp(warning.createdAt, 'd')} by <@${warning.moderatorId}>\n${warning.reason}`).join('\n\n').slice(0, 4000))
      .setFooter({ text: `${warnings.length} warning${warnings.length === 1 ? '' : 's'}${warnings.length > shown.length ? `, newest ${shown.length} shown` : ''}` });
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }

  async function handleUnwarn(interaction) {
    const user = interaction.options.getUser('user', true);
    const id = interaction.options.getInteger('id');
    const removed = await removeWarnings(interaction.guildId, user.id, id ?? undefined);
    if (!removed.length) {
      return reply(interaction, id ? `<@${user.id}> has no warning #${id}. See \`/warnings\`.` : `<@${user.id}> has no warnings.`);
    }
    const what = id ? `warning #${id}` : `all ${removed.length} warning${removed.length === 1 ? '' : 's'}`;
    await modLog(interaction, { action: 'Warnings removed', color: COLORS.undo, target: user, reason: `Removed ${what}.` });
    return reply(interaction, `Removed ${what} from <@${user.id}>.`);
  }

  async function handlePurge(interaction) {
    const amount = interaction.options.getInteger('amount', true);
    const user = interaction.options.getUser('user');
    const channel = interaction.channel;
    if (!channel || typeof channel.bulkDelete !== 'function') return reply(interaction, 'I can only purge messages in a text channel.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const fetched = await channel.messages.fetch({ limit: 100 });
    const targets = [...fetched.values()]
      .filter(message => !message.pinned && (!user || message.author.id === user.id))
      .slice(0, amount);
    if (!targets.length) return reply(interaction, 'No messages to delete.');
    // `true` skips messages older than 14 days, which Discord can't bulk delete.
    const deleted = await channel.bulkDelete(targets, true);
    const skipped = targets.length - deleted.size;
    await modLog(interaction, {
      action: 'Messages purged', color: COLORS.channel, target: user, reason: null,
      fields: [
        { name: 'Channel', value: `<#${channel.id}>`, inline: true },
        { name: 'Deleted', value: String(deleted.size), inline: true },
      ],
    });
    return reply(interaction, `Deleted ${deleted.size} message${deleted.size === 1 ? '' : 's'}${user ? ` from <@${user.id}>` : ''}.${skipped ? ` Skipped ${skipped} older than 14 days.` : ''}`);
  }

  async function handleSlowmode(interaction) {
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    const intervalText = interaction.options.getString('interval', true);
    const seconds = /^(off|0|none)$/i.test(intervalText.trim()) ? 0 : Math.round((parseDuration(intervalText, 's') ?? -1) / 1000);
    if (seconds < 0) return reply(interaction, `I don't understand \`${intervalText}\`. Try \`5s\`, \`30s\`, \`2m\`, \`1h\` or \`off\`.`);
    if (seconds > 21_600) return reply(interaction, 'Slowmode can be at most 6 hours.');
    await channel.setRateLimitPerUser(seconds, auditReason(interaction, null));
    const text = seconds ? `one message every ${formatDuration(seconds * 1000)}` : 'off';
    await modLog(interaction, {
      action: 'Slowmode changed', color: COLORS.channel, reason: null,
      fields: [{ name: 'Channel', value: `<#${channel.id}>`, inline: true }, { name: 'Slowmode', value: text, inline: true }],
    });
    return reply(interaction, `Slowmode in <#${channel.id}> is now ${text}.`);
  }

  async function handleLock(interaction, locked) {
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    const reason = interaction.options.getString('reason');
    const everyone = interaction.guild.roles.everyone;
    const value = locked ? false : null;
    await channel.permissionOverwrites.edit(everyone, {
      SendMessages: value,
      SendMessagesInThreads: value,
      CreatePublicThreads: value,
      AddReactions: value,
    }, { reason: auditReason(interaction, reason) });
    await modLog(interaction, {
      action: locked ? 'Channel locked' : 'Channel unlocked', color: locked ? COLORS.ban : COLORS.undo, reason,
      fields: [{ name: 'Channel', value: `<#${channel.id}>`, inline: true }],
    });
    if (locked && channel.id !== interaction.channelId && typeof channel.send === 'function') {
      await channel.send(`🔒 This channel is locked.${reason ? ` Reason: ${reason}` : ''}`).catch(() => {});
    }
    return reply(interaction, `${locked ? 'Locked' : 'Unlocked'} <#${channel.id}>.`);
  }

  const handlers = {
    ban: handleBan,
    unban: handleUnban,
    kick: handleKick,
    timeout: handleTimeout,
    untimeout: handleUntimeout,
    warn: handleWarn,
    warnings: handleWarnings,
    unwarn: handleUnwarn,
    purge: handlePurge,
    slowmode: handleSlowmode,
    lock: interaction => handleLock(interaction, true),
    unlock: interaction => handleLock(interaction, false),
  };

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || !COMMAND_NAMES.has(interaction.commandName)) return;
    if (!interaction.inGuild?.()) return;
    console.log(`Received /${interaction.commandName}.`);
    try {
      await handlers[interaction.commandName](interaction);
    } catch (error) {
      console.error(`Failed to handle /${interaction.commandName}:`, error);
      const missing = error?.code === 50013 ? 'I am missing a permission for that (or my role is too low).' : `That failed: ${error.message}`;
      await reply(interaction, missing).catch(() => {});
    }
  }

  return { initialize: registerCommands, handleInteraction, addWarning, listWarnings, removeWarnings };
}
