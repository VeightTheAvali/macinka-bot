import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { isDeveloper, replyNotDeveloper } from '../../lib/developers.js';
import { formatVersion, readGitVersion } from '../../lib/git.js';
import { createInstanceRegistry } from './instances.js';

const HEARTBEAT_MS = 60_000;

export const statusCommand = new SlashCommandBuilder()
  .setName('status')
  .setDescription('Developers: uptime, memory, running version and how many bot instances are online');

export function formatDuration(milliseconds) {
  let seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const parts = [];
  for (const [label, size] of [['d', 86_400], ['h', 3_600], ['m', 60]]) {
    const count = Math.floor(seconds / size);
    if (count > 0) parts.push(`${count}${label}`);
    seconds %= size;
  }
  return parts.join(' ') || `${seconds}s`;
}

function megabytes(bytes) {
  return `${Math.round(bytes / 1024 / 1024)} MB`;
}

function timestamp(value, style = 'R') {
  return `<t:${Math.floor(Date.parse(value) / 1000)}:${style}>`;
}

function describeInstance(instance, ownId) {
  const who = instance.id === ownId ? '**this one**' : '**another one**';
  const commit = instance.commit ? ` \`${instance.commit}\`` : '';
  return `• ${who}: ${instance.host} (pid ${instance.pid})${commit}, started ${timestamp(instance.startedAt)}`;
}

export function createStatusEmbed({
  version,
  instances,
  ownId,
  uptimeMs,
  readyAt,
  memory,
  ping,
  nodeVersion,
}) {
  const extra = instances.length > 1;
  const instanceLines = instances.map(instance => describeInstance(instance, ownId));
  if (extra) {
    instanceLines.push('⚠️ More than one copy of the bot is running, so every command is answered twice. Stop the extra one.');
  }

  return new EmbedBuilder()
    .setTitle(extra ? 'Bot status: ⚠️ several instances' : 'Bot status: 🟢 online')
    .setColor(extra ? 0xf0a020 : 0x2ecc71)
    .addFields(
      {
        name: 'Version',
        value: `${formatVersion(version)}${version?.committedAt ? `\nCommitted ${timestamp(version.committedAt)}` : ''}`.slice(0, 1024),
      },
      {
        name: 'Uptime',
        value: `${formatDuration(uptimeMs)}${readyAt ? `, connected to Discord ${timestamp(readyAt.toISOString())}` : ''}`,
        inline: true,
      },
      {
        name: 'Memory',
        value: `${megabytes(memory.rss)} RSS, heap ${megabytes(memory.heapUsed)} / ${megabytes(memory.heapTotal)}`,
        inline: true,
      },
      {
        name: 'Discord ping',
        value: ping >= 0 ? `${Math.round(ping)} ms` : 'not measured yet',
        inline: true,
      },
      {
        name: `Instances online (${instances.length})`,
        value: instanceLines.join('\n').slice(0, 1024) || 'unknown',
      },
    )
    .setFooter({ text: `Node ${nodeVersion}` });
}

export function createDevStatusFeature(client, {
  notify = async () => {},
  readVersion = () => readGitVersion(),
  createRegistry = info => createInstanceRegistry({ info }),
  heartbeatMs = HEARTBEAT_MS,
  memoryUsage = () => process.memoryUsage(),
  uptimeMs = () => process.uptime() * 1000,
} = {}) {
  let version = null;
  let registry;
  let heartbeatTimer;
  const reportedInstances = new Set();
  const ready = (async () => {
    version = await readVersion();
    registry = createRegistry({ commit: version?.shortCommit ?? null });
  })();

  async function warnAboutOthers(online) {
    const others = online.filter(instance => instance.id !== registry.instanceId);
    for (const other of others) {
      if (reportedInstances.has(other.id)) continue;
      reportedInstances.add(other.id);
      await notify([
        '⚠️ Another copy of the bot is running at the same time, so commands get answered twice.',
        `This one: ${registry.instanceId}. Other one: ${other.id} (${other.host}, pid ${other.pid}${other.commit ? `, \`${other.commit}\`` : ''}), started ${timestamp(other.startedAt)}.`,
        'Stop one of them; /status shows which are online.',
      ].join('\n'));
    }
  }

  async function heartbeat() {
    await ready;
    const online = await registry.heartbeat();
    await warnAboutOthers(online);
    return online;
  }

  async function initialize() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Status command registration');
    await channel.guild.commands.create(statusCommand.toJSON());
  }

  function start() {
    if (heartbeatTimer) return;
    const beat = () => {
      void heartbeat().catch(error => {
        console.error('Failed to save the instance heartbeat:', error);
      });
    };
    beat();
    heartbeatTimer = setInterval(beat, heartbeatMs);
    heartbeatTimer.unref?.();
  }

  async function stop() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = undefined;
    await ready;
    await registry.remove();
  }

  async function replyWithStatus(interaction) {
    if (!isDeveloper(interaction)) {
      await replyNotDeveloper(interaction);
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await ready;
    let instances;
    try {
      instances = await registry.list();
    } catch (error) {
      console.error('Failed to read online instances for /status:', error);
      instances = [];
    }
    await interaction.editReply({
      embeds: [createStatusEmbed({
        version,
        instances,
        ownId: registry.instanceId,
        uptimeMs: uptimeMs(),
        readyAt: client.readyAt ?? null,
        memory: memoryUsage(),
        ping: client.ws?.ping ?? -1,
        nodeVersion: process.version,
      })],
    });
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.commandName !== statusCommand.name) return;
    console.log('Received /status.');
    void replyWithStatus(interaction).catch(error => {
      console.error('Failed to reply to /status:', error);
    });
  }

  return {
    initialize,
    start,
    stop,
    heartbeat,
    handleInteraction,
    getVersion: async () => {
      await ready;
      return version;
    },
  };
}
