import { randomInt as cryptoRandomInt } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { betModal, readBetModal } from '../fur-points/bet-modal.js';
import { COLORS, addBetOption, points, takeBet } from '../fur-points/bets.js';

const OPEN_MS = 60_000;
const BUTTON_ID = 'pot:add';

export const potCommand = addBetOption(new SlashCommandBuilder()
  .setName('pot')
  .setDescription('Throw Fur Points into the pot. One member wins it all, and more points mean better odds'));

export function createPotFeature(client, {
  furPoints,
  randomInt = cryptoRandomInt,
  openMs = OPEN_MS,
  now = () => Date.now(),
} = {}) {
  // One open pot per channel, by channel ID.
  const pots = new Map();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Pot command registration');
    await channel.guild.commands.create(potCommand.toJSON());
  }

  const totalOf = pot => [...pot.stakes.values()].reduce((sum, stake) => sum + stake, 0);
  const oddsOf = (pot, userId) => `${Math.round(pot.stakes.get(userId) / totalOf(pot) * 100)}%`;

  function message(description, color, components = []) {
    return {
      // An embed description holds 4096 characters.
      embeds: [new EmbedBuilder().setColor(color).setTitle('🍯 Jackpot pot').setDescription(description.slice(0, 4096))],
      components,
      allowedMentions: { parse: [] },
    };
  }

  const stakeLines = pot => [...pot.stakes].sort(([, a], [, b]) => b - a)
    .map(([userId, stake]) => `<@${userId}>: **${stake}** (${oddsOf(pot, userId)})`).join('\n');

  function openView(pot) {
    return message(
      `# ${totalOf(pot)} 🐾\nOne member wins it all <t:${Math.ceil(pot.endsAt / 1000)}:R>. More points, better odds.\n\n${stakeLines(pot)}`,
      COLORS.playing,
      [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(BUTTON_ID).setLabel('Throw points in').setStyle(ButtonStyle.Success),
      )],
    );
  }

  function refund(pot) {
    for (const [userId, stake] of pot.stakes) furPoints.settle(userId, stake, stake);
  }

  async function draw(pot) {
    pots.delete(pot.channelId);
    if (pot.stakes.size < 2) {
      refund(pot);
      await pot.interaction.editReply(message('Nobody else joined, so the points went back.', COLORS.push));
      return;
    }
    const total = totalOf(pot);
    let ticket = randomInt(total);
    let winner;
    for (const [userId, stake] of pot.stakes) {
      if (ticket < stake) {
        winner = userId;
        break;
      }
      ticket -= stake;
    }
    for (const [userId, stake] of pot.stakes) furPoints.settle(userId, stake, userId === winner ? total : 0, 'pot');
    await pot.interaction.editReply(message(`# ${total} 🐾\n🏆 <@${winner}> won the pot!\n\n${stakeLines(pot)}`, COLORS.win));
    await pot.interaction.followUp({
      content: `🍯 <@${winner}> won the pot of ${points(total)} with a ${oddsOf(pot, winner)} chance! Balance: **${furPoints.balance(winner)}** 🐾`,
      allowedMentions: { users: [winner] },
    });
  }

  async function add(interaction, amount, { mayStart }) {
    const userId = interaction.user.id;
    const pot = pots.get(interaction.channelId);
    if (!pot && !mayStart) {
      await interaction.reply({ content: 'This pot is over. Start a new one with /pot.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (await takeBet(interaction, furPoints, amount) === null) return;
    if (pot) {
      pot.stakes.set(userId, (pot.stakes.get(userId) ?? 0) + amount);
      await interaction.reply({
        content: `You threw in ${points(amount)}. Your chance is ${oddsOf(pot, userId)} for now.`,
        flags: MessageFlags.Ephemeral,
      });
      if (pots.get(pot.channelId) === pot) await pot.interaction.editReply(openView(pot));
      return;
    }
    const opened = { channelId: interaction.channelId, interaction, endsAt: now() + openMs, stakes: new Map([[userId, amount]]) };
    pots.set(opened.channelId, opened);
    try {
      await interaction.reply(openView(opened));
    } catch (error) {
      pots.delete(opened.channelId);
      refund(opened);
      throw error;
    }
    setTimeout(() => void draw(opened).catch(error => console.error('Failed to draw a pot:', error)), openMs);
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId === BUTTON_ID) {
      await interaction.showModal(betModal(BUTTON_ID, 'Throw points into the pot'));
    } else if (interaction.isModalSubmit?.() && interaction.customId === BUTTON_ID) {
      const amount = await readBetModal(interaction);
      if (amount !== null) await add(interaction, amount, { mayStart: false });
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === potCommand.name) {
      console.log('Received /pot.');
      await add(interaction, interaction.options.getInteger('bet'), { mayStart: true });
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a pot interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
