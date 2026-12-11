import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHANNELS } from '../../lib/config.js';
import { createGoonFeature } from './index.js';

function createStateDirectory() {
  return mkdtempSync(path.join(os.tmpdir(), 'goon-counter-'));
}

function createInteraction(commandName, userId = '123') {
  let reply;
  let deferred = false;
  return {
    commandName,
    user: { id: userId },
    isChatInputCommand: () => true,
    deferReply: async () => {
      deferred = true;
    },
    editReply: async payload => {
      reply = payload;
    },
    get replyPayload() {
      return reply;
    },
    get deferred() {
      return deferred;
    },
  };
}

test('increments and persists each user count independently', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    const feature = createGoonFeature({}, { statePath });
    const first = createInteraction('goon', '123');
    await feature.handleInteraction(first);
    assert.equal(first.deferred, true);
    assert.match(first.replyPayload.content, /1/);

    const second = createInteraction('goon', '456');
    await feature.handleInteraction(second);
    assert.match(second.replyPayload.content, /1/);

    const again = createInteraction('goon', '123');
    await feature.handleInteraction(again);
    assert.match(again.replyPayload.content, /2/);

    const restored = createGoonFeature({}, { statePath });
    const afterRestart = createInteraction('goon', '123');
    await restored.handleInteraction(afterRestart);
    assert.match(afterRestart.replyPayload.content, /3/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('leaderboard sorts by count and registers both slash commands to the bot guild', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    const registrations = [];
    const client = {
      channels: {
        fetch: async channelId => {
          assert.equal(channelId, CHANNELS.wordleOutput);
          return {
            isTextBased: () => true,
            send: async () => {},
            guild: {
              commands: {
                create: async command => registrations.push(command.name),
              },
            },
          };
        },
      },
    };
    const feature = createGoonFeature(client, { statePath });
    for (const [userId, count] of [['123', 2], ['456', 3]]) {
      for (let i = 0; i < count; i += 1) {
        await feature.handleInteraction(createInteraction('goon', userId));
      }
    }
    await feature.initialize();
    assert.deepEqual(registrations, ['goon', 'leaderboard']);

    const leaderboard = createInteraction('leaderboard');
    await feature.handleInteraction(leaderboard);
    assert.equal(leaderboard.deferred, true);
    assert.ok(leaderboard.replyPayload.content.indexOf('<@456>') < leaderboard.replyPayload.content.indexOf('<@123>'));
    assert.deepEqual(leaderboard.replyPayload.allowedMentions.parse, []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
