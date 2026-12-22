import { randomUUID } from 'node:crypto';
import { ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';

const TIMEOUT_MS = 2 * 60_000;

// Unfinished button games against the bot, one per member. Button IDs look like
// "<command>:<game id>:<action>". `onTimeout(game)` ends a game its player left alone.
export function createSessions(command, { onTimeout, timeoutMs = TIMEOUT_MS }) {
  const games = new Map();

  function touch(game, interaction) {
    // A reply can only be edited for 15 minutes, so the timeout uses the newest interaction.
    game.interaction = interaction;
    clearTimeout(game.timer);
    game.timer = setTimeout(() => onTimeout(game), timeoutMs);
    game.timer.unref?.();
  }

  function open(interaction, data) {
    const game = { id: randomUUID(), userId: interaction.user.id, ...data };
    games.set(game.userId, game);
    touch(game, interaction);
    return game;
  }

  function close(game) {
    clearTimeout(game.timer);
    games.delete(game.userId);
  }

  // Tells a member with an unfinished game to finish it. Returns whether they have one.
  async function isBusy(interaction) {
    if (!games.has(interaction.user.id)) return false;
    await interaction.reply({ content: `Finish your current /${command} game first.`, flags: MessageFlags.Ephemeral });
    return true;
  }

  // Returns { game, action } for a button press by its player, or null after answering anyone else.
  async function press(interaction) {
    const [, id, action] = interaction.customId.split(':');
    const game = [...games.values()].find(candidate => candidate.id === id);
    if (game && game.userId === interaction.user.id) return { game, action };
    await interaction.reply({
      content: game
        ? `This isn't your game. Start one with /${command}.`
        : 'This game is over. If the bot restarted during it, the bet was not taken.',
      flags: MessageFlags.Ephemeral,
    });
    return null;
  }

  function button(game, action, label, style = ButtonStyle.Secondary) {
    return new ButtonBuilder().setCustomId(`${command}:${game.id}:${action}`).setLabel(label).setStyle(style);
  }

  return { open, close, touch, isBusy, press, button };
}
