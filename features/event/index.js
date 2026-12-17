import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder,
} from 'discord.js';
import { fileURLToPath } from 'node:url';
import { CHANNELS, WEATHER_TIMEZONE } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';
import { parseWhen } from '../reminders/when.js';
import { MAX_SPOTS, canManage, join, kick, leave, maybe, newEvent, setSpots } from './events.js';

const STATE_PATH = fileURLToPath(new URL('../../.events.json', import.meta.url));
const CHECK_INTERVAL_MS = 30_000;
// Everyone with a spot is pinged this long before the start.
export const REMINDER_BEFORE_MS = 60 * 60_000;
// Events close (buttons removed) this long after they start.
const CLOSE_AFTER_MS = 6 * 60 * 60_000;
const MAX_AHEAD_MS = 366 * 86_400_000;
const WHEN_HELP = 'Try `tomorrow 18:00`, `friday 19:30`, `24.12. 18:00` or `2027-01-05 20:00`.';
const MOD_PERMISSION = PermissionFlagsBits.ManageEvents;

const stamp = (at, style) => `<t:${Math.floor(at / 1000)}:${style}>`;
const mentions = ids => ids.map(id => `<@${id}>`).join(', ');

function addDetailOptions(subcommand, required) {
  return subcommand
    .addStringOption(option => option.setName('title').setDescription('What is happening').setRequired(required).setMaxLength(100))
    .addStringOption(option => option.setName('when').setDescription('e.g. tomorrow 18:00, friday 19:30, 24.12. 18:00').setRequired(required).setMaxLength(60))
    .addIntegerOption(option => option.setName('spots').setDescription('How many people can come').setRequired(required).setMinValue(1).setMaxValue(MAX_SPOTS))
    .addStringOption(option => option.setName('where').setDescription('Place').setMaxLength(200))
    .addStringOption(option => option.setName('details').setDescription('Anything else people should know').setMaxLength(1000));
}

function idOption(subcommand) {
  return subcommand.addIntegerOption(option => option.setName('id').setDescription('Event number').setRequired(true).setAutocomplete(true));
}

export const eventCommand = new SlashCommandBuilder()
  .setName('event')
  .setDescription('Plan hangouts with a limited number of spots')
  .addSubcommand(subcommand => addDetailOptions(subcommand.setName('create').setDescription('Plan a hangout'), true))
  .addSubcommand(subcommand => subcommand.setName('list').setDescription('Show upcoming events'))
  .addSubcommand(subcommand => addDetailOptions(idOption(subcommand.setName('edit').setDescription('Change an event (host or Manage Events)')), false))
  .addSubcommand(subcommand => idOption(subcommand.setName('kick').setDescription('Remove someone from an event (host or Manage Events)'))
    .addUserOption(option => option.setName('member').setDescription('Who to remove').setRequired(true)))
  .addSubcommand(subcommand => idOption(subcommand.setName('cancel').setDescription('Cancel an event (host or Manage Events)')));

export function buildEventEmbed(event) {
  const statusLabel = { open: '', cancelled: ' (cancelled)', ended: ' (ended)' }[event.status] ?? '';
  const full = event.going.length >= event.spots;
  const embed = new EmbedBuilder()
    .setColor(event.status === 'cancelled' ? 0x95A5A6 : full ? 0xE67E22 : 0x2ECC71)
    .setTitle(`📅 ${event.title}${statusLabel}`.slice(0, 256))
    .addFields(
      { name: 'When', value: `${stamp(event.startsAt, 'F')} (${stamp(event.startsAt, 'R')})` },
      { name: `Going · ${event.going.length}/${event.spots} spots taken${full ? ' · full' : ''}`, value: event.going.length ? mentions(event.going).slice(0, 1024) : 'Nobody yet.' },
    )
    .setFooter({ text: `Event #${event.id} · reminder 1 hour before` });
  if (event.details) embed.setDescription(event.details);
  if (event.where) embed.spliceFields(1, 0, { name: 'Where', value: event.where });
  if (event.maybe.length) embed.addFields({ name: `Maybe · ${event.maybe.length}`, value: mentions(event.maybe).slice(0, 1024) });
  if (event.waitlist.length) embed.addFields({ name: `Waitlist · ${event.waitlist.length}`, value: event.waitlist.map((id, index) => `${index + 1}. <@${id}>`).join('\n').slice(0, 1024) });
  embed.addFields({ name: 'Host', value: `<@${event.hostId}>` });
  return embed;
}

export function buildEventButtons(event) {
  if (event.status !== 'open') return [];
  const full = event.going.length >= event.spots;
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`event:join:${event.id}`).setStyle(ButtonStyle.Success).setLabel(full ? 'Join waitlist' : 'Join'),
    new ButtonBuilder().setCustomId(`event:maybe:${event.id}`).setStyle(ButtonStyle.Secondary).setLabel('Maybe'),
    new ButtonBuilder().setCustomId(`event:leave:${event.id}`).setStyle(ButtonStyle.Danger).setLabel('Leave'),
  )];
}

export async function createEventFeature(client, {
  statePath = STATE_PATH,
  timeZone = WEATHER_TIMEZONE,
  now = () => Date.now(),
} = {}) {
  const saved = await readJsonState(statePath) || {};
  const state = { nextId: saved.nextId || 1, events: Array.isArray(saved.events) ? saved.events : [] };
  let queue = Promise.resolve();
  let checking = false;

  // State changes run one at a time so two quick clicks can't take the same last spot.
  function serial(task) {
    const run = queue.then(task);
    queue = run.catch(() => {});
    return run;
  }

  async function save() {
    await writeJsonState(statePath, state);
  }

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Event command registration');
    await channel.guild.commands.create(eventCommand.toJSON());
  }

  function findEvent(id) {
    return state.events.find(event => event.id === id) ?? null;
  }

  function upcoming() {
    return state.events.filter(event => event.status === 'open').sort((a, b) => a.startsAt - b.startsAt);
  }

  async function refreshMessage(event) {
    if (!event.messageId) return;
    const channel = await client.channels.fetch(event.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(event.messageId).catch(() => null);
    if (!message) return;
    await message.edit({ embeds: [buildEventEmbed(event)], components: buildEventButtons(event), allowedMentions: { parse: [] } });
  }

  async function dm(userId, content) {
    const user = await client.users.fetch(userId).catch(() => null);
    await user?.send({ content, allowedMentions: { parse: [] } }).catch(error => {
      console.error(`Could not DM ${userId} about an event:`, error.message);
    });
  }

  async function notifyPromoted(event, promoted = []) {
    for (const userId of promoted) {
      await dm(userId, `🎉 A spot opened up for **${event.title}** (${stamp(event.startsAt, 'F')}) and it's yours. Hit Leave on the event if you can't make it.`);
    }
  }

  function parseStart(when) {
    const current = now();
    const startsAt = parseWhen(when, current, timeZone);
    if (!startsAt) return { error: `I don't understand when \`${when}\` is. ${WHEN_HELP}` };
    if (startsAt <= current) return { error: 'That time has already passed.' };
    if (startsAt - current > MAX_AHEAD_MS) return { error: 'Events can be at most a year ahead.' };
    return { startsAt };
  }

  async function createEvent({ hostId, guildId, channel, title, when, spots, where, details }) {
    const parsed = parseStart(when);
    if (parsed.error) return parsed;
    const event = newEvent({ id: state.nextId++, hostId, guildId, channelId: channel.id, title, startsAt: parsed.startsAt, spots, where: where ?? '', details: details ?? '' });
    event.createdAt = now();
    // The host takes the first spot.
    join(event, hostId);
    state.events.push(event);
    await save();
    const message = await channel.send({ embeds: [buildEventEmbed(event)], components: buildEventButtons(event), allowedMentions: { parse: [] } });
    event.messageId = message.id;
    await save();
    return { event };
  }

  async function handleCreate(interaction) {
    const channel = interaction.channel;
    if (!interaction.guild || !channel?.isTextBased?.() || typeof channel.send !== 'function') {
      await interaction.reply({ content: 'Use this in a server text channel.', flags: MessageFlags.Ephemeral });
      return;
    }
    const result = await serial(() => createEvent({
      hostId: interaction.user.id,
      guildId: interaction.guildId,
      channel,
      title: interaction.options.getString('title', true),
      when: interaction.options.getString('when', true),
      spots: interaction.options.getInteger('spots', true),
      where: interaction.options.getString('where'),
      details: interaction.options.getString('details'),
    }));
    await interaction.reply({
      content: result.error || `Event #${result.event.id} is up. You have the first spot.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  async function handleList(interaction) {
    const events = upcoming().filter(event => event.guildId === interaction.guildId);
    const lines = events.slice(0, 15).map(event => {
      const link = event.messageId ? ` · [open](https://discord.com/channels/${event.guildId}/${event.channelId}/${event.messageId})` : '';
      return `**#${event.id} ${event.title}** ${stamp(event.startsAt, 'f')} (${stamp(event.startsAt, 'R')}) · ${event.going.length}/${event.spots}${link}`;
    });
    const embed = new EmbedBuilder()
      .setColor(0x2ECC71)
      .setTitle('Upcoming events')
      .setDescription(lines.length ? lines.join('\n').slice(0, 4000) : 'Nothing planned. Start one with `/event create`.');
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  async function manage(interaction, change) {
    const event = findEvent(interaction.options.getInteger('id', true));
    if (!event || event.guildId !== interaction.guildId) {
      await interaction.reply({ content: 'No event with that number.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!canManage(event, interaction.user.id, interaction.memberPermissions?.has(MOD_PERMISSION))) {
      await interaction.reply({ content: 'Only the host or members with Manage Events can do that.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (event.status !== 'open') {
      await interaction.reply({ content: `Event #${event.id} is already ${event.status}.`, flags: MessageFlags.Ephemeral });
      return;
    }
    const result = await serial(async () => {
      const outcome = await change(event);
      if (outcome.error) return outcome;
      await save();
      await refreshMessage(event);
      await notifyPromoted(event, outcome.promoted);
      return outcome;
    });
    await interaction.reply({ content: result.error || result.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }

  function handleEdit(interaction) {
    return manage(interaction, async event => {
      const title = interaction.options.getString('title');
      const when = interaction.options.getString('when');
      const spots = interaction.options.getInteger('spots');
      const where = interaction.options.getString('where');
      const details = interaction.options.getString('details');
      let promoted = [];
      let bumped = [];
      if (when) {
        const parsed = parseStart(when);
        if (parsed.error) return parsed;
        event.startsAt = parsed.startsAt;
        event.reminded = false;
      }
      if (title) event.title = title;
      if (where !== null) event.where = where;
      if (details !== null) event.details = details;
      if (spots) ({ promoted, bumped } = setSpots(event, spots));
      for (const userId of bumped) {
        await dm(userId, `The host cut the number of spots for **${event.title}**, so you're back on the waitlist. I'll DM you if a spot opens.`);
      }
      const people = [...new Set([...event.going, ...event.maybe])].filter(id => id !== interaction.user.id);
      if (when) {
        for (const userId of people) await dm(userId, `🕒 **${event.title}** moved to ${stamp(event.startsAt, 'F')}.`);
      }
      return { message: `Event #${event.id} updated.`, promoted };
    });
  }

  function handleKick(interaction) {
    const member = interaction.options.getUser('member', true);
    return manage(interaction, async event => {
      const result = kick(event, member.id);
      if (!result.changed) return { error: result.message };
      await dm(member.id, `You were removed from **${event.title}** by the host.`);
      return result;
    });
  }

  function handleCancel(interaction) {
    return manage(interaction, async event => {
      event.status = 'cancelled';
      const people = [...new Set([...event.going, ...event.maybe, ...event.waitlist])].filter(id => id !== interaction.user.id);
      for (const userId of people) await dm(userId, `❌ **${event.title}** (${stamp(event.startsAt, 'F')}) was cancelled.`);
      return { message: `Event #${event.id} cancelled. Everyone signed up was told.` };
    });
  }

  async function handleButton(interaction) {
    const [, action, rawId] = interaction.customId.split(':');
    const event = findEvent(Number(rawId));
    if (!event) {
      await interaction.reply({ content: 'This event no longer exists.', flags: MessageFlags.Ephemeral });
      return;
    }
    const act = { join, leave, maybe }[action];
    if (!act) return;
    const result = await serial(async () => {
      const outcome = act(event, interaction.user.id);
      if (outcome.changed) {
        await save();
        await notifyPromoted(event, outcome.promoted);
      }
      return outcome;
    });
    if (result.changed) {
      await interaction.update({ embeds: [buildEventEmbed(event)], components: buildEventButtons(event), allowedMentions: { parse: [] } });
      await interaction.followUp({ content: result.message, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content: result.message, flags: MessageFlags.Ephemeral });
    }
  }

  // Pings everyone with a spot an hour before, and closes events after they happened.
  async function checkDue() {
    if (checking) return;
    checking = true;
    try {
      const current = now();
      for (const event of state.events) {
        if (event.status !== 'open') continue;
        if (!event.reminded && event.startsAt - current <= REMINDER_BEFORE_MS) {
          event.reminded = true;
          await save();
          if (event.going.length && event.startsAt > current - CLOSE_AFTER_MS) {
            const channel = await client.channels.fetch(event.channelId).catch(() => null);
            await channel?.send({
              content: `⏰ **${event.title}** starts ${stamp(event.startsAt, 'R')}${event.where ? ` at ${event.where}` : ''}! ${mentions(event.going)}`.slice(0, 2000),
              allowedMentions: { users: event.going },
            }).catch(error => console.error(`Failed to send the reminder for event #${event.id}:`, error.message));
          }
        }
        if (current - event.startsAt >= CLOSE_AFTER_MS) {
          event.status = 'ended';
          await save();
          await refreshMessage(event).catch(error => console.error(`Failed to close event #${event.id}:`, error.message));
        }
      }
      // Forget events that finished more than 30 days ago.
      const cutoff = current - 30 * 86_400_000;
      const kept = state.events.filter(event => event.status === 'open' || event.startsAt > cutoff);
      if (kept.length !== state.events.length) {
        state.events = kept;
        await save();
      }
    } finally {
      checking = false;
    }
  }

  async function autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const choices = upcoming()
      .filter(event => event.guildId === interaction.guildId)
      .filter(event => !typed || String(event.id).startsWith(typed) || event.title.toLowerCase().includes(typed))
      .slice(0, 25)
      .map(event => {
        const when = new Date(event.startsAt).toLocaleString('en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' });
        return { name: `#${event.id} ${when} - ${event.title}`.slice(0, 100), value: event.id };
      });
    await interaction.respond(choices);
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    if (subcommand === 'create') return handleCreate(interaction);
    if (subcommand === 'list') return handleList(interaction);
    if (subcommand === 'edit') return handleEdit(interaction);
    if (subcommand === 'kick') return handleKick(interaction);
    if (subcommand === 'cancel') return handleCancel(interaction);
  }

  function handleInteraction(interaction) {
    if (interaction.isButton?.() && interaction.customId.startsWith('event:')) {
      void serialSafe(() => handleButton(interaction));
      return;
    }
    if (interaction.commandName !== eventCommand.name) return;
    if (interaction.isAutocomplete?.()) {
      void autocomplete(interaction).catch(error => console.error('Failed to suggest events:', error));
      return;
    }
    if (!interaction.isChatInputCommand?.()) return;
    console.log(`Received /event ${interaction.options.getSubcommand()}.`);
    void serialSafe(() => handle(interaction));
  }

  function serialSafe(task) {
    return task().catch(error => console.error('Failed to handle /event:', error));
  }

  function initialize() {
    void checkDue().catch(error => console.error('Failed to check events during initialization:', error));
    setInterval(() => {
      void checkDue().catch(error => console.error('Failed to check events:', error));
    }, CHECK_INTERVAL_MS).unref();
    return registerCommands();
  }

  return { initialize, handleInteraction, createEvent, checkDue, findEvent, handleButton };
}
