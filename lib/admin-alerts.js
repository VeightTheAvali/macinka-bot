import { getTextChannel } from './discord-channels.js';

const MAX_ERROR_MESSAGE_LENGTH = 1_900;
const ERROR_ALERT_COOLDOWN_MS = 5 * 60 * 1000;

function formatErrorValue(value) {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (value && typeof value === 'object' && typeof value.message === 'string') {
    return `${value.name || 'Error'}: ${value.message}`;
  }
  return typeof value === 'string' ? value : String(value);
}

export function formatAdminError(args) {
  const details = args.map(formatErrorValue).join(' ');
  return `🚨 Bot error:\n${details}`.slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

export function createAdminAlerts(client, {
  channelId,
  logError = console.error,
} = {}) {
  let ready = false;
  const pendingErrors = [];
  const lastReportedAtByMessage = new Map();
  let sendQueue = Promise.resolve();

  function enqueue(content) {
    const sending = sendQueue.then(async () => {
      const channel = await getTextChannel(client, channelId, 'Admin alerts');
      await channel.send({ content, allowedMentions: { parse: [] } });
    });
    sendQueue = sending.catch(error => {
      logError('Failed to send an admin alert:', error);
    });
    return sending;
  }

  function reportError(args) {
    const message = formatAdminError(args);
    const now = Date.now();
    const lastReportedAt = lastReportedAtByMessage.get(message);
    if (lastReportedAt !== undefined && now - lastReportedAt < ERROR_ALERT_COOLDOWN_MS) return;
    lastReportedAtByMessage.set(message, now);
    if (!ready) {
      pendingErrors.push(message);
      return;
    }
    void enqueue(message).catch(() => {});
  }

  async function markReady() {
    ready = true;
    const errors = pendingErrors.splice(0);
    await Promise.all(errors.map(message => enqueue(message).catch(() => {})));
  }

  function sendMemoryUsage(content) {
    return enqueue(content);
  }

  return { markReady, reportError, sendMemoryUsage, send: enqueue };
}
