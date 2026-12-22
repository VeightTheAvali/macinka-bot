import { randomInt as cryptoRandomInt } from 'node:crypto';
import { ActionRowBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import {
  COLORS, addBetOption, payoutFor, resultColor, resultText, takeBet, times,
} from '../fur-points/bets.js';
import { createSessions } from '../fur-points/sessions.js';
import { MAX_MINES, MAX_MULTIPLIER, TILES, multiplier, placeMines } from './board.js';

const DEFAULT_MINES = 3;
const TILES_PER_ROW = 5;

export const minesCommand = addBetOption(new SlashCommandBuilder()
  .setName('mines')
  .setDescription('Open tiles for a growing payout, but stay away from the bombs'))
  .addIntegerOption(option => option.setName('bombs')
    .setDescription(`Bombs on the board. More bombs pay more (default: ${DEFAULT_MINES})`)
    .setMinValue(1).setMaxValue(MAX_MINES));

export function createMinesFeature(client, { furPoints, randomInt = cryptoRandomInt, timeoutMs } = {}) {
  const sessions = createSessions('mines', {
    timeoutMs,
    onTimeout: game => {
      cashOut(game);
      void game.interaction.editReply(view(game, 'You took too long. '))
        .catch(error => console.error('Failed to show a timed out mines game:', error.message));
    },
  });

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Mines command registration');
    await channel.guild.commands.create(minesCommand.toJSON());
  }

  function tile(game, index) {
    const opened = game.opened.has(index);
    const bomb = game.mines.has(index);
    const button = sessions.button(game, String(index), '\u200b')
      .setDisabled(opened || Boolean(game.result));
    if (opened && bomb) return button.setStyle(ButtonStyle.Danger).setEmoji('💥');
    if (opened) return button.setStyle(ButtonStyle.Success).setEmoji('🐾');
    if (game.result && bomb) return button.setEmoji('💣');
    return button;
  }

  function view(game, note = '') {
    const { result, stake } = game;
    const now = multiplier(game.mines.size, game.opened.size);
    const embed = new EmbedBuilder()
      .setTitle('💣 Mines')
      .setFooter({ text: `Bet: ${stake} · ${game.mines.size} bomb${game.mines.size === 1 ? '' : 's'}` });
    if (result) {
      embed.setColor(resultColor(stake, result.payout))
        .setDescription(`${note}${result.payout ? `Cashed out at **${times(now)}**.` : 'BOOM! 💥'} ${resultText(stake, result.payout, result.balance)}`);
    } else {
      const next = multiplier(game.mines.size, game.opened.size + 1);
      embed.setColor(COLORS.playing).setDescription(game.opened.size
        ? `**${times(now)}**, worth **${payoutFor(stake, now)}**. The next safe tile makes it ${times(next)}.`
        : `Open a tile. The first safe one makes it ${times(next)}.`);
    }
    const rows = [];
    for (let start = 0; start < TILES; start += TILES_PER_ROW) {
      rows.push(new ActionRowBuilder().addComponents(
        Array.from({ length: TILES_PER_ROW }, (_, column) => tile(game, start + column)),
      ));
    }
    if (!result) {
      rows.push(new ActionRowBuilder().addComponents(
        sessions.button(game, 'cashout', 'Cash out', ButtonStyle.Primary).setDisabled(game.opened.size === 0),
      ));
    }
    return { embeds: [embed], components: rows };
  }

  function finish(game, payout) {
    sessions.close(game);
    game.result = { payout, balance: furPoints.settle(game.userId, game.stake, payout, 'mines') };
  }

  // Before the first tile this gives the bet back.
  function cashOut(game) {
    finish(game, payoutFor(game.stake, multiplier(game.mines.size, game.opened.size)));
  }

  async function start(interaction) {
    if (await sessions.isBusy(interaction)) return;
    const stake = await takeBet(interaction, furPoints);
    if (stake === null) return;
    const mines = placeMines(interaction.options.getInteger('bombs') ?? DEFAULT_MINES, randomInt);
    const game = sessions.open(interaction, { stake, mines, opened: new Set(), result: null });
    await interaction.reply(view(game));
  }

  async function press(interaction) {
    const pressed = await sessions.press(interaction);
    if (!pressed) return;
    const { game, action } = pressed;
    sessions.touch(game, interaction);
    if (action === 'cashout') {
      if (game.opened.size) cashOut(game);
    } else {
      const index = Number(action);
      game.opened.add(index);
      if (game.mines.has(index)) finish(game, 0);
      else if (game.opened.size === TILES - game.mines.size
        || multiplier(game.mines.size, game.opened.size) === MAX_MULTIPLIER) cashOut(game);
    }
    await interaction.update(view(game));
  }

  async function handle(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('mines:')) {
      await press(interaction);
    } else if (interaction.isChatInputCommand?.() && interaction.commandName === minesCommand.name) {
      console.log('Received /mines.');
      await start(interaction);
    }
  }

  function handleInteraction(interaction) {
    return handle(interaction).catch(error => console.error('Failed to handle a mines interaction:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
