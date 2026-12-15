import { ChannelType, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { addLocalDays, parseWhen } from './when.js';

const STATE_PATH = fileURLToPath(new URL('../../.reminders.json', import.meta.url));
const CHECK_INTERVAL_MS = 15_000;
const MAX_PER_USER = 25;
const MAX_AHEAD_MS = 366 * 86_400_000;
const MAX_ATTEMPTS = 5;
const REPEAT_DAYS = { daily: 1, weekly: 7 };
const WHEN_HELP = 'Try `10m`, `in 2 hours`, `18:30`, `tomorrow 9:00`, `friday 17:00`, `24.12. 18:00` or `2027-01-05 8:00`.';

function addWhenOptions(subcommand) {
  return subcommand
    .addStringOption(option => option.setName('when').setDescription('e.g. 10m, 2h30m, 18:30, tomorrow 9:00, friday 17:00, 24.12. 18:00').setRequired(true).setMaxLength(60))
    .addStringOption(option => option.setName('what').setDescription('What to remind about').setRequired(true).setMaxLength(1000))
    .addStringOption(option => option.setName('repeat').setDescription('Repeat the reminder (default: once)').addChoices(
      { name: 'once', value: 'none' },
      { name: 'every day', value: 'daily' },
      { name: 'every week', value: 'weekly' },
    ));
}

export const remindCommand = new SlashCommandBuilder()
  .setName('remind')
  .setDescription('Reminders for tasks, events and deadlines')
  .addSubcommand(subcommand => addWhenOptions(subcommand.setName('me').setDescription('Remind yourself by DM')))
  .addSubcommand(subcommand => addWhenOptions(subcommand.setName('channel').setDescription('Post a reminder in a channel'))
    .addChannelOption(option => option.setName('channel').setDescription('Channel to post in (default: this one)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
  .addSubcommand(subcommand => subcommand.setName('list').setDescription('Show your upcoming reminders'))
  .addSubcommand(subcommand => subcommand.setName('cancel').setDescription('Cancel a reminder')
    .addIntegerOption(option => option.setName('id').setDescription('Reminder number from /remind list').setRequired(true).setAutocomplete(true)));

const stamp = (at, style) => `<t:${Math.floor(at / 1000)}:${style}>`;

// The next time a repeating reminder is due after `now`, keeping its local clock time.
export function nextOccurrence(reminder, now, timeZone = WEATHER_TIMEZONE) {
  const days = REPEAT_DAYS[reminder.repeat];
  if (!days) return null;
  let at = reminder.dueAt;
  while (at <= now) at = addLocalDays(at, days, timeZone);
  return at;
}

export function describeReminder(reminder) {
  const where = reminder.target === 'channel' ? `in <#${reminder.channelId}>` : 'by DM';
  const repeat = reminder.repeat && reminder.repeat !== 'none' ? `, repeats ${reminder.repeat}` : '';
  const what = reminder.what.length > 80 ? `${reminder.what.slice(0, 77)}...` : reminder.what;
  return `**#${reminder.id}** ${stamp(reminder.dueAt, 'f')} (${stamp(reminder.dueAt, 'R')}) ${where}${repeat}\n${what}`;
}

export async function createRemindersFeature(client, {
  statePath = STATE_PATH,
  timeZone = WEATHER_TIMEZONE,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = { nextId: saved.nextId || 1, reminders: Array.isArray(saved.reminders) ? saved.reminders : [] };
  let checking = false;

  async function save() {
    await writeJsonState(statePath, state);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Remind command registration');
    await channel.guild.commands.create(remindCommand.toJSON());
  }

  function userReminders(userId) {
    return state.reminders.filter(reminder => reminder.userId === userId).sort((a, b) => a.dueAt - b.dueAt);
  }

  // Adds a reminder. Returns { reminder } or { error }.
  async function addReminder({ userId, target, channelId, guildId, when, what, repeat = 'none' }) {
    const current = now();
    const dueAt = parseWhen(when, current, timeZone);
    if (!dueAt) return { error: `I don't understand the time \`${when}\`. ${WHEN_HELP}` };
    if (dueAt <= current) return { error: `${stamp(dueAt, 'f')} is already in the past.` };
    if (dueAt - current > MAX_AHEAD_MS) return { error: 'Reminders can be at most a year ahead.' };
    if (userReminders(userId).length >= MAX_PER_USER) {
      return { error: `You already have ${MAX_PER_USER} reminders. Cancel one with \`/remind cancel\` first.` };
    }
    const text = String(what).trim();
    if (!text) return { error: 'Tell me what to remind you about.' };
    const reminder = {
      id: state.nextId,
      userId, target, channelId, guildId,
      what: text, repeat: REPEAT_DAYS[repeat] ? repeat : 'none',
      dueAt, createdAt: current, attempts: 0,
    };
    state.nextId += 1;
    state.reminders.push(reminder);
    await save();
    return { reminder };
  }

  // Removes a reminder its owner (or a moderator) cancels. Returns the removed reminder or an error.
  async function cancelReminder(id, userId, canManage = false) {
    const reminder = state.reminders.find(item => item.id === id);
    if (!reminder || (reminder.userId !== userId && !canManage)) return { error: `You have no reminder #${id}. See \`/remind list\`.` };
    state.reminders = state.reminders.filter(item => item !== reminder);
    await save();
    return { reminder };
  }

  function buildReminderMessage(reminder, late) {
    const embed = new EmbedBuilder()
      .setColor(0xf5a623)
      .setTitle('⏰ Reminder')
      .setDescription(reminder.what)
      .setFooter({ text: `Reminder #${reminder.id}${reminder.repeat !== 'none' ? ` · repeats ${reminder.repeat}` : ''}` })
      .setTimestamp(new Date(reminder.createdAt));
    if (late) embed.addFields({ name: 'Late', value: `This was due ${stamp(reminder.dueAt, 'R')}, while the bot was offline.` });
    return embed;
  }

  async function deliver(reminder) {
    const late = now() - reminder.dueAt > 2 * 60_000;
    const embed = buildReminderMessage(reminder, late);
    if (reminder.target === 'user') {
      try {
        const user = await client.users.fetch(reminder.userId);
        await user.send({ embeds: [embed] });
        return;
      } catch (error) {
        // DMs closed: fall back to the channel where the reminder was set.
        console.log(`Reminder #${reminder.id}: DM failed (${error.message}), posting in its channel.`);
      }
    }
    const channel = await client.channels.fetch(reminder.channelId);
    if (!channel?.isTextBased() || typeof channel.send !== 'function') throw new Error(`Channel ${reminder.channelId} is not available.`);
    const content = reminder.target === 'user' ? `<@${reminder.userId}>` : `Reminder from <@${reminder.userId}>:`;
    await channel.send({
      content,
      embeds: [embed],
      allowedMentions: { users: reminder.target === 'user' ? [reminder.userId] : [] },
    });
  }

  // Sends every due reminder; repeating ones move to their next time.
  async function checkDue() {
    if (checking) return;
    checking = true;
    try {
      const current = now();
      const due = state.reminders.filter(reminder => reminder.dueAt <= current).sort((a, b) => a.dueAt - b.dueAt);
      for (const reminder of due) {
        try {
          await deliver(reminder);
        } catch (error) {
          reminder.attempts = (reminder.attempts || 0) + 1;
          console.error(`Failed to send reminder #${reminder.id} (attempt ${reminder.attempts}):`, error.message);
          if (reminder.attempts < MAX_ATTEMPTS) {
            await save();
            continue;
          }
        }
        const next = nextOccurrence(reminder, now(), timeZone);
        if (next) {
          reminder.dueAt = next;
          reminder.attempts = 0;
        } else {
          state.reminders = state.reminders.filter(item => item !== reminder);
        }
        await save();
      }
    } finally {
      checking = false;
    }
  }

  async function handleSet(interaction, subcommand) {
    let channelId = interaction.channelId;
    if (subcommand === 'channel') {
      const channel = interaction.options.getChannel('channel') || interaction.channel;
      const member = interaction.member;
      const botMember = interaction.guild?.members.me;
      if (!channel?.isTextBased?.() || !interaction.guild) {
        await interaction.reply({ content: 'Pick a text channel in this server.', flags: MessageFlags.Ephemeral });
        return;
      }
      if (!channel.permissionsFor(member)?.has(PermissionFlagsBits.SendMessages)) {
        await interaction.reply({ content: `You can't post in ${channel}, so I can't remind it for you.`, flags: MessageFlags.Ephemeral });
        return;
      }
      if (botMember && !channel.permissionsFor(botMember)?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
        await interaction.reply({ content: `I can't send messages with embeds in ${channel}.`, flags: MessageFlags.Ephemeral });
        return;
      }
      channelId = channel.id;
    }

    const result = await addReminder({
      userId: interaction.user.id,
      target: subcommand === 'channel' ? 'channel' : 'user',
      channelId,
      guildId: interaction.guildId,
      when: interaction.options.getString('when', true),
      what: interaction.options.getString('what', true),
      repeat: interaction.options.getString('repeat') || 'none',
    });
    if (result.error) {
      await interaction.reply({ content: result.error, flags: MessageFlags.Ephemeral });
      return;
    }
    const { reminder } = result;
    const where = reminder.target === 'channel' ? `in <#${reminder.channelId}>` : 'by DM';
    const repeat = reminder.repeat !== 'none' ? `, then ${reminder.repeat === 'daily' ? 'every day' : 'every week'}` : '';
    await interaction.reply({
      content: `⏰ Reminder #${reminder.id} set for ${stamp(reminder.dueAt, 'F')} (${stamp(reminder.dueAt, 'R')}) ${where}${repeat}.`,
      flags: reminder.target === 'user' ? MessageFlags.Ephemeral : undefined,
      allowedMentions: { parse: [] },
    });
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'me' || subcommand === 'channel') {
      await handleSet(interaction, subcommand);
      return;
    }
    if (subcommand === 'list') {
      const mine = userReminders(interaction.user.id);
      const embed = new EmbedBuilder()
        .setColor(0xf5a623)
        .setTitle('Your reminders')
        .setDescription(mine.length ? mine.map(describeReminder).join('\n\n').slice(0, 4000) : 'No reminders. Set one with `/remind me`.');
      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      return;
    }
    if (subcommand === 'cancel') {
      const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) ?? false;
      const result = await cancelReminder(interaction.options.getInteger('id', true), interaction.user.id, canManage);
      await interaction.reply({
        content: result.error || `Cancelled reminder #${result.reminder.id}: ${result.reminder.what.slice(0, 200)}`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    }
  }

  async function autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const choices = userReminders(interaction.user.id)
      .filter(reminder => !typed || String(reminder.id).startsWith(typed) || reminder.what.toLowerCase().includes(typed))
      .slice(0, 25)
      .map(reminder => {
        const when = new Date(reminder.dueAt).toLocaleString('en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' });
        return { name: `#${reminder.id} ${when} - ${reminder.what}`.slice(0, 100), value: reminder.id };
      });
    await interaction.respond(choices);
  }

  function handleInteraction(interaction) {
    if (interaction.commandName !== remindCommand.name) return;
    if (interaction.isAutocomplete()) {
      void autocomplete(interaction).catch(error => {
        console.error('Failed to suggest reminders:', error);
      });
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    console.log(`Received /remind ${interaction.options.getSubcommand()}.`);
    void handle(interaction).catch(error => {
      console.error('Failed to handle /remind:', error);
    });
  }

  function initialize() {
    void checkDue().catch(error => {
      console.error('Failed to check reminders during initialization:', error);
    });
    setInterval(() => {
      void checkDue().catch(error => {
        console.error('Failed to check reminders:', error);
      });
    }, CHECK_INTERVAL_MS).unref();
    return registerCommands();
  }

  return { initialize, handleInteraction, addReminder, cancelReminder, checkDue, userReminders };
}
