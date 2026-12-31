import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAutoReactFeature, parseEmoteList } from './index.js';

const tempPath = () => join(mkdtempSync(join(tmpdir(), 'auto-react-')), 'auto-react.json');

function dispatch(feature, {
  subcommand,
  emotes,
  channel = null,
  channelId = 'ch-1',
  userId = 'mod-1',
  ownerId = 'owner-1',
  canManage = true,
} = {}) {
  return new Promise(resolve => {
    feature.handleInteraction({
      isChatInputCommand: () => true,
      commandName: 'autoreact',
      channelId,
      channel: { id: channelId },
      guild: { ownerId },
      user: { id: userId, tag: `${userId}#0` },
      memberPermissions: { has: () => canManage },
      options: {
        getSubcommand: () => subcommand,
        getString: () => emotes,
        getChannel: () => channel,
      },
      reply: async payload => resolve(payload),
    });
  });
}

test('parses unicode and custom emotes, deduplicates, and flags invalid tokens', () => {
  const parsed = parseEmoteList('👍, 🔥 <:paw:123456789012345678> 👍 <a:spin:987654321098765432>');
  assert.deepEqual(parsed.invalid, []);
  assert.deepEqual(parsed.emotes, ['👍', '🔥', '<:paw:123456789012345678>', '<a:spin:987654321098765432>']);

  const bad = parseEmoteList('👍 hello :notanemote:');
  assert.deepEqual(bad.emotes, ['👍']);
  assert.deepEqual(bad.invalid, ['hello', ':notanemote:']);
});

test('restricts /autoreact to moderators and the guild owner', async () => {
  const feature = await createAutoReactFeature({}, { statePath: tempPath() });
  const denied = await dispatch(feature, { subcommand: 'set', emotes: '👍', canManage: false });
  assert.equal(denied.flags, 64);
  assert.match(denied.content, /Manage Messages permission/);

  const ownerAllowed = await dispatch(feature, {
    subcommand: 'set',
    emotes: '👍',
    userId: 'owner-1',
    ownerId: 'owner-1',
    canManage: false,
  });
  assert.match(ownerAllowed.content, /Auto-react set for <#ch-1>/);
});

test('sets, persists, lists, removes, and reacts to messages in configured channels', async () => {
  const statePath = tempPath();
  const feature = await createAutoReactFeature({}, { statePath });

  const setReply = await dispatch(feature, {
    subcommand: 'set',
    emotes: '👍 ❤️ <:paw:123456789012345678>',
    channel: { id: 'ch-art' },
  });
  assert.equal(setReply.flags, 64);
  assert.match(setReply.content, /<#ch-art>: 👍 ❤️ <:paw:123456789012345678>/);

  const listReply = await dispatch(feature, { subcommand: 'list' });
  assert.match(listReply.content, /<#ch-art>: 👍 ❤️ <:paw:123456789012345678>/);

  // Reload from disk to verify persistence.
  const reloaded = await createAutoReactFeature({}, { statePath });

  const reacted = [];
  await reloaded.handleMessageCreate({
    channelId: 'ch-art',
    author: { bot: false },
    react: async emote => { reacted.push(emote); },
  });
  assert.deepEqual(reacted, ['👍', '❤️', '<:paw:123456789012345678>']);

  // Ignores bots and unconfigured channels.
  const ignored = [];
  await reloaded.handleMessageCreate({
    channelId: 'ch-art',
    author: { bot: true },
    react: async emote => { ignored.push(emote); },
  });
  await reloaded.handleMessageCreate({
    channelId: 'ch-other',
    author: { bot: false },
    react: async emote => { ignored.push(emote); },
  });
  assert.deepEqual(ignored, []);

  const removed = await dispatch(reloaded, { subcommand: 'remove', channel: { id: 'ch-art' } });
  assert.match(removed.content, /Removed auto-react from <#ch-art>/);

  const afterRemove = [];
  await reloaded.handleMessageCreate({
    channelId: 'ch-art',
    author: { bot: false },
    react: async emote => { afterRemove.push(emote); },
  });
  assert.deepEqual(afterRemove, []);
});

test('skips deleted custom emojis and stops if the message was deleted', async () => {
  const feature = await createAutoReactFeature({}, { statePath: tempPath() });
  await dispatch(feature, { subcommand: 'set', emotes: '<:gone:123456789012345678> 👍 🔥', channel: { id: 'ch-1' } });

  const succeeded = [];
  await feature.handleMessageCreate({
    channelId: 'ch-1',
    author: { bot: false },
    react: async emote => {
      if (emote.includes('gone')) throw Object.assign(new Error('Unknown Emoji'), { code: 10014 });
      succeeded.push(emote);
    },
  });
  assert.deepEqual(succeeded, ['👍', '🔥']);

  const beforeDelete = [];
  await feature.handleMessageCreate({
    channelId: 'ch-1',
    author: { bot: false },
    react: async emote => {
      if (emote === '👍') throw Object.assign(new Error('Unknown Message'), { code: 10008 });
      beforeDelete.push(emote);
    },
  });
  assert.deepEqual(beforeDelete, ['<:gone:123456789012345678>']);
});
