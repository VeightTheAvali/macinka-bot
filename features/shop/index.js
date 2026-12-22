import { fileURLToPath } from 'node:url';
import { EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown } from 'discord.js';
import { CHANNELS, FUR_SHOP_PRICES } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { points } from '../fur-points/bets.js';

const STATE_PATH = fileURLToPath(new URL('../../.fur-shop.json', import.meta.url));
const MAX_TITLE_LENGTH = 30;

export const shopCommand = new SlashCommandBuilder()
  .setName('shop')
  .setDescription('Spend your Fur Points')
  .addSubcommand(subcommand => subcommand.setName('list').setDescription('What you can buy and what it costs'))
  .addSubcommand(subcommand => subcommand.setName('color').setDescription('Buy your own name color')
    .addStringOption(option => option.setName('color').setDescription('Hex color, like #ff8800')
      .setRequired(true).setMinLength(6).setMaxLength(7)))
  .addSubcommand(subcommand => subcommand.setName('nickname').setDescription("Change a friend's nickname")
    .addUserOption(option => option.setName('member').setDescription('Whose nickname').setRequired(true))
    .addStringOption(option => option.setName('nickname').setDescription('The new nickname').setRequired(true).setMaxLength(32)))
  .addSubcommand(subcommand => subcommand.setName('title').setDescription('Buy a title shown next to your name on the leaderboards')
    .addStringOption(option => option.setName('title').setDescription('Your title, like King of Slots')
      .setRequired(true).setMaxLength(MAX_TITLE_LENGTH)))
  .addSubcommand(subcommand => subcommand.setName('remove').setDescription('Remove a color or title you bought, without a refund')
    .addStringOption(option => option.setName('item').setDescription('What to remove').setRequired(true).addChoices(
      { name: 'color', value: 'color' }, { name: 'title', value: 'title' },
    ))
    .addUserOption(option => option.setName('member').setDescription('Moderators: whose (default: yours)')));

// Returns the color as a number, or null when the text isn't one.
export function parseColor(text) {
  const match = /^#?([0-9a-f]{6})$/i.exec(text.trim());
  // Discord treats pure black as "no color", so use the closest one.
  return match ? Number.parseInt(match[1], 16) || 1 : null;
}

// Titles show up inside embeds, so they can't hold formatting, links or mentions.
export function parseTitle(text) {
  const title = text.trim().replace(/\s+/g, ' ');
  return title && !/[*_~`|<>@#[\]()\\/]/.test(title) ? title : null;
}

export async function createShopFeature(client, { furPoints, prices = FUR_SHOP_PRICES, statePath = STATE_PATH } = {}) {
  const saved = await readJsonState(statePath) || {};
  // Role IDs of bought colors, by user ID.
  const state = { colorRoles: saved.colorRoles ?? {} };
  // Members with a purchase still going through, so two at once can't create two roles.
  const buying = new Set();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Shop command registration');
    await channel.guild.commands.create(shopCommand.toJSON());
  }

  function save() {
    void writeJsonState(statePath, state).catch(error => console.error('Failed to save the shop:', error));
  }

  const refuse = (interaction, content) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

  // Takes the price, runs `deliver` and shows the text it returns. Gives the points back if it fails.
  async function sell(interaction, item, deliver) {
    const userId = interaction.user.id;
    if (buying.has(userId)) {
      await refuse(interaction, 'Your last purchase is still going through.');
      return;
    }
    const price = prices[item];
    if (furPoints.available(userId) < price) {
      await refuse(interaction, `This costs ${points(price)} and you have ${points(Math.max(0, furPoints.available(userId)))}.`);
      return;
    }
    buying.add(userId);
    furPoints.hold(userId, price);
    let paid = 0;
    try {
      await interaction.deferReply();
      const text = await deliver();
      paid = price;
      furPoints.settle(userId, price, 0);
      await interaction.editReply({
        content: `🛍️ ${text} That cost ${points(price)}. Balance: **${furPoints.balance(userId)}** 🐾`,
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      if (paid) throw error;
      furPoints.settle(userId, price, price);
      console.error(`Failed to sell a ${item}:`, error);
      await interaction.editReply({ content: "That didn't work, so you keep your points." });
    } finally {
      buying.delete(userId);
    }
  }

  async function deleteColorRole(guild, userId, reason) {
    const roleId = state.colorRoles[userId];
    if (!roleId) return false;
    const role = await guild.roles.fetch(roleId).catch(() => null);
    await role?.delete(reason);
    delete state.colorRoles[userId];
    save();
    return true;
  }

  async function buyColor(interaction) {
    const color = parseColor(interaction.options.getString('color'));
    if (color === null) {
      await refuse(interaction, 'The color has to be a hex code like `#ff8800`.');
      return;
    }
    const { guild, member, user } = interaction;
    if (!guild.members.me.permissions.has(PermissionFlagsBits.ManageRoles)) {
      await refuse(interaction, 'I need the Manage Roles permission to sell colors.');
      return;
    }
    await sell(interaction, 'color', async () => {
      const reason = `Bought in /shop by ${user.id}`;
      const colors = { primaryColor: color };
      const existing = state.colorRoles[user.id] && await guild.roles.fetch(state.colorRoles[user.id]).catch(() => null);
      if (existing) {
        await existing.edit({ colors, reason });
        await member.roles.add(existing, reason);
      } else {
        const role = await guild.roles.create({ name: `🎨 ${member.displayName}`.slice(0, 100), colors, permissions: [], reason });
        try {
          // Right below the bot's own role, so it wins over the colors of the roles below.
          await role.setPosition(guild.members.me.roles.highest.position - 1);
          await member.roles.add(role, reason);
        } catch (error) {
          await role.delete('The /shop purchase failed').catch(() => {});
          throw error;
        }
        state.colorRoles[user.id] = role.id;
        save();
      }
      return `<@${user.id}> has a new name color: \`#${color.toString(16).padStart(6, '0')}\`.`;
    });
  }

  async function buyNickname(interaction) {
    const target = interaction.options.getMember('member');
    const nickname = interaction.options.getString('nickname').trim();
    const problem = (!target && "This member isn't on the server.")
      || (!nickname && "The nickname can't be empty.")
      || (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.ManageNicknames) && 'I need the Manage Nicknames permission to sell nicknames.')
      || (!target.manageable && `I can't change the nickname of <@${target.id}>, their role is above mine.`);
    if (problem) {
      await refuse(interaction, problem);
      return;
    }
    await sell(interaction, 'nickname', async () => {
      const before = target.displayName;
      await target.setNickname(nickname, `Bought in /shop by ${interaction.user.id}`);
      return `<@${interaction.user.id}> renamed <@${target.id}> from **${escapeMarkdown(before)}**.`;
    });
  }

  async function buyTitle(interaction) {
    const title = parseTitle(interaction.options.getString('title'));
    if (!title) {
      await refuse(interaction, "A title can't be empty or have formatting, links or mentions in it.");
      return;
    }
    await sell(interaction, 'title', async () => {
      await furPoints.setTitle(interaction.user.id, title);
      return `<@${interaction.user.id}> is now *${title}*.`;
    });
  }

  async function remove(interaction) {
    const item = interaction.options.getString('item');
    const userId = interaction.options.getUser('member')?.id ?? interaction.user.id;
    if (userId !== interaction.user.id && !furPoints.isManager(interaction)) {
      await refuse(interaction, "Only moderators can remove someone else's things.");
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let removed = false;
    if (item === 'color') {
      removed = await deleteColorRole(interaction.guild, userId, `Removed by ${interaction.user.id}`);
    } else if (furPoints.title(userId)) {
      await furPoints.setTitle(userId, null);
      removed = true;
    }
    await interaction.editReply({
      content: removed ? `Removed the ${item} of <@${userId}>.` : `<@${userId}> has no ${item} from the shop.`,
      allowedMentions: { parse: [] },
    });
  }

  async function list(interaction) {
    await interaction.reply({
      embeds: [new EmbedBuilder()
        .setColor(0xC27C0E)
        .setTitle('🛍️ Fur Points shop')
        .setDescription(`You have ${points(furPoints.balance(interaction.user.id))}.`)
        .addFields(
          { name: `🎨 Name color: ${prices.color}`, value: '`/shop color` gives you your own role in any color. Buy it again to change the color.' },
          { name: `✏️ Nickname: ${prices.nickname}`, value: "`/shop nickname` changes a friend's nickname. They can change it back." },
          { name: `👑 Title: ${prices.title}`, value: '`/shop title` puts a title next to your name on `/furpoints leaderboard` and `/casino`.' },
        )],
      flags: MessageFlags.Ephemeral,
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== shopCommand.name) return undefined;
    const subcommand = interaction.options.getSubcommand();
    console.log(`Received /shop ${subcommand}.`);
    const handlers = { list, color: buyColor, nickname: buyNickname, title: buyTitle, remove };
    return handlers[subcommand](interaction).catch(error => console.error(`Failed to handle /shop ${subcommand}:`, error));
  }

  // A server can only have 250 roles, so a color goes when its owner does.
  function handleMemberRemove(member) {
    return deleteColorRole(member.guild, member.id, 'The member left')
      .catch(error => console.error('Failed to delete the color role of a member who left:', error));
  }

  return { initialize: registerCommands, handleInteraction, handleMemberRemove };
}
