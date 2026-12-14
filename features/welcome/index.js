import { AttachmentBuilder, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { findFeatureChannel } from '../../lib/find-channel.js';
import { renderWelcomeCard } from './card.js';

export const WELCOME_CHANNEL_NAME = /^(welcome|v[ií]tej(te)?|uv[ií]t[aá]n[ií])/i;

export const welcomeCommand = new SlashCommandBuilder()
  .setName('welcome')
  .setDescription('Welcome card tools')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(subcommand => subcommand.setName('preview').setDescription('Show the welcome card for yourself or another member')
    .addUserOption(option => option.setName('user').setDescription('Member to preview (default: you)')));

export async function buildWelcomeMessage(member, render = renderWelcomeCard) {
  const name = member.displayName ?? member.user.globalName ?? member.user.username;
  const memberNumber = member.guild.memberCount;
  const png = await render({
    name,
    avatarUrl: member.displayAvatarURL?.({ extension: 'png', size: 256 }) ?? member.user.displayAvatarURL?.({ extension: 'png', size: 256 }),
    memberNumber,
    serverName: member.guild.name,
  }).catch(error => {
    console.error('Failed to draw the welcome card:', error);
    return null;
  });

  const content = `Vítej <@${member.id}>! Welcome to **${member.guild.name}** 🎉`;
  if (png) {
    return { content, files: [new AttachmentBuilder(png, { name: 'welcome.png' })], allowedMentions: { users: [member.id] } };
  }
  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle(`Welcome, ${name}!`)
    .setDescription(`You are member **#${memberNumber}**.`)
    .setThumbnail(member.user.displayAvatarURL?.() ?? null);
  return { content, embeds: [embed], allowedMentions: { users: [member.id] } };
}

export function createWelcomeFeature(client, { channelId = CHANNELS.welcome, render = renderWelcomeCard } = {}) {
  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Welcome command registration');
    await channel.guild.commands.create(welcomeCommand.toJSON());
  }

  async function welcomeChannel(guild) {
    if (channelId) return findFeatureChannel(guild, channelId, WELCOME_CHANNEL_NAME);
    return guild.systemChannel ?? findFeatureChannel(guild, '', WELCOME_CHANNEL_NAME);
  }

  async function handleMemberAdd(member) {
    if (member.user?.bot) return;
    try {
      const channel = await welcomeChannel(member.guild);
      if (!channel) {
        console.error('Welcome: no system channel, no channel named welcome and no CHANNELS.welcome configured.');
        return;
      }
      await channel.send(await buildWelcomeMessage(member, render));
      console.log(`Welcomed ${member.user.tag ?? member.id}.`);
    } catch (error) {
      console.error('Failed to post the welcome card:', error);
    }
  }

  async function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== welcomeCommand.name) return;
    console.log('Received /welcome preview.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const user = interaction.options.getUser('user') ?? interaction.user;
      const member = await interaction.guild.members.fetch(user.id);
      const message = await buildWelcomeMessage(member, render);
      await interaction.editReply({ ...message, allowedMentions: { parse: [] } });
    } catch (error) {
      console.error('Failed to execute /welcome preview:', error);
      await interaction.editReply({ content: 'Could not draw the welcome card.' });
    }
  }

  return {
    initialize: registerCommands,
    handleMemberAdd: member => void handleMemberAdd(member),
    handleInteraction: interaction => void handleInteraction(interaction).catch(error => {
      console.error('Failed to handle /welcome:', error);
    }),
  };
}
