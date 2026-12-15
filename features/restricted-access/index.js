import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, COMMANDS, ROLE_IDS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = fileURLToPath(new URL('../../.restricted-access-requests.json', import.meta.url));
const COLOR = 0x9b59b6;

export const restrictedAccessCommand = new SlashCommandBuilder()
  .setName(COMMANDS.restrictedAccess)
  .setDescription('Request access to a restricted channel')
  .addSubcommand(subcommand => subcommand
    .setName('request')
    .setDescription('Ask a moderator for restricted channel access'));

function requestEmbed(request) {
  const embed = new EmbedBuilder()
    .setColor(request.status === 'pending' ? COLOR : request.status === 'approved' ? 0x2ecc71 : 0xe74c3c)
    .setTitle(request.status === 'pending' ? 'Restricted channel access request' : `Restricted access request ${request.status}`)
    .addFields(
      { name: 'Member', value: `<@${request.userId}> (${request.userId})` },
      { name: 'Requested', value: `<t:${Math.floor(request.requestedAt / 1000)}:F>` },
    )
    .setTimestamp(new Date(request.requestedAt));
  if (request.reviewedAt) {
    embed.addFields(
      { name: request.status === 'approved' ? 'Approved by' : 'Denied by', value: `<@${request.reviewedBy}>` },
      { name: 'Decision time', value: `<t:${Math.floor(request.reviewedAt / 1000)}:F>` },
    );
  }
  return embed;
}

function reviewButtons(requestId) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`restricted-access:approve:${requestId}`)
      .setLabel('Approve')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`restricted-access:deny:${requestId}`)
      .setLabel('Deny')
      .setStyle(ButtonStyle.Danger),
  )];
}

export async function createRestrictedAccessFeature(client, {
  statePath = STATE_PATH,
  requestChannelId = CHANNELS.restrictedAccessRequests,
  gatedChannelIds = [CHANNELS.restrictedAccess],
  roleId = ROLE_IDS.restrictedAccess,
  moderatorRoleId = ROLE_IDS.restrictedAccessModerators,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath);
  const requests = saved?.requests && typeof saved.requests === 'object' && !Array.isArray(saved.requests)
    ? saved.requests
    : {};
  const reviewing = new Set();

  async function save() {
    await writeJsonState(statePath, { requests });
  }

  async function respond(interaction, payload) {
    if (interaction.deferred) return interaction.editReply(payload);
    if (interaction.replied) return interaction.followUp(payload);
    return interaction.reply(payload);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Restricted access command registration');
    await channel.guild.commands.create(restrictedAccessCommand.toJSON());
  }

  async function configureChannelAccess(guild) {
    const role = await guild.roles.fetch(roleId);
    if (!role) throw new Error(`Restricted access role ${roleId} was not found.`);
    const moderatorRole = await guild.roles.fetch(moderatorRoleId);
    if (!moderatorRole) throw new Error(`Restricted access moderator role ${moderatorRoleId} was not found.`);

    for (const channelId of gatedChannelIds) {
      const channel = await client.channels.fetch(channelId);
      if (!channel || channel.guildId !== guild.id || !channel.permissionOverwrites?.edit) {
        throw new Error(`Restricted access channel ${channelId} is unavailable or does not support permission overwrites.`);
      }
      await channel.permissionOverwrites.edit(guild.roles.everyone, {
        ViewChannel: false,
      }, { reason: 'Restrict channel access to the approved access role' });
      await channel.permissionOverwrites.edit(role, {
        ViewChannel: true,
      }, { reason: 'Allow the approved access role' });
      await channel.permissionOverwrites.edit(moderatorRole, {
        ViewChannel: true,
      }, { reason: 'Preserve moderator access to the restricted channel' });
    }
  }

  async function isModerator(interaction) {
    if (interaction.user.id === interaction.guild?.ownerId) return true;
    const member = await interaction.guild.members.fetch(interaction.user.id);
    return member.roles.cache.has(moderatorRoleId);
  }

  async function handleRequest(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!interaction.guild) {
      await respond(interaction, { content: 'This command can only be used in the server.', flags: MessageFlags.Ephemeral });
      return;
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(roleId)) {
      await respond(interaction, { content: 'You already have access to the restricted channel.', flags: MessageFlags.Ephemeral });
      return;
    }
    const existing = Object.values(requests).find(request => (
      request.guildId === interaction.guild.id
      && request.userId === interaction.user.id
      && request.status === 'pending'
    ));
    if (existing) {
      await respond(interaction, { content: 'You already have a pending access request.', flags: MessageFlags.Ephemeral });
      return;
    }

    const request = {
      id: interaction.id,
      guildId: interaction.guild.id,
      userId: interaction.user.id,
      status: 'pending',
      requestedAt: now(),
    };
    requests[request.id] = request;
    await save();
    try {
      const channel = await getTextChannel(client, requestChannelId, 'Restricted access requests');
      if (channel.guildId !== interaction.guild.id) {
        throw new Error('Restricted access request channel must be in the same server as the request.');
      }
      const message = await channel.send({
        embeds: [requestEmbed(request)],
        components: reviewButtons(request.id),
        allowedMentions: { users: [] },
      });
      request.messageId = message.id;
      await save();
    } catch (error) {
      delete requests[request.id];
      await save();
      throw error;
    }
    await respond(interaction, {
      content: 'Your request was sent to the moderators. You will receive a DM when it is reviewed.',
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handleReview(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const [, decision, requestId] = interaction.customId.split(':');
    if (!await isModerator(interaction)) {
      await respond(interaction, { content: 'Only the server owner or a moderator can review these requests.', flags: MessageFlags.Ephemeral });
      return;
    }
    const request = requests[requestId];
    if (!request || request.guildId !== interaction.guild?.id || request.status !== 'pending') {
      await respond(interaction, { content: 'This request has already been reviewed or is unavailable.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (reviewing.has(requestId)) {
      await respond(interaction, { content: 'This request is already being reviewed.', flags: MessageFlags.Ephemeral });
      return;
    }

    reviewing.add(requestId);
    try {
      if (decision === 'approve') {
        const member = await interaction.guild.members.fetch(request.userId);
        await member.roles.add(roleId, `Restricted channel access approved by ${interaction.user.id}`);
      } else if (decision !== 'deny') {
        await respond(interaction, { content: 'Unknown request action.', flags: MessageFlags.Ephemeral });
        return;
      }

      request.status = decision === 'approve' ? 'approved' : 'denied';
      request.reviewedBy = interaction.user.id;
      request.reviewedAt = now();
      await save();

      let dmSent = true;
      try {
        const user = await client.users.fetch(request.userId);
        await user.send(decision === 'approve'
          ? 'Your restricted channel access request was approved. You can now access the channel.'
          : 'Your restricted channel access request was declined.');
      } catch (error) {
        console.warn(`Could not DM member ${request.userId} about their restricted access request:`, error.message);
        dmSent = false;
      }

      await interaction.message.edit({
        embeds: [requestEmbed(request)],
        components: [],
        allowedMentions: { users: [] },
      });
      await respond(interaction, {
        content: `${decision === 'approve' ? 'Request approved' : 'Request denied'} for <@${request.userId}>.${dmSent ? '' : ' Their DM could not be delivered.'}`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { users: [] },
      });
    } finally {
      reviewing.delete(requestId);
    }
  }

  async function handleInteraction(interaction) {
    try {
      if (interaction.isButton?.() && interaction.customId.startsWith('restricted-access:')) {
        await handleReview(interaction);
      } else if (interaction.isChatInputCommand?.() && interaction.commandName === restrictedAccessCommand.name
        && interaction.options.getSubcommand() === 'request') {
        await handleRequest(interaction);
      }
    } catch (error) {
      console.error('Failed to handle a restricted access interaction:', error);
      if (!interaction.replied || interaction.deferred) {
        await respond(interaction, {
          content: 'The request could not be completed. Please contact a moderator.',
          flags: MessageFlags.Ephemeral,
        }).catch(replyError => {
          console.error('Failed to report the restricted access interaction error:', replyError);
        });
      }
    }
  }

  async function initialize() {
    await registerCommands();
    const home = await getTextChannel(client, CHANNELS.wordleOutput, 'Restricted access setup');
    await configureChannelAccess(home.guild);
  }

  return { initialize, handleInteraction, requests };
}
