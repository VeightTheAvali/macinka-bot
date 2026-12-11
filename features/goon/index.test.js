import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHANNELS, ROLE_IDS } from '../../lib/config.js';
import { createGoonFeature } from './index.js';

function createStateDirectory() {
  return mkdtempSync(path.join(os.tmpdir(), 'goon-counter-'));
}

function createGuild(memberIds = [], roleHolderIds = []) {
  const role = { id: ROLE_IDS.topGooner };
  const members = new Map(memberIds.map(id => {
    const assignedRoles = new Set(roleHolderIds.includes(id) ? [role.id] : []);
    return [id, {
      id,
      roles: {
        cache: { has: roleId => assignedRoles.has(roleId) },
        add: async assignedRole => assignedRoles.add(assignedRole.id),
        remove: async assignedRole => assignedRoles.delete(assignedRole.id),
      },
    }];
  }));
  return {
    commands: { create: async () => {} },
    roles: { fetch: async roleId => (roleId === role.id ? role : null) },
    members: { fetch: async id => (id ? members.get(id) : members) },
    memberCache: members,
  };
}

function createInteraction(commandName, userId = '123', guild = null) {
  let reply;
  let deferred = false;
  return {
    commandName,
    user: { id: userId },
    guild,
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
    const guild = createGuild(['123', '456']);
    const feature = createGoonFeature({}, { statePath });
    const first = createInteraction('goon', '123', guild);
    await feature.handleInteraction(first);
    assert.equal(first.deferred, true);
    assert.match(first.replyPayload.content, /1/);

    const second = createInteraction('goon', '456', guild);
    await feature.handleInteraction(second);
    assert.match(second.replyPayload.content, /1/);

    const again = createInteraction('goon', '123', guild);
    await feature.handleInteraction(again);
    assert.match(again.replyPayload.content, /2/);

    const restored = createGoonFeature({}, { statePath });
    const afterRestart = createInteraction('goon', '123', guild);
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
    const guild = createGuild(['123', '456']);
    const client = {
      channels: {
        fetch: async channelId => {
          assert.equal(channelId, CHANNELS.wordleOutput);
          return {
            isTextBased: () => true,
            send: async () => {},
            guild: {
              ...guild,
              commands: { create: async command => registrations.push(command.name) },
            },
          };
        },
      },
    };
    const feature = createGoonFeature(client, { statePath });
    for (const [userId, count] of [['123', 2], ['456', 3]]) {
      for (let i = 0; i < count; i += 1) {
        await feature.handleInteraction(createInteraction('goon', userId, guild));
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

test('moves the top-gooner role to the new leaderboard leader', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    writeFileSync(statePath, JSON.stringify({ 123: 1, 456: 2 }));
    const guild = createGuild(['123', '456'], ['456']);
    const feature = createGoonFeature({}, { statePath });

    await feature.handleInteraction(createInteraction('goon', '123', guild));

    const holders = [...guild.memberCache.values()]
      .filter(member => member.roles.cache.has(ROLE_IDS.topGooner))
      .map(member => member.id);
    assert.deepEqual(holders, ['123']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
