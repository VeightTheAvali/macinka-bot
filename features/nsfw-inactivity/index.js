import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANNELS, COMMANDS, NSFW_INACTIVE_DAYS, NSFW_WARN_DAYS, ROLE_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { findFeatureChannel } from '../../lib/find-channel.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';

const STATE_PATH = fileURLToPath(new URL('../../.nsfw-activity.json', import.meta.url));
// Plain-text history of warnings and removals, one line each, for reading on the host.
const LOG_PATH = fileURLToPath(new URL('../../logs/nsfw-inactivity.log', import.meta.url));
// Removals kept in the state for /nsfw-activity history.
const MAX_SAVED_REMOVALS = 500;
const HISTORY_SHOWN = 15;
const DAY_MS = 86_400_000;
const CHECK_INTERVAL_MS = 60 * 60_000;
// Activity is kept in memory and saved at most this often, so chat doesn't cause a write per message.
const SAVE_INTERVAL_MS = 5 * 60_000;
// Used when ROLE_IDS.nsfw is empty.
// Exact match, so "Top Gooner" is not picked up.
const NSFW_ROLE_NAME = /^gooner$/i;

export const nsfwActivityCommand = new SlashCommandBuilder()
  .setName('nsfw-activity')
  .setDescription('NSFW role inactivity removal')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addSubcommand(subcommand => subcommand.setName('exempt').setDescription('Never remove NSFW roles from this member for inactivity')
    .addUserOption(option => option.setName('member').setDescription('Member').setRequired(true)))
  .addSubcommand(subcommand => subcommand.setName('unexempt').setDescription('Remove an inactivity exemption')
    .addUserOption(option => option.setName('member').setDescription('Member').setRequired(true)))
  .addSubcommand(subcommand => subcommand.setName('check').setDescription("Show a member's last activity")
    .addUserOption(option => option.setName('member').setDescription('Member').setRequired(true)))
  .addSubcommand(subcommand => subcommand.setName('exemptions').setDescription('List exempt members'))
  .addSubcommand(subcommand => subcommand.setName('history').setDescription('Show who recently lost NSFW roles for inactivity')
    .addUserOption(option => option.setName('member').setDescription('Only show this member')));

const key = (guildId, userId) => `${guildId}:${userId}`;
const stamp = (at, style) => `<t:${Math.floor(at / 1000)}:${style}>`;

function localTime(at) {
  const { date, time } = getLocalDateTime(at);
  return `${date} ${time}`;
}

function userLabel(member) {
  const user = member.user ?? {};
  const name = user.tag && !user.tag.endsWith('#0') ? user.tag : user.username;
  const display = member.displayName ?? user.globalName;
  if (!name) return member.id;
  return display && display !== name ? `${display} (@${name})` : `@${name}`;
}

// One line of the inactivity log file.
export function formatLogLine({ at, action, guildName, userId, userName, roles, lastActive, inactiveDays, removeAt }) {
  const parts = [localTime(at), action.toUpperCase().padEnd(7), `${userName} [${userId}]`, `roles: ${roles.join(', ')}`];
  if (action === 'removed') parts.push(`inactive ${inactiveDays} days`);
  parts.push(`last active: ${lastActive ? localTime(lastActive) : 'unknown'}`);
  if (removeAt) parts.push(`removal due: ${localTime(removeAt)}`);
  parts.push(`server: ${guildName}`);
  return parts.join(' | ');
}

// What to do with one role holder: 'remove', 'warn' or null.
export function inactivityAction({ lastActive, warnedAt, now, inactiveDays, warnDays }) {
  const idle = now - lastActive;
  if (idle >= inactiveDays * DAY_MS) return 'remove';
  if (warnDays > 0 && !warnedAt && idle >= (inactiveDays - warnDays) * DAY_MS) return 'warn';
  return null;
}

export async function createNsfwInactivityFeature(client, {
  statePath = STATE_PATH,
  nsfwRoleId = ROLE_IDS.nsfw,
  irlRoleId = ROLE_IDS.restrictedAccess,
  // Removals are announced in the dev channel.
  devChannelId = CHANNELS.adminAlerts,
  logPath = LOG_PATH,
  inactiveDays = NSFW_INACTIVE_DAYS,
  warnDays = NSFW_WARN_DAYS,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = {
    lastActive: saved.lastActive && typeof saved.lastActive === 'object' ? saved.lastActive : {},
    warned: saved.warned && typeof saved.warned === 'object' ? saved.warned : {},
    exempt: Array.isArray(saved.exempt) ? saved.exempt : [],
    removals: Array.isArray(saved.removals) ? saved.removals : [],
  };
  let dirty = false;
  let checking = false;

  async function save() {
    dirty = false;
    await writeJsonState(statePath, state);
  }

  async function flush() {
    if (dirty) await save();
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'NSFW activity command registration');
    await channel.guild.commands.create(nsfwActivityCommand.toJSON());
  }

  function recordActivity(guildId, user) {
    if (!guildId || !user || user.bot) return;
    const id = key(guildId, user.id);
    state.lastActive[id] = now();
    if (state.warned[id]) delete state.warned[id];
    dirty = true;
  }

  function handleMessageCreate(message) {
    recordActivity(message.guildId ?? message.guild?.id, message.author);
  }

  function handleReactionAdd(reaction, user) {
    recordActivity(reaction.message?.guildId ?? reaction.message?.guild?.id, user);
  }

  function handleVoiceStateUpdate(oldState, newState) {
    if (!newState.channelId || newState.channelId === oldState.channelId) return;
    recordActivity(newState.guild?.id, newState.member?.user);
  }

  function nsfwRoles(guild) {
    const roles = [];
    const regular = nsfwRoleId
      ? guild.roles.cache.get(nsfwRoleId)
      : guild.roles.cache.find(role => NSFW_ROLE_NAME.test(role.name));
    if (regular) roles.push({ role: regular, irl: false });
    const irl = irlRoleId ? guild.roles.cache.get(irlRoleId) : null;
    if (irl) roles.push({ role: irl, irl: true });
    return roles;
  }

  function howToGetBack(removed) {
    const lines = [];
    const regular = removed.find(item => !item.irl);
    if (regular) lines.push(`• Pick the **${regular.role.name}** role again in the roles channel whenever you want it back.`);
    if (removed.some(item => item.irl)) lines.push(`• For the IRL role, request it again with \`/${COMMANDS.restrictedAccess} request\`; a moderator has to approve it again.`);
    return lines.join('\n');
  }

  async function devLog(guild, payload) {
    const channel = devChannelId
      ? await findFeatureChannel(guild, devChannelId, /^$/).catch(() => null)
      : null;
    if (!channel?.send) {
      console.error(`NSFW inactivity: dev channel ${devChannelId || '(not set)'} is not available, removal was not announced.`);
      return;
    }
    await channel.send({ ...payload, allowedMentions: { parse: [] } }).catch(error => {
      console.error('Could not announce NSFW role removal:', error.message);
    });
  }

  async function writeLog(entry) {
    try {
      await mkdir(dirname(logPath), { recursive: true });
      await appendFile(logPath, `${formatLogLine(entry)}\n`);
    } catch (error) {
      console.error('Could not write the NSFW inactivity log file:', error.message);
    }
  }

  function removalEmbed(member, removal) {
    return new EmbedBuilder()
      .setColor(0x9b59b6)
      .setTitle('🔞 NSFW role removed for inactivity')
      .setThumbnail(member.user?.displayAvatarURL?.() ?? null)
      .addFields(
        { name: 'Member', value: `<@${member.id}>\n${removal.userName}\n\`${member.id}\``, inline: true },
        { name: 'Removed', value: removal.roles.map(name => `**${name}**`).join('\n'), inline: true },
        { name: 'Last active', value: removal.lastActive ? `${stamp(removal.lastActive, 'F')}\n(${stamp(removal.lastActive, 'R')})` : 'unknown', inline: true },
      )
      .setFooter({ text: `No messages, reactions or voice for ${removal.inactiveDays} days` })
      .setTimestamp(removal.at);
  }

  async function dm(member, content) {
    await member.send({ content, allowedMentions: { parse: [] } }).catch(error => {
      console.error(`Could not DM ${member.id} about NSFW inactivity:`, error.message);
    });
  }

  async function checkGuild(guild) {
    const roles = nsfwRoles(guild);
    if (!roles.length) return;
    const members = await guild.members.fetch();
    const current = now();
    for (const member of members.values()) {
      if (member.user?.bot || state.exempt.includes(key(guild.id, member.id))) continue;
      const held = roles.filter(({ role }) => member.roles.cache.has(role.id));
      if (!held.length) continue;
      const id = key(guild.id, member.id);
      // No history (new holder, or the first run): start counting from now instead of removing.
      if (!state.lastActive[id]) {
        state.lastActive[id] = current;
        dirty = true;
        continue;
      }
      const action = inactivityAction({ lastActive: state.lastActive[id], warnedAt: state.warned[id], now: current, inactiveDays, warnDays });
      if (action === 'warn') {
        state.warned[id] = current;
        dirty = true;
        const removeAt = state.lastActive[id] + inactiveDays * DAY_MS;
        await writeLog({
          at: current, action: 'warned', guildName: guild.name, userId: member.id, userName: userLabel(member),
          roles: held.map(({ role }) => role.name), lastActive: state.lastActive[id], removeAt,
        });
        await dm(member, `Heads up: you haven't been active in **${guild.name}** for a while, so your NSFW role${held.length > 1 ? 's' : ''} will be removed ${stamp(removeAt, 'R')}. Send a message, react or hop in voice to keep ${held.length > 1 ? 'them' : 'it'}.`);
      } else if (action === 'remove') {
        try {
          await member.roles.remove(held.map(({ role }) => role.id), `Inactive for ${inactiveDays} days`);
        } catch (error) {
          console.error(`Failed to remove NSFW roles from ${member.id}:`, error.message);
          continue;
        }
        const removal = {
          at: current,
          guildId: guild.id,
          userId: member.id,
          userName: userLabel(member),
          roles: held.map(({ role }) => role.name),
          lastActive: state.lastActive[id],
          inactiveDays,
        };
        state.removals.push(removal);
        if (state.removals.length > MAX_SAVED_REMOVALS) state.removals.splice(0, state.removals.length - MAX_SAVED_REMOVALS);
        delete state.warned[id];
        delete state.lastActive[id];
        dirty = true;
        console.log(`Removed NSFW roles (${removal.roles.join(', ')}) from ${removal.userName} [${member.id}] for inactivity.`);
        const names = removal.roles.join(', ');
        await writeLog({ ...removal, action: 'removed', guildName: guild.name });
        await dm(member, `Your **${names}** role${held.length > 1 ? 's were' : ' was'} removed in **${guild.name}** because you were inactive for ${inactiveDays} days.\n${howToGetBack(held)}`);
        await devLog(guild, { embeds: [removalEmbed(member, removal)] });
      }
    }
  }

  async function check() {
    if (checking) return;
    checking = true;
    try {
      for (const guild of client.guilds.cache.values()) {
        await checkGuild(guild).catch(error => {
          console.error(`Failed to check NSFW inactivity in ${guild.id}:`, error);
        });
      }
      await flush();
    } finally {
      checking = false;
    }
  }

  async function replyHistory(interaction) {
    const filterUser = interaction.options.getUser('member');
    const removals = state.removals
      .filter(item => item.guildId === interaction.guildId && (!filterUser || item.userId === filterUser.id))
      .slice(-HISTORY_SHOWN)
      .reverse();
    const lines = removals.map(item => (
      `${stamp(item.at, 'd')} <@${item.userId}> (${item.userName}) lost **${item.roles.join(', ')}**`
    ));
    const embed = new EmbedBuilder()
      .setColor(0x9b59b6)
      .setTitle(filterUser ? 'NSFW inactivity removals for this member' : 'Recent NSFW inactivity removals')
      .setDescription(lines.length ? lines.join('\n') : 'Nobody has lost an NSFW role for inactivity yet.')
      .setFooter({ text: 'Full history: logs/nsfw-inactivity.log on the bot host' });
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'history') {
      await replyHistory(interaction);
      return;
    }
    if (subcommand === 'exemptions') {
      const ids = state.exempt.filter(id => id.startsWith(`${interaction.guildId}:`)).map(id => `<@${id.split(':')[1]}>`);
      await interaction.reply({ content: ids.length ? `Exempt: ${ids.join(', ')}` : 'Nobody is exempt.', flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    const user = interaction.options.getUser('member', true);
    const id = key(interaction.guildId, user.id);
    if (subcommand === 'exempt') {
      if (!state.exempt.includes(id)) state.exempt.push(id);
      await save();
      await interaction.reply({ content: `<@${user.id}> will keep NSFW roles regardless of activity.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    } else if (subcommand === 'unexempt') {
      state.exempt = state.exempt.filter(item => item !== id);
      await save();
      await interaction.reply({ content: `<@${user.id}> is no longer exempt.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    } else if (subcommand === 'check') {
      const last = state.lastActive[id];
      const embed = new EmbedBuilder()
        .setColor(0x9b59b6)
        .setTitle('NSFW activity')
        .setDescription([
          `<@${user.id}>`,
          `Last active: ${last ? `${stamp(last, 'F')} (${stamp(last, 'R')})` : 'not tracked yet'}`,
          last ? `Roles removed: ${stamp(last + inactiveDays * DAY_MS, 'R')} if still inactive` : '',
          state.exempt.includes(id) ? 'Exempt from removal.' : '',
        ].filter(Boolean).join('\n'));
      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== nsfwActivityCommand.name) return;
    console.log(`Received /nsfw-activity ${interaction.options.getSubcommand()}.`);
    void handle(interaction).catch(error => console.error('Failed to handle /nsfw-activity:', error));
  }

  function initialize() {
    void check().catch(error => console.error('Failed to check NSFW inactivity:', error));
    setInterval(() => {
      void check().catch(error => console.error('Failed to check NSFW inactivity:', error));
    }, CHECK_INTERVAL_MS).unref();
    setInterval(() => {
      void flush().catch(error => console.error('Failed to save NSFW activity:', error));
    }, SAVE_INTERVAL_MS).unref();
    return registerCommands();
  }

  return {
    initialize, handleInteraction, handleMessageCreate, handleReactionAdd, handleVoiceStateUpdate, check, flush,
  };
}
