import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBotStatusFeature } from './index.js';

function setup(t, { previousState, initialTime = '2026-12-12T10:00:00.000Z' } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'bot-status-'));
  const statePath = join(directory, 'state.json');
  const shutdownRequestPath = join(directory, 'shutdown-request');
  if (previousState) writeFileSync(statePath, JSON.stringify(previousState));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  let currentTime = new Date(initialTime);
  let messageSequence = 0;
  let currentMessage;
  const messages = new Map();
  function createMessage(content) {
    const message = {
      id: `status-message-${++messageSequence}`,
      channelId: 'status-channel',
      author: { id: 'bot' },
      content,
      deleted: false,
      edit: async updatedContent => {
        message.content = updatedContent;
        return message;
      },
      delete: async () => {
        message.deleted = true;
        messages.delete(message.id);
      },
    };
    messages.set(message.id, message);
    currentMessage = message;
    return message;
  }
  const channel = {
    id: 'status-channel',
    isTextBased: () => true,
    send: async content => createMessage(content),
    messages: {
      fetch: async id => {
        const found = messages.get(id);
        if (!found) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
        return found;
      },
    },
  };
  const client = {
    user: { id: 'bot' },
    channels: {
      fetch: async id => {
        assert.equal(id, 'status-channel');
        return channel;
      },
    },
  };
  const feature = createBotStatusFeature(client, {
    channelId: 'status-channel',
    statePath,
    shutdownRequestPath,
    now: () => currentTime,
  });

  return {
    feature,
    get message() { return currentMessage; },
    statePath,
    shutdownRequestPath,
    setTime: value => { currentTime = new Date(value); },
  };
}

test('creates a status message and keeps it at the bottom, then updates it before shutdown', async t => {
  const context = setup(t);

  await context.feature.initialize();
  assert.match(context.message.content, /Bot status: 🟢 Online/);

  const originalMessage = context.message;
  await context.feature.handleMessageCreate({
    id: 'user-message',
    channelId: 'status-channel',
    author: { id: 'user' },
    content: 'A new message',
  });
  assert.equal(originalMessage.deleted, true);
  assert.notEqual(context.message.id, originalMessage.id);
  assert.equal(JSON.parse(readFileSync(context.statePath, 'utf8')).messageId, context.message.id);

  const beforeBotMessage = context.message;
  await context.feature.handleMessageCreate({
    id: 'github-update',
    channelId: 'status-channel',
    author: { id: 'bot' },
    content: 'New commit pushed',
  });
  assert.equal(beforeBotMessage.deleted, true);

  const stickyMessageId = context.message.id;
  await context.feature.handleMessageCreate(context.message);
  await context.feature.handleMessageCreate({
    id: 'outside-message',
    channelId: 'other-channel',
    author: { id: 'user' },
    content: 'Not in the status channel',
  });
  assert.equal(context.message.id, stickyMessageId);

  writeFileSync(context.shutdownRequestPath, 'stop');
  assert.equal(context.feature.shutdownRequested(), true);
  await context.feature.stop();

  assert.match(context.message.content, /Bot status: 🔴 Offline/);
  assert.equal(context.feature.shutdownRequested(), false);
  assert.equal(JSON.parse(readFileSync(context.statePath, 'utf8')).status, 'offline');
});

test('reports the estimated outage after an unclean stop', async t => {
  const context = setup(t, {
    previousState: {
      status: 'online',
      messageId: 'status-message',
      startedAt: '2026-12-12T08:00:00.000Z',
      lastHeartbeatAt: '2026-12-12T09:00:00.000Z',
    },
    initialTime: '2026-12-12T10:00:00.000Z',
  });

  await context.feature.initialize();

  assert.match(context.message.content, /Previous outage:/);
  assert.match(context.message.content, /1h; estimated from the last heartbeat/);
});
