import {
  ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.reaction-roles.json', import.meta.url));
// Discord allows 20 different reactions on one message.
const MAX_ROLES_PER_MENU = 20;
const UNKNOWN_MESSAGE_CODE = 10008;
const UNKNOWN_EMOJI_CODE = 10014;

export const roleMenuCommand = new SlashCommandBuilder()
  .setName('rolemenu')
  .setDescription('Reaction role menus: members react to give themselves a role')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addSubcommand(subcommand => subcommand
    .setName('create')
    .setDescription('Post a new role menu')
    .addStringOption(option => option
      .setName('title')
      .setDescription('Menu name, shown as "Role Menu: <title>"')
      .setRequired(true)
      .setMaxLength(100))
    .addStringOption(option => option
      .setName('description')
      .setDescription('Text under the title (default: "React to give yourself a role.")')
      .setMaxLength(500))
    .addChannelOption(option => option
      .setName('channel')
      .setDescription('Channel to post the menu in (defaults to this channel)')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand(subcommand => subcommand
    .setName('add')
    .setDescription('Add an emoji and role to a menu')
    .addStringOption(option => option
      .setName('message')
      .setDescription('The menu\'s message ID or link')
      .setRequired(true))
    .addStringOption(option => option
      .setName('emoji')
      .setDescription('Emoji members react with')
      .setRequired(true))
    .addRoleOption(option => option
      .setName('role')
      .setDescription('Role the emoji gives')
      .setRequired(true)))
  .addSubcommand(subcommand => subcommand
    .setName('remove')
    .setDescription('Remove an emoji from a menu')
    .addStringOption(option => option
      .setName('message')
      .setDescription('The menu\'s message ID or link')
      .setRequired(true))
    .addStringOption(option => option
      .setName('emoji')
      .setDescription('Emoji to remove')
      .setRequired(true)))
  .addSubcommand(subcommand => subcommand
    .setName('list')
    .setDescription('List the role menus in this server'));

// Accepts a message ID or a message link and returns the ID.
export function parseMessageId(value) {
  const text = String(value ?? '').trim();
  const match = /(?:^|\/)(\d{17,20})\/?$/.exec(text);
  return match ? match[1] : null;
}

// Turns what a member typed into the emoji to react with and the key that a reaction matches.
// Custom emoji look like <:name:id> or <a:name:id>; anything else is treated as a unicode emoji.
export function parseEmoji(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const custom = /^<(a?):(\w{2,32}):(\d{17,20})>$/.exec(text);
  if (custom) {
    return { key: custom[3], display: text, react: text };
  }
  if (/\s/.test(text) || text.length > 32 || /^[\w\-:.,]+$/.test(text)) return null;
  return { key: text, display: text, react: text };
}

export function reactionKey(emoji) {
  if (!emoji) return null;
  return emoji.id ?? emoji.name ?? null;
}

export function formatMenu(menu) {
  const lines = [
    `**Role Menu: ${menu.title}**`,
    menu.description || 'React to give yourself a role.',
  ];
  if (menu.roles.length) {
    lines.push('', ...menu.roles.map(entry => `${entry.emoji} : <@&${entry.roleId}>`));
  }
  return lines.join('\n');
}

function isMenu(menu) {
  return menu
    && typeof menu === 'object'
    && typeof menu.channelId === 'string'
    && typeof menu.guildId === 'string'
    && typeof menu.title === 'string'
    && Array.isArray(menu.roles)
    && menu.roles.every(entry => entry
      && typeof entry.emoji === 'string'
      && typeof entry.key === 'string'
      && typeof entry.roleId === 'string');
}

export async function createReactionRolesFeature(client, { statePath = STATE_PATH } = {}) {
  const saved = await readJsonState(statePath);
  if (saved !== null && (
    typeof saved !== 'object'
    || !saved.menus
    || typeof saved.menus !== 'object'
    || Array.isArray(saved.menus)
    || Object.values(saved.menus).some(menu => !isMenu(menu))
  )) {
    throw new Error('Saved reaction role menus must map message IDs to a channel, title and roles.');
  }
  const menus = saved?.menus ?? {};

  async function save() {
    await writeJsonState(statePath, { menus });
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Role menu command registration');
    await channel.guild.commands.create(roleMenuCommand.toJSON());
  }

  // The menu's message, or null (and the menu forgotten) when it was deleted.
  async function fetchMenuMessage(menu, messageId) {
    const channel = await client.channels.fetch(menu.channelId);
    try {
      return await channel.messages.fetch(messageId);
    } catch (error) {
      if (error.code !== UNKNOWN_MESSAGE_CODE) throw error;
      delete menus[messageId];
      await save();
      return null;
    }
  }

  async function reply(interaction, content) {
    await interaction.reply({
      content,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
  }

  function canManageRoles(interaction) {
    return interaction.user.id === interaction.guild?.ownerId
      || interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles) === true;
  }

  // Why the role can't go on a menu, or null when it can.
  async function roleProblem(interaction, role) {
    const guild = interaction.guild;
    if (role.id === guild.id) return 'You can\'t hand out @everyone.';
    if (role.managed) return `<@&${role.id}> belongs to a bot or integration and can't be given out.`;
    const me = guild.members.me ?? await guild.members.fetchMe();
    if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
      return 'I need the Manage Roles permission to give out roles.';
    }
    if (me.roles.highest.comparePositionTo(role) <= 0) {
      return `<@&${role.id}> is above my highest role. Move my role above it in Server Settings > Roles.`;
    }
    if (interaction.user.id !== guild.ownerId) {
      const member = interaction.member?.roles?.highest
        ? interaction.member
        : await guild.members.fetch(interaction.user.id);
      if (member.roles.highest.comparePositionTo(role) <= 0) {
        return `<@&${role.id}> is not below your highest role, so you can't hand it out.`;
      }
    }
    return null;
  }

  async function handleCreate(interaction) {
    const channel = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!channel?.isTextBased?.() || typeof channel.send !== 'function') {
      await reply(interaction, 'Choose a text channel for the role menu.');
      return;
    }
    const menu = {
      guildId: interaction.guildId,
      channelId: channel.id,
      title: interaction.options.getString('title', true),
      description: interaction.options.getString('description') ?? '',
      roles: [],
    };
    const message = await channel.send({ content: formatMenu(menu), allowedMentions: { parse: [] } });
    menus[message.id] = menu;
    await save();
    await reply(
      interaction,
      `Posted the role menu in <#${channel.id}> (message ID \`${message.id}\`). `
        + `Add roles with \`/rolemenu add message:${message.id} emoji:🔞 role:@role\`.`,
    );
  }

  function findMenu(interaction) {
    const messageId = parseMessageId(interaction.options.getString('message', true));
    const menu = messageId && menus[messageId];
    if (!menu || menu.guildId !== interaction.guildId) return { messageId, menu: null };
    return { messageId, menu };
  }

  async function handleAdd(interaction) {
    const { messageId, menu } = findMenu(interaction);
    if (!menu) {
      await reply(interaction, 'That is not one of my role menus. Use the message ID or link from `/rolemenu list`.');
      return;
    }
    const emoji = parseEmoji(interaction.options.getString('emoji', true));
    if (!emoji) {
      await reply(interaction, 'That doesn\'t look like an emoji. Pick one from the emoji picker.');
      return;
    }
    const role = interaction.options.getRole('role', true);
    const problem = await roleProblem(interaction, role);
    if (problem) {
      await reply(interaction, problem);
      return;
    }
    const existing = menu.roles.find(entry => entry.key === emoji.key);
    if (!existing && menu.roles.length >= MAX_ROLES_PER_MENU) {
      await reply(interaction, `A menu can have at most ${MAX_ROLES_PER_MENU} roles. Make another menu for more.`);
      return;
    }

    const message = await fetchMenuMessage(menu, messageId);
    if (!message) {
      await reply(interaction, 'That role menu\'s message was deleted. Make a new one with `/rolemenu create`.');
      return;
    }
    try {
      await message.react(emoji.react);
    } catch (error) {
      if (error.code === UNKNOWN_EMOJI_CODE || /emoji/i.test(error.message ?? '')) {
        await reply(interaction, 'I can\'t use that emoji. Custom emoji must be from a server I\'m in.');
        return;
      }
      throw error;
    }

    if (existing) {
      existing.roleId = role.id;
    } else {
      menu.roles.push({ emoji: emoji.display, key: emoji.key, roleId: role.id });
    }
    await save();
    await message.edit({ content: formatMenu(menu), allowedMentions: { parse: [] } });
    await reply(interaction, `Reacting with ${emoji.display} on that menu now gives <@&${role.id}>.`);
  }

  async function handleRemove(interaction) {
    const { messageId, menu } = findMenu(interaction);
    if (!menu) {
      await reply(interaction, 'That is not one of my role menus. Use the message ID or link from `/rolemenu list`.');
      return;
    }
    const emoji = parseEmoji(interaction.options.getString('emoji', true));
    const index = emoji ? menu.roles.findIndex(entry => entry.key === emoji.key) : -1;
    if (index === -1) {
      await reply(interaction, 'That emoji is not on this menu.');
      return;
    }
    const message = await fetchMenuMessage(menu, messageId);
    if (!message) {
      await reply(interaction, 'That role menu\'s message was deleted. Make a new one with `/rolemenu create`.');
      return;
    }
    const [removed] = menu.roles.splice(index, 1);
    await save();
    await message.edit({ content: formatMenu(menu), allowedMentions: { parse: [] } });
    const reaction = message.reactions?.cache?.find?.(other => reactionKey(other.emoji) === removed.key);
    await reaction?.remove?.().catch(error => {
      console.error('Failed to clear a removed role menu reaction:', error);
    });
    await reply(interaction, `Removed ${removed.emoji} (<@&${removed.roleId}>) from the menu. Members keep roles they already have.`);
  }

  async function handleList(interaction) {
    const entries = Object.entries(menus).filter(([, menu]) => menu.guildId === interaction.guildId);
    if (!entries.length) {
      await reply(interaction, 'There are no role menus yet. Make one with `/rolemenu create`.');
      return;
    }
    const lines = entries.map(([messageId, menu]) => {
      const link = `https://discord.com/channels/${menu.guildId}/${menu.channelId}/${messageId}`;
      const roles = menu.roles.map(entry => `${entry.emoji} <@&${entry.roleId}>`).join(', ') || 'no roles yet';
      return `**${menu.title}** · ${link} · \`${messageId}\`\n${roles}`;
    });
    await reply(interaction, lines.join('\n\n').slice(0, 2_000));
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== roleMenuCommand.name) return;
    try {
      if (!interaction.inGuild?.()) {
        await reply(interaction, 'Role menus only work in a server.');
        return;
      }
      if (!canManageRoles(interaction)) {
        await reply(interaction, 'You need the Manage Roles permission to manage role menus.');
        return;
      }
      const action = interaction.options.getSubcommand();
      if (action === 'create') await handleCreate(interaction);
      else if (action === 'add') await handleAdd(interaction);
      else if (action === 'remove') await handleRemove(interaction);
      else if (action === 'list') await handleList(interaction);
    } catch (error) {
      console.error('Failed to manage a role menu:', error);
      if (!interaction.replied && !interaction.deferred) {
        await reply(interaction, 'The role menu could not be updated. Check my permissions and try again.')
          .catch(() => {});
      }
    }
  }

  async function resolveReaction(reaction, user) {
    if (user?.bot) return null;
    const messageId = reaction.message?.id;
    const menu = messageId && menus[messageId];
    if (!menu) return null;
    if (reaction.partial) reaction = await reaction.fetch();
    const entry = menu.roles.find(other => other.key === reactionKey(reaction.emoji));
    if (!entry) return null;
    const guild = reaction.message.guild ?? await client.guilds.fetch(menu.guildId);
    const member = await guild.members.fetch(user.id);
    return { entry, member, menu };
  }

  async function handleReactionAdd(reaction, user) {
    try {
      const resolved = await resolveReaction(reaction, user);
      if (!resolved) return;
      const { entry, member, menu } = resolved;
      if (member.roles.cache.has(entry.roleId)) return;
      await member.roles.add(entry.roleId, `Role menu: ${menu.title}`);
    } catch (error) {
      console.error('Failed to give a role from a role menu:', error);
    }
  }

  async function handleReactionRemove(reaction, user) {
    try {
      const resolved = await resolveReaction(reaction, user);
      if (!resolved) return;
      const { entry, member, menu } = resolved;
      if (!member.roles.cache.has(entry.roleId)) return;
      await member.roles.remove(entry.roleId, `Role menu: ${menu.title}`);
    } catch (error) {
      console.error('Failed to remove a role from a role menu:', error);
    }
  }

  // Forgets a menu whose message was deleted.
  async function handleMessageDelete(message) {
    if (!message?.id || !menus[message.id]) return;
    delete menus[message.id];
    await save().catch(error => {
      console.error('Failed to forget a deleted role menu:', error);
    });
  }

  return {
    initialize: registerCommands,
    handleInteraction,
    handleReactionAdd,
    handleReactionRemove,
    handleMessageDelete,
    menus,
  };
}
