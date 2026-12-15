import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createStickyFeature, stickyCommand } from './index.js';

async function setup(t, initialTime = 0) {
  const directory = mkdtempSync(join(tmpdir(), 'sticky-'));
  const statePath = join(directory, 'stickies.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  let currentTime = initialTime;
  let nextMessageId = 0;
  const messages = new Map();
  const operations = [];
  const timers = [];
  const channel = {
    id: 'sticky-channel',
    isTextBased: () => true,
    messages: {
      fetch: async id => {
        const message = messages.get(id);
        if (!message) throw Object.assign(new Error('Unknown message'), { code: 10008 });
        return message;
      },
    },
    send: async payload => {
      const id = `sticky-message-${++nextMessageId}`;
      const message = {
        id,
        payload,
        delete: async () => {
          operations.push({ type: 'delete', id });
          messages.delete(id);
        },
      };
      operations.push({ type: 'send', id, payload });
      messages.set(id, message);
      return message;
    },
  };
  const guild = {
    ownerId: 'owner',
    commands: { create: async command => command },
  };
  const home = { ...channel, guild, guildId: 'guild' };
  const client = {
    channels: { fetch: async id => (id === channel.id ? channel : home) },
  };
  const feature = await createStickyFeature(client, {
    statePath,
    now: () => currentTime,
    setTimeoutImpl: (callback, delay) => {
      const timer = { callback, delay, cleared: false, unref() {} };
      timers.push(timer);
      return timer;
    },
    clearTimeoutImpl: timer => { timer.cleared = true; },
  });

  return {
    feature,
    channel,
    guild,
    operations,
    timers,
    statePath,
    setTime: value => { currentTime = value; },
  };
}

function commandInteraction(guild, channel, {
  action = 'set',
  userId = 'moderator',
  manageMessages = true,
  duration = '1h',
  content = '**Important**\n[Read more](https://example.com)',
} = {}) {
  const replies = [];
  return {
    replies,
    interaction: {
      guild,
      channel,
      user: { id: userId },
      memberPermissions: { has: () => manageMessages },
      inGuild: () => true,
      isChatInputCommand: () => true,
      commandName: 'sticky',
      options: {
        getSubcommand: () => action,
        getChannel: () => channel,
        getString: name => (name === 'duration' ? duration : content),
      },
      reply: async payload => replies.push(payload),
    },
  };
}

function userMessage(channel, { bot = false } = {}) {
  return {
    guild: {},
    channel,
    channelId: channel.id,
    author: { bot },
  };
}

test('only moderators and the owner can set Markdown stickies', async t => {
  const { feature, guild, channel, operations } = await setup(t);

  const denied = commandInteraction(guild, channel, { userId: 'member', manageMessages: false });
  await feature.handleInteraction(denied.interaction);
  assert.match(denied.replies[0].content, /Only moderators or the server owner/);
  assert.equal(operations.length, 0);

  const owner = commandInteraction(guild, channel, { userId: 'owner', manageMessages: false });
  await feature.handleInteraction(owner.interaction);

  assert.equal(operations[0].type, 'send');
  assert.equal(operations[0].payload.content, '**Important**\n[Read more](https://example.com)');
  assert.deepEqual(operations[0].payload.allowedMentions, { parse: [] });
  assert.match(owner.replies[0].content, /for 1h/);
});

test('reposts after human messages, ignores bot messages, and deletes the sticky at expiry', async t => {
  const { feature, guild, channel, operations, timers, setTime, statePath } = await setup(t);
  await feature.handleInteraction(commandInteraction(guild, channel, { duration: '1m' }).interaction);
  assert.equal(operations.filter(operation => operation.type === 'send').length, 1);
  const activeSticky = feature.stickies[channel.id];
  assert.equal(activeSticky.expiresAt, 60_000);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).stickies[channel.id].content, '**Important**\n[Read more](https://example.com)');

  await feature.handleMessageCreate(userMessage(channel));
  assert.deepEqual(operations.map(operation => operation.type), ['send', 'delete', 'send']);
  await feature.handleMessageCreate(userMessage(channel, { bot: true }));
  assert.equal(operations.length, 3);

  setTime(60_000);
  await timers[0].callback();
  assert.equal(feature.stickies[channel.id], undefined);
  assert.deepEqual(operations.map(operation => operation.type), ['send', 'delete', 'send', 'delete']);
});

test('removes a channel sticky and rejects durations outside the supported range', async t => {
  const { feature, guild, channel, operations } = await setup(t);
  const invalid = commandInteraction(guild, channel, { duration: '30s' });
  await feature.handleInteraction(invalid.interaction);
  assert.match(invalid.replies[0].content, /between 1 minute and 30 days/);
  assert.equal(operations.length, 0);

  await feature.handleInteraction(commandInteraction(guild, channel).interaction);
  const removal = commandInteraction(guild, channel, { action: 'remove' });
  await feature.handleInteraction(removal.interaction);
  assert.equal(feature.stickies[channel.id], undefined);
  assert.deepEqual(operations.map(operation => operation.type), ['send', 'delete']);
  assert.match(removal.replies[0].content, /Removed the sticky message/);
});

test('registers the sticky slash command for Manage Messages users', () => {
  assert.equal(stickyCommand.name, 'sticky');
  assert.ok(stickyCommand.default_member_permissions);
});
