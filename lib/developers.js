import { MessageFlags } from 'discord.js';
import { DEVELOPER_ROLE_NAME } from './config.js';

// Members with the Developer role (matched by name, case-insensitive) can use the dev commands.
export function isDeveloper(interaction, roleName = DEVELOPER_ROLE_NAME) {
  if (typeof interaction.inCachedGuild !== 'function' || !interaction.inCachedGuild()) return false;
  return interaction.member.roles.cache.some(role => role.name.toLowerCase() === roleName.toLowerCase());
}

export function replyNotDeveloper(interaction, roleName = DEVELOPER_ROLE_NAME) {
  return interaction.reply({
    content: `You need the ${roleName} role to use this command.`,
    flags: MessageFlags.Ephemeral,
  });
}
