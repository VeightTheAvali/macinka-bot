import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder,
} from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { RPS, rpsWinner } from './rules.js';

const TIMEOUT_MS = 2 * 60_000;
const GAME_NAMES = { rps: 'rock paper scissors', coin: 'a coin flip' };

export const duelCommand = new SlashCommandBuilder()
  .setName('duel')
  .setDescription('Challenge someone to rock paper scissors or a coin flip, with goon points on the line')
  .addUserOption(option => option.setName('opponent').setDescription('Who to challenge').setRequired(true))
  .addStringOption(option => option.setName('game').setDescription('Game (default: rock paper scissors)').addChoices(
    { name: 'rock paper scissors', value: 'rps' },
    { name: 'coin flip', value: 'coin' },
  ))
  .addIntegerOption(option => option.setName('bet').setDescription('Goon points the loser pays the winner (default: 0)').setMinValue(0).setMaxValue(1_000_000));

const button = (duel, action, label, style = ButtonStyle.Secondary, emoji) => {
  const built = new ButtonBuilder().setCustomId(`duel:${duel.id}:${action}`).setLabel(label).setStyle(style);
  return emoji ? built.setEmoji(emoji) : built;
};

function stakeText(duel) {
  return duel.bet > 0 ? `**${duel.bet}** goon point${duel.bet === 1 ? '' : 's'}` : 'glory only';
}

function embed(duel, description, color = 0xE67E22) {
  return new EmbedBuilder()
    .setColor(color)
    .setTitle(`⚔️ Duel: ${GAME_NAMES[duel.game]}`)
    .setDescription(description)
    .setFooter({ text: `Stake: ${duel.bet > 0 ? `${duel.bet} goon points` : 'nothing'}` });
}

export function createDuelFeature(client, { goon, random = Math.random, timeoutMs = TIMEOUT_MS } = {}) {
  const duels = new Map();
  let nextId = 1;

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Duel command registration');
    await channel.guild.commands.create(duelCommand.toJSON());
  }

  function finish(duel) {
    clearTimeout(duel.timer);
    duels.delete(duel.id);
  }

  function armTimeout(duel) {
    clearTimeout(duel.timer);
    duel.timer = setTimeout(() => {
      if (!duels.has(duel.id)) return;
      finish(duel);
      const text = duel.stage === 'pending'
        ? `<@${duel.opponentId}> didn't answer in time. Duel cancelled.`
        : 'Someone didn\'t pick in time. Duel cancelled, no points moved.';
      void duel.interaction.editReply({ embeds: [embed(duel, text, 0x95A5A6)], components: [], allowedMentions: { parse: [] } })
        .catch(error => console.error('Failed to expire a duel:', error.message));
    }, timeoutMs);
    duel.timer.unref?.();
  }

  async function payout(duel, winnerId, loserId, guild) {
    if (duel.bet === 0) return '';
    const moved = await goon.transferCount(loserId, winnerId, duel.bet, guild);
    const short = moved < duel.bet ? ` (all they had left)` : '';
    return `\n<@${winnerId}> takes **${moved}** goon point${moved === 1 ? '' : 's'} from <@${loserId}>${short}. `
      + `Now: <@${winnerId}> ${goon.getCount(winnerId)}, <@${loserId}> ${goon.getCount(loserId)}.`;
  }

  function lacksPoints(duel) {
    if (duel.bet === 0) return null;
    return [duel.challengerId, duel.opponentId].find(id => goon.getCount(id) < duel.bet) ?? null;
  }

  async function challenge(interaction) {
    const opponent = interaction.options.getUser('opponent');
    const game = interaction.options.getString('game') ?? 'rps';
    const bet = interaction.options.getInteger('bet') ?? 0;
    const challengerId = interaction.user.id;
    if (opponent.id === challengerId) {
      await interaction.reply({ content: "You can't duel yourself.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (opponent.bot) {
      await interaction.reply({ content: 'Bots are too scared to duel.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (bet > 0 && goon.getCount(challengerId) < bet) {
      await interaction.reply({ content: `You only have **${goon.getCount(challengerId)}** goon points.`, flags: MessageFlags.Ephemeral });
      return;
    }
    if (bet > 0 && goon.getCount(opponent.id) < bet) {
      await interaction.reply({ content: `<@${opponent.id}> only has **${goon.getCount(opponent.id)}** goon points.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }

    const duel = { id: String(nextId++), challengerId, opponentId: opponent.id, game, bet, stage: 'pending', picks: {}, interaction };
    duels.set(duel.id, duel);
    await interaction.reply({
      content: `<@${opponent.id}>`,
      embeds: [embed(duel, `<@${challengerId}> challenges <@${opponent.id}> to ${GAME_NAMES[game]} for ${stakeText(duel)}!`)],
      components: [new ActionRowBuilder().addComponents(
        button(duel, 'accept', 'Accept', ButtonStyle.Success),
        button(duel, 'decline', 'Decline', ButtonStyle.Danger),
      )],
      allowedMentions: { users: [opponent.id] },
    });
    armTimeout(duel);
  }

  async function accept(duel, interaction) {
    const broke = lacksPoints(duel);
    if (broke) {
      finish(duel);
      await interaction.update({ content: '', embeds: [embed(duel, `<@${broke}> no longer has ${duel.bet} goon points. Duel cancelled.`, 0x95A5A6)], components: [], allowedMentions: { parse: [] } });
      return;
    }
    if (duel.game === 'coin') {
      finish(duel);
      const challengerWins = random() < 0.5;
      const [winnerId, loserId] = challengerWins ? [duel.challengerId, duel.opponentId] : [duel.opponentId, duel.challengerId];
      const side = challengerWins ? 'Heads' : 'Tails';
      const money = await payout(duel, winnerId, loserId, interaction.guild);
      await interaction.update({
        content: '',
        embeds: [embed(duel, `🪙 **${side}!** (heads = <@${duel.challengerId}>, tails = <@${duel.opponentId}>)\n🏆 <@${winnerId}> wins!${money}`, 0x2ECC71)],
        components: [],
        allowedMentions: { parse: [] },
      });
      return;
    }
    duel.stage = 'picking';
    armTimeout(duel);
    await interaction.update({
      content: '',
      embeds: [embed(duel, `<@${duel.challengerId}> vs <@${duel.opponentId}>: both pick your move. Picks stay secret until both are in.`)],
      components: [new ActionRowBuilder().addComponents(
        ...Object.entries(RPS).map(([move, info]) => button(duel, move, info.label, ButtonStyle.Primary, info.emoji)),
      )],
      allowedMentions: { parse: [] },
    });
  }

  async function pick(duel, interaction, move) {
    duel.picks[interaction.user.id] = move;
    const a = duel.picks[duel.challengerId];
    const b = duel.picks[duel.opponentId];
    if (!a || !b) {
      await interaction.reply({ content: `You picked ${RPS[move].emoji}. Waiting for the other player...`, flags: MessageFlags.Ephemeral });
      return;
    }
    finish(duel);
    const outcome = rpsWinner(a, b);
    const reveal = `<@${duel.challengerId}> ${RPS[a].emoji} vs ${RPS[b].emoji} <@${duel.opponentId}>`;
    if (outcome === 'tie') {
      await interaction.update({ embeds: [embed(duel, `${reveal}\n🤝 It's a tie! No points moved.`, 0x95A5A6)], components: [], allowedMentions: { parse: [] } });
      return;
    }
    const [winnerId, loserId] = outcome === 'a' ? [duel.challengerId, duel.opponentId] : [duel.opponentId, duel.challengerId];
    const money = await payout(duel, winnerId, loserId, interaction.guild);
    await interaction.update({ embeds: [embed(duel, `${reveal}\n🏆 <@${winnerId}> wins!${money}`, 0x2ECC71)], components: [], allowedMentions: { parse: [] } });
  }

  async function handleButton(interaction) {
    const [, id, action] = interaction.customId.split(':');
    const duel = duels.get(id);
    if (!duel) {
      await interaction.reply({ content: 'This duel is over.', flags: MessageFlags.Ephemeral });
      return;
    }
    const userId = interaction.user.id;
    if (duel.stage === 'pending') {
      if (action === 'decline' && (userId === duel.opponentId || userId === duel.challengerId)) {
        finish(duel);
        const who = userId === duel.challengerId ? `<@${userId}> withdrew the challenge.` : `<@${userId}> chickened out. 🐔`;
        await interaction.update({ content: '', embeds: [embed(duel, who, 0x95A5A6)], components: [], allowedMentions: { parse: [] } });
        return;
      }
      if (action === 'accept' && userId === duel.opponentId) {
        await accept(duel, interaction);
        return;
      }
      await interaction.reply({ content: `Only <@${duel.opponentId}> can accept this duel.`, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    if (![duel.challengerId, duel.opponentId].includes(userId)) {
      await interaction.reply({ content: "You're not in this duel.", flags: MessageFlags.Ephemeral });
      return;
    }
    if (duel.picks[userId]) {
      await interaction.reply({ content: `You already picked ${RPS[duel.picks[userId]].emoji}.`, flags: MessageFlags.Ephemeral });
      return;
    }
    if (RPS[action]) await pick(duel, interaction, action);
  }

  async function handleInteraction(interaction) {
    try {
      if (interaction.isButton?.() && interaction.customId.startsWith('duel:')) {
        await handleButton(interaction);
      } else if (interaction.isChatInputCommand?.() && interaction.commandName === duelCommand.name) {
        console.log('Received /duel.');
        await challenge(interaction);
      }
    } catch (error) {
      console.error('Failed to handle a duel interaction:', error);
    }
  }

  return { initialize: registerCommands, handleInteraction: i => handleInteraction(i), duels };
}
