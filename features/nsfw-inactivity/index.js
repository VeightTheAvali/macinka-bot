import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, COMMANDS, NSFW_INACTIVE_DAYS, NSFW_WARN_DAYS, ROLE_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { findFeatureChannel } from '../../lib/find-channel.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.nsfw-activity.json', import.meta.url));
const DAY_MS = 86_400_000;
const CHECK_INTERVAL_MS = 60 * 60_000;
// Activity is kept in memory and saved at most this often, so chat doesn't cause a write per message.
const SAVE_INTERVAL_MS = 5 * 60_000;
const MOD_LOG_NAME = /mod-?log/i;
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
  .addSubcommand(subcommand => subcommand.setName('exemptions').setDescription('List exempt members'));

const key = (guildId, userId) => `${guildId}:${userId}`;
const stamp = (at, style) => `<t:${Math.floor(at / 1000)}:${style}>`;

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
  modLogChannelId = CHANNELS.modLog,
  inactiveDays = NSFW_INACTIVE_DAYS,
  warnDays = NSFW_WARN_DAYS,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = {
    lastActive: saved.lastActive && typeof saved.lastActive === 'object' ? saved.lastActive : {},
    warned: saved.warned && typeof saved.warned === 'object' ? saved.warned : {},
    exempt: Array.isArray(saved.exempt) ? saved.exempt : [],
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

  async function modLog(guild, text) {
    const channel = await findFeatureChannel(guild, modLogChannelId, MOD_LOG_NAME).catch(() => null);
    await channel?.send?.({ content: text, allowedMentions: { parse: [] } }).catch(error => {
      console.error('Could not log NSFW role removal:', error.message);
    });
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
        await dm(member, `Heads up: you haven't been active in **${guild.name}** for a while, so your NSFW role${held.length > 1 ? 's' : ''} will be removed ${stamp(removeAt, 'R')}. Send a message, react or hop in voice to keep ${held.length > 1 ? 'them' : 'it'}.`);
      } else if (action === 'remove') {
        try {
          await member.roles.remove(held.map(({ role }) => role.id), `Inactive for ${inactiveDays} days`);
        } catch (error) {
          console.error(`Failed to remove NSFW roles from ${member.id}:`, error.message);
          continue;
        }
        delete state.warned[id];
        delete state.lastActive[id];
        dirty = true;
        const names = held.map(({ role }) => role.name).join(', ');
        await dm(member, `Your **${names}** role${held.length > 1 ? 's were' : ' was'} removed in **${guild.name}** because you were inactive for ${inactiveDays} days.\n${howToGetBack(held)}`);
        await modLog(guild, `🔞 Removed **${names}** from <@${member.id}> after ${inactiveDays} days of inactivity.`);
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

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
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
