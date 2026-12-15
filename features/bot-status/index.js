import { existsSync, unlinkSync } from 'node:fs';
import { CHANNELS } from '../../lib/config.js';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

const STATE_PATH = '.bot-status-state.json';
const SHUTDOWN_REQUEST_PATH = '.bot-shutdown-request';

function discordTimestamp(value) {
  return `<t:${Math.floor(Date.parse(value) / 1000)}:F>`;
}

function formatDuration(milliseconds) {
  let seconds = Math.floor(milliseconds / 1000);
  const units = [
    ['d', 86_400],
    ['h', 3_600],
    ['m', 60],
  ];
  const parts = [];

  for (const [label, unitSeconds] of units) {
    const count = Math.floor(seconds / unitSeconds);
    if (count > 0) {
      parts.push(`${count}${label}`);
      seconds %= unitSeconds;
    }
  }

  return parts.join(' ') || 'less than a minute';
}

function onlineMessage(state) {
  const lines = [
    '## Bot status: 🟢 Online',
    `Started: ${discordTimestamp(state.startedAt)}.`,
  ];

  if (state.previousOutage) {
    const { since, durationMs, unexpected } = state.previousOutage;
    lines.push(
      `Previous outage: ${discordTimestamp(since)} to ${discordTimestamp(state.startedAt)} ` +
      `(${formatDuration(durationMs)}${unexpected ? '; estimated from the last heartbeat' : ''}).`,
    );
  }

  return lines.join('\n');
}

function offlineMessage(state) {
  return [
    '## Bot status: 🔴 Offline',
    `Went offline: ${discordTimestamp(state.offlineAt)}.`,
    `Last started: ${discordTimestamp(state.startedAt)}.`,
    'The next startup will update this message with the downtime.',
  ].join('\n');
}

function unlinkIfPresent(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export function createBotStatusFeature(client, {
  channelId = CHANNELS.botStatus,
  statePath = STATE_PATH,
  shutdownRequestPath = SHUTDOWN_REQUEST_PATH,
  now = () => new Date(),
} = {}) {
  let state;
  let channel;
  let message;
  let initializationPromise;
  let statusQueue = Promise.resolve();
  let lastStatusContent;

  function queueStatusTask(task) {
    const queued = statusQueue.then(task);
    statusQueue = queued.catch(() => {});
    return queued;
  }

  async function getChannel() {
    const statusChannel = await client.channels.fetch(channelId);
    if (!statusChannel?.isTextBased() || typeof statusChannel.send !== 'function') {
      throw new Error(`Bot status channel ${channelId} is not a text channel.`);
    }
    return statusChannel;
  }

  async function getStatusMessage() {
    if (!channel) channel = await getChannel();
    if (message) return message;

    if (state?.messageId) {
      try {
        message = await channel.messages.fetch(state.messageId);
      } catch (error) {
        if (error.code !== 10008) throw error;
      }
    }

    return message;
  }

  async function saveStatus(content) {
    lastStatusContent = content;
    const existing = await getStatusMessage();
    if (existing) {
      message = await existing.edit(content);
    } else {
      message = await channel.send(content);
      state.messageId = message.id;
      await writeJsonState(statePath, state);
    }

    state.messageId = message.id;
    await writeJsonState(statePath, state);
  }

  async function recreateStatus(content) {
    const existing = await getStatusMessage();
    if (existing) await existing.delete();
    message = undefined;
    delete state.messageId;
    await writeJsonState(statePath, state);
    await saveStatus(content);
  }

  async function initialize() {
    if (initializationPromise) return initializationPromise;
    if (state?.status === 'online') return;

    initializationPromise = (async () => {
      const previous = await readJsonState(statePath) || {};
      const startedAt = now().toISOString();
      const previousOfflineAt = previous.status === 'offline'
        ? previous.offlineAt
        : previous.lastHeartbeatAt;

      state = {
        ...previous,
        status: 'online',
        startedAt,
        lastHeartbeatAt: startedAt,
        offlineAt: undefined,
        previousOutage: previousOfflineAt
          ? {
            since: previousOfflineAt,
            durationMs: Math.max(0, Date.parse(startedAt) - Date.parse(previousOfflineAt)),
            unexpected: previous.status !== 'offline',
          }
          : null,
      };

      await queueStatusTask(() => recreateStatus(onlineMessage(state)));
    })();

    try {
      await initializationPromise;
    } finally {
      initializationPromise = undefined;
    }
  }

  async function stop() {
    try {
      if (initializationPromise) await initializationPromise;
      if (!state || state.status !== 'online') await initialize();

      await queueStatusTask(async () => {
        const offlineAt = now().toISOString();
        state.status = 'offline';
        state.offlineAt = offlineAt;
        state.lastHeartbeatAt = offlineAt;
        await saveStatus(offlineMessage(state));
      });
    } finally {
      unlinkIfPresent(shutdownRequestPath);
    }
  }

  function handleMessageCreate(createdMessage) {
    if ((createdMessage.channelId ?? createdMessage.channel?.id) !== channelId) return Promise.resolve();

    return queueStatusTask(async () => {
      if (state?.status !== 'online') return;
      if (
        createdMessage.id === state.messageId
        || (
          createdMessage.author?.id === client.user?.id
          && createdMessage.content === lastStatusContent
        )
      ) return;
      await recreateStatus(onlineMessage(state));
    });
  }

  async function heartbeat() {
    if (state?.status !== 'online') return;
    state.lastHeartbeatAt = now().toISOString();
    await writeJsonState(statePath, state);
  }

  return {
    initialize,
    stop,
    heartbeat,
    handleMessageCreate,
    shutdownRequested: () => existsSync(shutdownRequestPath),
  };
}
