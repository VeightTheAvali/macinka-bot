import { randomInt as cryptoRandomInt, randomUUID } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { COLORS, addBetOption, points, takeBet } from '../fur-points/bets.js';

const TIMEOUT_MS = 2 * 60_000;

export const coinflipCommand = addBetOption(new SlashCommandBuilder()
  .setName('coinflip')
  .setDescription('Flip a coin against another member. The winner takes both bets'))
  .addUserOption(option => option.setName('opponent').setDescription('Who to challenge (default: anyone can accept)'));

export function createCoinflipFeature(client, { furPoints, randomInt = cryptoRandomInt, timeoutMs = TIMEOUT_MS } = {}) {
  // Challenges nobody has answered yet. The challenger's bet is held while they wait.
  const challenges = new Map();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Coinflip command registration');
    await channel.guild.commands.create(coinflipCommand.toJSON());
  }

  function message(challenge, description, color, components = []) {
    return {
      content: '',
      embeds: [new EmbedBuilder().setColor(color).setTitle('🪙 Coinflip').setDescription(description).setFooter({ text: `Bet: ${challenge.bet} each` })],
      components,
      allowedMentions: { parse: [] },
    };
  }

  // Ends a challenge without a flip and gives the bet back.
  function cancel(challenge) {
    clearTimeout(challenge.timer);
    challenges.delete(challenge.id);
    furPoints.settle(challenge.challengerId, challenge.bet, challenge.bet);
  }

  async function start(interaction) {
    const opponent = interaction.options.getUser('opponent');
    const challengerId = interaction.user.id;
    const problem = (opponent?.id === challengerId && "You can't flip against yourself.")
      || (opponent?.bot && "Bots don't have Fur Points.");
    if (problem) {
      await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral });
      return;
    }
    const bet = await takeBet(interaction, furPoints);
    if (bet === null) return;
    const challenge = { id: randomUUID(), challengerId, opponentId: opponent?.id ?? null, bet };
    challenges.set(challenge.id, challenge);
    challenge.timer = setTimeout(() => {
      cancel(challenge);
      void interaction.editReply(message(challenge, 'Nobody accepted in time.', COLORS.push))
        .catch(error => console.error('Failed to expire a coinflip:', error.message));
    }, timeoutMs);
    challenge.timer.unref?.();
    const button = (action, label, style) => new ButtonBuilder()
      .setCustomId(`coinflip:${challenge.id}:${action}`).setLabel(label).setStyle(style);
    try {
      await interaction.reply({
        ...message(
          challenge,
          `<@${challengerId}> bets ${points(bet)} on a coinflip against ${opponent ? `<@${opponent.id}>` : 'anyone who accepts'}!`,
          COLORS.playing,
          [new ActionRowBuilder().addComponents(
            button('accept', 'Accept', ButtonStyle.Success),
            button('decline', opponent ? 'Decline' : 'Cancel', ButtonStyle.Danger),
          )],
        ),
        ...(opponent && { content: `<@${opponent.id}>`, allowedMentions: { users: [opponent.id] } }),
      });
    } catch (error) {
      if (challenges.has(challenge.id)) cancel(challenge);
      throw error;
    }
  }

  async function press(interaction) {
    const [, id, action] = interaction.customId.split(':');
    const challenge = challenges.get(id);
    const userId = interaction.user.id;
    if (!challenge) {
      await interaction.reply({ content: 'This coinflip is over. If the bot restarted, the bet was not taken.', flags: MessageFlags.Ephemeral });
      return;
    }
    const { challengerId, opponentId, bet } = challenge;
    if (action === 'decline' && (userId === challengerId || userId === opponentId)) {
      cancel(challenge);
      await interaction.update(message(challenge, userId === challengerId
        ? `<@${userId}> took the challenge back.`
        : `<@${userId}> chickened out. 🐔`, COLORS.push));
      return;
    }
    if (action !== 'accept' || userId === challengerId || (opponentId && userId !== opponentId)) {
      await interaction.reply({
        content: opponentId ? `Only <@${opponentId}> can accept this.` : 'Someone else has to accept this. Only the challenger can cancel it.',
        flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] },
      });
      return;
    }
    if (await takeBet(interaction, furPoints, bet) === null) return;
    clearTimeout(challenge.timer);
    challenges.delete(id);
    const [winner, loser] = randomInt(2) === 0 ? [challengerId, userId] : [userId, challengerId];
    furPoints.settle(loser, bet, 0, 'coinflip');
    furPoints.settle(winner, bet, bet * 2, 'coinflip');
    await interaction.update(message(
      challenge,
      `# 🪙 ${winner === challengerId ? 'Heads' : 'Tails'}!\nHeads is <@${challengerId}>, tails is <@${userId}>.\n🏆 <@${winner}> takes ${points(bet)} from <@${loser}>.`
        + `\nBalance: <@${winner}> **${furPoints.balance(winner)}**, <@${loser}> **${furPoints.balance(loser)}** 🐾`,
      COLORS.win,
    ));
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('coinflip:')) {
      await press(interaction);
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === coinflipCommand.name) {
      console.log('Received /coinflip.');
      await start(interaction);
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a coinflip interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
