import { randomInt as cryptoRandomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { COLORS, points } from '../fur-points/bets.js';

const STATE_PATH = fileURLToPath(new URL('../../.rob.json', import.meta.url));
const SUCCESS_PERCENT = 40;
// A robbery is about 5 to 20% of what the target has, but never more than MAX_LOOT.
const MIN_LOOT_PERCENT = 5;
const MAX_LOOT_PERCENT = 20;
const MAX_LOOT = 500;
const MIN_TARGET_POINTS = 20;
const ROBBER_COOLDOWN_MS = 2 * 60 * 60_000;
// How long a member is safe after being robbed.
const TARGET_COOLDOWN_MS = 60 * 60_000;

export const robCommand = new SlashCommandBuilder()
  .setName('rob')
  .setDescription("Try to steal a member's Fur Points. Get caught and you pay them a fine")
  .addUserOption(option => option.setName('member').setDescription('Who to rob').setRequired(true));

export async function createRobFeature(client, {
  furPoints,
  statePath = STATE_PATH,
  randomInt = cryptoRandomInt,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  // Until when members can't rob or be robbed, by user ID.
  const state = { robberUntil: saved.robberUntil ?? {}, safeUntil: saved.safeUntil ?? {} };

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Rob command registration');
    await channel.guild.commands.create(robCommand.toJSON());
  }

  function save() {
    for (const times of [state.robberUntil, state.safeUntil]) {
      for (const [userId, until] of Object.entries(times)) if (until <= now()) delete times[userId];
    }
    void writeJsonState(statePath, state).catch(error => console.error('Failed to save robberies:', error));
  }

  // Points in unfinished games can't be stolen.
  const maxLoot = targetId => Math.min(MAX_LOOT, Math.ceil(furPoints.available(targetId) * MAX_LOOT_PERCENT / 100));

  function findProblem(robberId, target) {
    if (target.id === robberId) return "You can't rob yourself.";
    if (target.bot) return "Bots don't have Fur Points.";
    const until = time => `<t:${Math.ceil(time / 1000)}:R>`;
    if (state.robberUntil[robberId] > now()) return `You're lying low. You can rob again ${until(state.robberUntil[robberId])}.`;
    if (state.safeUntil[target.id] > now()) return `<@${target.id}> was just robbed. You can try them ${until(state.safeUntil[target.id])}.`;
    if (furPoints.available(target.id) < MIN_TARGET_POINTS) return `<@${target.id}> has less than ${MIN_TARGET_POINTS} Fur Points. Not worth it.`;
    const fine = maxLoot(target.id);
    if (furPoints.available(robberId) < fine) return `You need at least ${points(fine)} to rob <@${target.id}>, in case you get caught.`;
    return null;
  }

  async function rob(interaction) {
    const robberId = interaction.user.id;
    const target = interaction.options.getUser('member');
    const problem = findProblem(robberId, target);
    if (problem) {
      await interaction.reply({ content: problem, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    const most = maxLoot(target.id);
    const least = Math.min(most, Math.ceil(furPoints.available(target.id) * MIN_LOOT_PERCENT / 100));
    const amount = least + randomInt(most - least + 1);
    const success = randomInt(100) < SUCCESS_PERCENT;
    const [payer, receiver] = success ? [target.id, robberId] : [robberId, target.id];
    furPoints.hold(payer, amount);
    furPoints.settle(payer, amount, 0);
    furPoints.settle(receiver, 0, amount);
    state.robberUntil[robberId] = now() + ROBBER_COOLDOWN_MS;
    if (success) state.safeUntil[target.id] = now() + TARGET_COOLDOWN_MS;
    save();
    await interaction.reply({
      content: `<@${target.id}>`,
      embeds: [new EmbedBuilder()
        .setColor(success ? COLORS.win : COLORS.lose)
        .setTitle(success ? '🦝 Robbery!' : '🚨 Caught!')
        .setDescription((success
          ? `<@${robberId}> stole ${points(amount)} from <@${target.id}>!`
          : `<@${robberId}> tried to rob <@${target.id}>, got caught and paid them ${points(amount)}.`)
          + `\nBalance: <@${robberId}> **${furPoints.balance(robberId)}**, <@${target.id}> **${furPoints.balance(target.id)}** 🐾`)],
      allowedMentions: { users: [target.id] },
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== robCommand.name) return undefined;
    console.log('Received /rob.');
    return rob(interaction).catch(error => console.error('Failed to handle /rob:', error));
  }

  return { initialize: registerCommands, handleInteraction };
}
