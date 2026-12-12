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
  let savedMessage;
  const message = {
    id: 'status-message',
    pinned: false,
    edit: async content => {
      message.content = content;
      return message;
    },
    pin: async () => {
      message.pinned = true;
      return message;
    },
  };
  const channel = {
    isTextBased: () => true,
    send: async content => {
      message.content = content;
      savedMessage = message;
      return message;
    },
    messages: {
      fetch: async id => {
        assert.equal(id, 'status-message');
        if (!savedMessage) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
        return savedMessage;
      },
    },
  };
  const client = { channels: { fetch: async () => channel } };
  const feature = createBotStatusFeature(client, {
    channelId: 'status-channel',
    statePath,
    shutdownRequestPath,
    now: () => currentTime,
  });

  return {
    feature,
    message,
    statePath,
    shutdownRequestPath,
    setTime: value => { currentTime = new Date(value); },
  };
}

test('creates and pins a status message, then updates it before shutdown', async t => {
  const { feature, message, statePath, shutdownRequestPath } = setup(t);

  await feature.initialize();
  assert.equal(message.pinned, true);
  assert.match(message.content, /Bot status: 🟢 Online/);

  writeFileSync(shutdownRequestPath, 'stop');
  assert.equal(feature.shutdownRequested(), true);
  await feature.stop();

  assert.match(message.content, /Bot status: 🔴 Offline/);
  assert.equal(feature.shutdownRequested(), false);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).status, 'offline');
});

test('reports the estimated outage after an unclean stop', async t => {
  const { feature, message } = setup(t, {
    previousState: {
      status: 'online',
      messageId: 'status-message',
      startedAt: '2026-12-12T08:00:00.000Z',
      lastHeartbeatAt: '2026-12-12T09:00:00.000Z',
    },
    initialTime: '2026-12-12T10:00:00.000Z',
  });

  await feature.initialize();

  assert.match(message.content, /Previous outage:/);
  assert.match(message.content, /1h; estimated from the last heartbeat/);
});
