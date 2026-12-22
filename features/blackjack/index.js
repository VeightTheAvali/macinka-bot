import { randomInt as cryptoRandomInt, randomUUID } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { COLORS, addBetOption, decideWin, resultColor, resultText, takeBet } from '../fur-points/bets.js';
import {
  dealerDraws, dealerDrawsFor, drawSafely, isBlackjack, outcome, show, shuffledDeck, total,
} from './cards.js';

const TIMEOUT_MS = 2 * 60_000;

export const blackjackCommand = addBetOption(new SlashCommandBuilder()
  .setName('blackjack')
  .setDescription('Play a hand of blackjack for Fur Points'));

export function createBlackjackFeature(client, {
  furPoints,
  randomInt = cryptoRandomInt,
  makeDeck = () => shuffledDeck(randomInt),
  timeoutMs = TIMEOUT_MS,
} = {}) {
  // One unfinished hand per member, by user ID.
  const hands = new Map();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Blackjack command registration');
    await channel.guild.commands.create(blackjackCommand.toJSON());
  }

  function canDouble(hand) {
    return hand.player.length === 2 && furPoints.available(hand.userId) >= hand.stake;
  }

  function view(hand, note = '') {
    const { result } = hand;
    const dealer = result
      ? `${show(hand.dealer)} (${total(hand.dealer)})`
      : `${show(hand.dealer.slice(0, 1))} \`??\``;
    const embed = new EmbedBuilder()
      .setColor(result ? resultColor(hand.stake, result.payout) : COLORS.playing)
      .setTitle('🃏 Blackjack')
      .addFields(
        { name: 'Dealer', value: dealer },
        { name: 'You', value: `${show(hand.player)} (${total(hand.player)})` },
      )
      .setFooter({ text: `Bet: ${hand.stake}${hand.doubled ? ' (doubled)' : ''}` });
    if (result) {
      embed.setDescription(`${note}${result.text} ${resultText(hand.stake, result.payout, result.balance)}`);
      return { embeds: [embed], components: [] };
    }
    const button = (action, label, style) => new ButtonBuilder()
      .setCustomId(`blackjack:${hand.id}:${action}`).setLabel(label).setStyle(style);
    return {
      embeds: [embed],
      components: [new ActionRowBuilder().addComponents(
        button('hit', 'Hit', ButtonStyle.Primary),
        button('stand', 'Stand', ButtonStyle.Secondary),
        button('double', 'Double', ButtonStyle.Success).setDisabled(!canDouble(hand)),
      )],
    };
  }

  // The dealer draws to 17 and the hand is paid.
  function finish(hand) {
    clearTimeout(hand.timer);
    hands.delete(hand.userId);
    if (total(hand.player) <= 21 && !isBlackjack(hand.player) && !isBlackjack(hand.dealer)) {
      if (hand.win === null) dealerDraws(hand.dealer, hand.deck);
      else dealerDrawsFor(hand.win, hand, randomInt);
    }
    const { text, payout } = outcome(hand.player, hand.dealer, hand.stake);
    hand.result = { text, payout, balance: furPoints.settle(hand.userId, hand.stake, payout, 'blackjack') };
  }

  function armTimeout(hand) {
    clearTimeout(hand.timer);
    hand.timer = setTimeout(() => {
      finish(hand);
      void hand.interaction.editReply(view(hand, 'You took too long, so you stand. '))
        .catch(error => console.error('Failed to show a timed out blackjack hand:', error.message));
    }, timeoutMs);
    hand.timer.unref?.();
  }

  // Deals two cards each. When `win` is decided, deals again if a blackjack would end the hand the other way.
  function dealCards(stake, win) {
    for (;;) {
      const deck = makeDeck();
      const player = [deck.pop(), deck.pop()];
      const dealer = [deck.pop(), deck.pop()];
      const over = isBlackjack(player) || isBlackjack(dealer);
      if (win === null || !over || outcome(player, dealer, stake).payout > stake === win) return { deck, player, dealer };
    }
  }

  async function deal(interaction) {
    const userId = interaction.user.id;
    if (hands.has(userId)) {
      await interaction.reply({ content: 'Finish your current blackjack hand first.', flags: MessageFlags.Ephemeral });
      return;
    }
    const stake = await takeBet(interaction, furPoints);
    if (stake === null) return;
    const win = decideWin(furPoints.winChance(userId), randomInt);
    const hand = {
      id: randomUUID(), userId, stake, win, interaction,
      ...dealCards(stake, win),
      doubled: false, result: null, timer: null,
    };
    hands.set(userId, hand);
    if (isBlackjack(hand.player) || isBlackjack(hand.dealer)) finish(hand);
    else armTimeout(hand);
    await interaction.reply(view(hand));
  }

  async function handleButton(interaction) {
    const [, id, action] = interaction.customId.split(':');
    const hand = [...hands.values()].find(candidate => candidate.id === id);
    if (!hand) {
      await interaction.reply({
        content: 'This hand is over. If the bot restarted during it, the bet was not taken.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.user.id !== hand.userId) {
      await interaction.reply({ content: "This isn't your hand. Start one with /blackjack.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (action === 'double') {
      if (!canDouble(hand) || !furPoints.hold(hand.userId, hand.stake)) {
        await interaction.reply({ content: "You can't double this hand.", flags: MessageFlags.Ephemeral });
        return;
      }
      hand.stake *= 2;
      hand.doubled = true;
    }
    // A reply can only be edited for 15 minutes, so the timeout uses the newest interaction.
    hand.interaction = interaction;
    if (action !== 'stand') {
      hand.player.push(hand.win ? drawSafely(hand.player, hand.deck) : hand.deck.pop());
    }
    if (action !== 'hit' || total(hand.player) >= 21) finish(hand);
    else armTimeout(hand);
    await interaction.update(view(hand));
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('blackjack:')) {
      await handleButton(interaction);
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === blackjackCommand.name) {
      console.log('Received /blackjack.');
      await deal(interaction);
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a blackjack interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
