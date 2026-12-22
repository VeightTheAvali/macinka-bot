import { randomInt as cryptoRandomInt } from 'node:crypto';
import { ActionRowBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import {
  COLORS, addBetOption, payoutFor, resultColor, resultText, takeBet, times,
} from '../fur-points/bets.js';
import { createSessions } from '../fur-points/sessions.js';
import { MAX_MULTIPLIER, drawCard, isRight, multiplierAfter, showCard } from './cards.js';

export const higherLowerCommand = addBetOption(new SlashCommandBuilder()
  .setName('higherlower')
  .setDescription('Guess if the next card is higher or lower, then go on or walk away'));

export function createHigherLowerFeature(client, {
  furPoints,
  randomInt = cryptoRandomInt,
  draw = () => drawCard(randomInt),
  timeoutMs,
} = {}) {
  const sessions = createSessions('higherlower', {
    timeoutMs,
    onTimeout: game => {
      walkAway(game);
      void game.interaction.editReply(view(game, 'You took too long. '))
        .catch(error => console.error('Failed to show a timed out higher or lower game:', error.message));
    },
  });

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Higher or lower command registration');
    await channel.guild.commands.create(higherLowerCommand.toJSON());
  }

  function view(game, note = '') {
    const { result, stake, multiplier } = game;
    const cards = `# ${game.cards.map(showCard).join(' ')}`;
    const embed = new EmbedBuilder().setTitle('🔼 Higher or lower 🔽').setFooter({ text: `Bet: ${stake} · Aces are high, the same card loses` });
    if (result) {
      const what = result.payout ? `You walked away at **${times(multiplier)}**.` : 'Wrong!';
      embed.setColor(resultColor(stake, result.payout))
        .setDescription(`${cards}\n${note}${what} ${resultText(stake, result.payout, result.balance)}`);
      return { embeds: [embed], components: [] };
    }
    embed.setColor(COLORS.playing).setDescription(`${cards}\n${game.guesses
      ? `Right! **${times(multiplier)}**, worth **${payoutFor(stake, multiplier)}**. Go on or walk away?`
      : 'Is the next card higher or lower?'}`);
    const guess = (action, label) => {
      const next = multiplierAfter(multiplier, action, game.cards.at(-1));
      return sessions.button(game, action, next === null ? label : `${label} (${times(next)})`, ButtonStyle.Primary)
        .setDisabled(next === null);
    };
    return {
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(
        guess('higher', 'Higher'),
        guess('lower', 'Lower'),
        sessions.button(game, 'leave', 'Walk away', ButtonStyle.Success).setDisabled(game.guesses === 0),
      )],
    };
  }

  function finish(game, payout) {
    sessions.close(game);
    game.result = { payout, balance: furPoints.settle(game.userId, game.stake, payout, 'higherlower') };
  }

  // Before the first guess this gives the bet back.
  function walkAway(game) {
    finish(game, payoutFor(game.stake, game.multiplier));
  }

  async function start(interaction) {
    if (await sessions.isBusy(interaction)) return;
    const stake = await takeBet(interaction, furPoints);
    if (stake === null) return;
    const game = sessions.open(interaction, { stake, cards: [draw()], multiplier: 100, guesses: 0, result: null });
    await interaction.reply(view(game));
  }

  async function press(interaction) {
    const pressed = await sessions.press(interaction);
    if (!pressed) return;
    const { game, action } = pressed;
    sessions.touch(game, interaction);
    if (action === 'leave') {
      if (game.guesses) walkAway(game);
    } else {
      const card = game.cards.at(-1);
      const multiplier = multiplierAfter(game.multiplier, action, card);
      if (multiplier !== null) {
        const next = draw();
        game.cards.push(next);
        if (isRight(action, card, next)) {
          game.guesses += 1;
          game.multiplier = multiplier;
          if (multiplier === MAX_MULTIPLIER) walkAway(game);
        } else {
          finish(game, 0);
        }
      }
    }
    await interaction.update(view(game));
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('higherlower:')) {
      await press(interaction);
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === higherLowerCommand.name) {
      console.log('Received /higherlower.');
      await start(interaction);
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a higher or lower interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
