import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, ROLE_IDS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { findFeatureChannel } from '../../lib/find-channel.js';
import { writeJsonState } from '../../lib/json-state.js';
import {
  birthdayInYear, daysUntilBirthday, isValidBirthday, isValidTimeZone, loadBirthdayState, localDateParts,
} from './data.js';

const STATE_PATH = fileURLToPath(new URL('../../.birthdays.json', import.meta.url));
const BIRTHDAY_CHANNEL_NAME = /^(birthday|birthdays)$/i;
const MAX_LISTED_BIRTHDAYS = 20;
const BIRTHDAY_COLOR = 0xf1a7b5;

export const birthdayCommand = new SlashCommandBuilder()
  .setName('birthday')
  .setDescription('Set and view community birthdays')
  .addSubcommand(subcommand => subcommand
    .setName('set')
    .setDescription('Set your birthday (year is not stored)')
    .addIntegerOption(option => option.setName('month').setDescription('Birthday month').setMinValue(1).setMaxValue(12).setRequired(true))
    .addIntegerOption(option => option.setName('day').setDescription('Birthday day').setMinValue(1).setMaxValue(31).setRequired(true))
    .addStringOption(option => option.setName('timezone').setDescription('IANA timezone, e.g. Europe/Prague (default: server timezone)')))
  .addSubcommand(subcommand => subcommand
    .setName('remove')
    .setDescription('Remove your saved birthday'))
  .addSubcommand(subcommand => subcommand
    .setName('list')
    .setDescription('Show upcoming community birthdays'));

function isBirthdayToday(birthday, dateParts) {
  const occurrence = birthdayInYear(birthday.month, birthday.day, dateParts.year);
  return occurrence.month === dateParts.month && occurrence.day === dateParts.day;
}

function birthdayDateLabel(month, day) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
    .format(new Date(Date.UTC(2000, month - 1, day)));
}

export function buildBirthdayList(members, now = new Date(), defaultTimeZone = WEATHER_TIMEZONE) {
  return Object.entries(members)
    .map(([userId, birthday]) => {
      const timeZone = birthday.timeZone || defaultTimeZone;
      const localToday = localDateParts(now, timeZone);
      const next = daysUntilBirthday(birthday, localToday);
      return {
        userId,
        label: birthdayDateLabel(next.month, next.day),
        days: next.days,
      };
    })
    .sort((left, right) => left.days - right.days || left.userId.localeCompare(right.userId))
    .slice(0, MAX_LISTED_BIRTHDAYS);
}

export async function createBirthdayFeature(client, {
  statePath = STATE_PATH,
  channelId = CHANNELS.birthday,
  roleId = ROLE_IDS.birthday,
  defaultTimeZone = WEATHER_TIMEZONE,
  now = () => new Date(),
} = {}) {
  const state = await loadBirthdayState(statePath);
  let checking = false;
  let announcementChannel;
  let missingChannelReported = false;
  const roleErrors = new Map();
  const announcementErrors = new Map();

  async function save() {
    await writeJsonState(statePath, state);
  }

  async function homeChannel() {
    return getTextChannel(client, CHANNELS.wordleOutput, 'Birthday command registration');
  }

  async function registerCommands() {
    const channel = await homeChannel();
    await channel.guild.commands.create(birthdayCommand.toJSON());
  }

  async function getAnnouncementChannel(guild) {
    if (announcementChannel) return announcementChannel;
    announcementChannel = await findFeatureChannel(guild, channelId, BIRTHDAY_CHANNEL_NAME);
    if (!announcementChannel?.isTextBased() || typeof announcementChannel.send !== 'function') {
      announcementChannel = undefined;
      if (!missingChannelReported) {
        console.error('Birthday announcements need CHANNELS.birthday or a text channel named birthday/birthdays.');
        missingChannelReported = true;
      }
      return null;
    }
    missingChannelReported = false;
    return announcementChannel;
  }

  async function removeBirthdayRole(guild, userId, birthday) {
    if (birthday.birthdayRoleAddedByBot && birthday.birthdayRoleId) {
      const member = await guild.members.fetch(userId);
      if (member.roles.cache.has(birthday.birthdayRoleId)) {
        await member.roles.remove(birthday.birthdayRoleId, 'Birthday has ended');
      }
    }
    delete birthday.birthdayRoleDate;
    delete birthday.birthdayRoleId;
    delete birthday.birthdayRoleAddedByBot;
    await save();
  }

  async function syncBirthdayRole(guild, userId, birthday, dateParts, today) {
    if (birthday.birthdayRoleDate && dateParts.date > birthday.birthdayRoleDate) {
      await removeBirthdayRole(guild, userId, birthday);
    }
    if (!roleId || !today || birthday.birthdayRoleDate === dateParts.date) return;

    const member = await guild.members.fetch(userId);
    const alreadyHasRole = member.roles.cache.has(roleId);
    if (!alreadyHasRole) await member.roles.add(roleId, 'Birthday');
    birthday.birthdayRoleDate = dateParts.date;
    birthday.birthdayRoleId = roleId;
    birthday.birthdayRoleAddedByBot = !alreadyHasRole;
    await save();
  }

  function reportRoleError(userId, error) {
    const message = error?.message || String(error);
    if (roleErrors.get(userId) === message) return;
    roleErrors.set(userId, message);
    console.error(`Failed to update birthday role for member ${userId}:`, error);
  }

  async function checkSchedule() {
    if (checking || Object.keys(state.members).length === 0) return;
    checking = true;
    try {
      const home = await homeChannel();
      const guild = home.guild;
      let channel;
      let channelChecked = false;

      for (const [userId, birthday] of Object.entries(state.members)) {
        const timeZone = birthday.timeZone || defaultTimeZone;
        const dateParts = localDateParts(now(), timeZone);
        const today = isBirthdayToday(birthday, dateParts);

        try {
          await syncBirthdayRole(guild, userId, birthday, dateParts, today);
          roleErrors.delete(userId);
        } catch (error) {
          reportRoleError(userId, error);
        }

        if (!today || birthday.lastAnnouncedYear === dateParts.year) continue;
        try {
          if (!channelChecked) {
            channel = await getAnnouncementChannel(guild);
            channelChecked = true;
          }
          if (!channel) continue;

          const embed = new EmbedBuilder()
            .setColor(BIRTHDAY_COLOR)
            .setTitle('🎂 Happy birthday!')
            .setDescription(`<@${userId}> is celebrating today!`)
            .setFooter({ text: `Birthday in ${timeZone}` });
          await channel.send({
            embeds: [embed],
            allowedMentions: { users: [userId] },
          });
          birthday.lastAnnouncedYear = dateParts.year;
          await save();
          announcementErrors.delete(userId);
        } catch (error) {
          const message = error?.message || String(error);
          if (announcementErrors.get(userId) !== message) {
            announcementErrors.set(userId, message);
            console.error(`Failed to announce birthday for member ${userId}:`, error);
          }
        }
      }
    } finally {
      checking = false;
    }
  }

  async function setBirthday(interaction) {
    const month = interaction.options.getInteger('month', true);
    const day = interaction.options.getInteger('day', true);
    const requestedTimeZone = interaction.options.getString('timezone');
    const timeZone = requestedTimeZone || defaultTimeZone;
    if (!isValidBirthday(month, day)) {
      await interaction.reply({ content: 'That month and day are not a valid birthday.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!isValidTimeZone(timeZone)) {
      await interaction.reply({ content: 'Use a valid IANA timezone, such as `Europe/Prague`.', flags: MessageFlags.Ephemeral });
      return;
    }

    const previous = state.members[interaction.user.id];
    const birthday = {
      month,
      day,
      timeZone,
      ...(previous?.birthdayRoleDate ? {
        birthdayRoleDate: previous.birthdayRoleDate,
        birthdayRoleId: previous.birthdayRoleId,
        birthdayRoleAddedByBot: previous.birthdayRoleAddedByBot,
      } : {}),
    };
    if (previous?.month === month && previous?.day === day && Number.isInteger(previous.lastAnnouncedYear)) {
      birthday.lastAnnouncedYear = previous.lastAnnouncedYear;
    }
    state.members[interaction.user.id] = birthday;
    await save();
    await interaction.reply({
      content: `Saved your birthday as **${birthdayDateLabel(month, day)}** (${timeZone}).`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function removeBirthday(interaction) {
    const birthday = state.members[interaction.user.id];
    if (!birthday) {
      await interaction.reply({ content: 'You do not have a saved birthday.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (birthday.birthdayRoleAddedByBot && birthday.birthdayRoleId) {
      await removeBirthdayRole(interaction.guild, interaction.user.id, birthday);
    }
    delete state.members[interaction.user.id];
    await save();
    await interaction.reply({ content: 'Removed your saved birthday.', flags: MessageFlags.Ephemeral });
  }

  async function listBirthdays(interaction) {
    const upcoming = buildBirthdayList(state.members, now(), defaultTimeZone);
    if (upcoming.length === 0) {
      await interaction.reply({ content: 'No birthdays have been added yet.', flags: MessageFlags.Ephemeral });
      return;
    }
    const lines = upcoming.map(({ userId, label, days }) => (
      `🎂 <@${userId}> — **${label}** (${days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`})`
    ));
    await interaction.reply({
      content: `Upcoming birthdays:\n${lines.join('\n')}`,
      allowedMentions: { parse: [] },
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'set') return setBirthday(interaction);
    if (subcommand === 'remove') return removeBirthday(interaction);
    return listBirthdays(interaction);
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== birthdayCommand.name) return;
    void handle(interaction).catch(async error => {
      console.error('Failed to handle /birthday:', error);
      const reply = { content: 'Could not update birthday information. Please try again later.', flags: MessageFlags.Ephemeral };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(reply).catch(replyError => {
          console.error('Failed to report the /birthday error:', replyError);
        });
      } else {
        await interaction.reply(reply).catch(replyError => {
          console.error('Failed to report the /birthday error:', replyError);
        });
      }
    });
  }

  return { initialize: registerCommands, handleInteraction, checkSchedule };
}
