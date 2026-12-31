import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { MessageFlags } from 'discord.js';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHANNELS, ROLE_IDS } from '../../lib/config.js';
import { buildLeaderboardEmbed, createGoonFeature } from './index.js';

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
  Object.defineProperty(role, 'members', {
    get: () => new Map([...members].filter(([, member]) => member.roles.cache.has(role.id))),
  });
  return {
    commands: { create: async () => {} },
    roles: { fetch: async roleId => (roleId === role.id ? role : null) },
    members: { fetch: async id => (id ? members.get(id) : members) },
    memberCache: members,
  };
}

function createInteraction(
  commandName,
  userId = '123',
  guild = null,
  { subcommand = 'use', targetId = userId, amount = 1, canModerate = true } = {},
) {
  let reply;
  let deferred = false;
  let deferredOptions;
  return {
    commandName,
    user: { id: userId },
    guild,
    memberPermissions: { has: () => canModerate },
    options: {
      getSubcommand: () => subcommand,
      getUser: () => ({ id: targetId }),
      getInteger: () => amount,
    },
    isChatInputCommand: () => true,
    deferReply: async options => {
      deferred = true;
      deferredOptions = options;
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
    get deferredOptions() {
      return deferredOptions;
    },
  };
}

test('increments and persists each user count independently', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    const guild = createGuild(['123', '456']);
    const feature = await createGoonFeature({}, { statePath });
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

    const restored = await createGoonFeature({}, { statePath });
    const afterRestart = createInteraction('goon', '123', guild);
    await restored.handleInteraction(afterRestart);
    assert.match(afterRestart.replyPayload.content, /3/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('records a UTC timestamp for each user count increment', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    const guild = createGuild(['123', '456']);
    const feature = await createGoonFeature({}, { statePath });
    await feature.handleInteraction(createInteraction('goon', '123', guild));
    await feature.handleInteraction(createInteraction('goon', '456', guild));
    await feature.handleInteraction(createInteraction('goon', '123', guild));

    const saved = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.deepEqual(saved.counts, { 123: 2, 456: 1 });
    assert.equal(saved.history['123'].length, 2);
    assert.equal(saved.history['456'].length, 1);
    for (const timestamps of Object.values(saved.history)) {
      for (const timestamp of timestamps) {
        assert.equal(new Date(timestamp).toISOString(), timestamp);
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('moderators can reset, decrease, increase, and set counts without changing usage history', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  const history = {
    123: ['2026-01-01T00:00:00.000Z'],
    456: ['2026-01-02T00:00:00.000Z'],
    789: ['2026-01-03T00:00:00.000Z'],
  };
  try {
    writeFileSync(statePath, JSON.stringify({
      counts: { 123: 5, 456: 4, 789: 1 },
      history,
    }));
    const guild = createGuild(['123', '456', '789']);
    const feature = await createGoonFeature({}, { statePath });

    await feature.handleInteraction(createInteraction('goon', '999', guild, {
      subcommand: 'increase', targetId: '123', amount: 2,
    }));
    await feature.handleInteraction(createInteraction('goon', '999', guild, {
      subcommand: 'decrease', targetId: '456', amount: 1,
    }));
    await feature.handleInteraction(createInteraction('goon', '999', guild, {
      subcommand: 'set', targetId: '789', amount: 6,
    }));
    await feature.handleInteraction(createInteraction('goon', '999', guild, {
      subcommand: 'reset', targetId: '123',
    }));

    const saved = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.deepEqual(saved.counts, { 456: 3, 789: 6 });
    assert.deepEqual(saved.history, history);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('restricts count changes to moderators and prevents decreasing below zero', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    writeFileSync(statePath, JSON.stringify({ counts: { 123: 1 }, history: {} }));
    const guild = createGuild(['123']);
    const feature = await createGoonFeature({}, { statePath });

    const denied = createInteraction('goon', '999', guild, {
      subcommand: 'increase', targetId: '123', amount: 1, canModerate: false,
    });
    await feature.handleInteraction(denied);
    assert.equal(denied.deferredOptions.flags, MessageFlags.Ephemeral);
    assert.match(denied.replyPayload.content, /Manage Messages/);

    const underflow = createInteraction('goon', '999', guild, {
      subcommand: 'decrease', targetId: '123', amount: 2,
    });
    await feature.handleInteraction(underflow);
    assert.match(underflow.replyPayload.content, /below zero/);
    assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')).counts, { 123: 1 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('leaderboard sorts by count, shows ranks, and registers /goon to the bot guild', async () => {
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
    const feature = await createGoonFeature(client, { statePath });
    for (const [userId, count] of [['123', 2], ['456', 3]]) {
      for (let i = 0; i < count; i += 1) {
        await feature.handleInteraction(createInteraction('goon', userId, guild));
      }
    }
    await feature.initialize();
    assert.deepEqual(registrations, ['goon']);

    const leaderboard = createInteraction('goon', '123', guild, { subcommand: 'leaderboard' });
    await feature.handleInteraction(leaderboard);
    assert.equal(leaderboard.deferred, true);
    assert.equal(leaderboard.deferredOptions, undefined);
    const description = leaderboard.replyPayload.embeds[0].toJSON().description;
    assert.match(description, /^👑 \*\*<@456> — 3\*\* · 🪨 Iron IV \(\d+ ELO\)\n🥈 <@123> — 2 · 🪨 Iron IV \(\d+ ELO\)$/);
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
    const feature = await createGoonFeature({}, { statePath });

    await feature.handleInteraction(createInteraction('goon', '123', guild));

    const saved = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(saved.counts['123'], 2);
    assert.equal(saved.history['123'].length, 1);

    const holders = [...guild.memberCache.values()]
      .filter(member => member.roles.cache.has(ROLE_IDS.topGooner))
      .map(member => member.id);
    assert.deepEqual(holders, ['123']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('does not fetch all members when the current leader already holds the only top-gooner role', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    writeFileSync(statePath, JSON.stringify({ 456: 2 }));
    const guild = createGuild(['123', '456'], ['456']);
    guild.members.fetch = async () => {
      throw new Error('Fetching all members should not be necessary.');
    };
    const feature = await createGoonFeature({}, { statePath });

    const interaction = createInteraction('goon', '123', guild);
    await feature.handleInteraction(interaction);

    assert.match(interaction.replyPayload.content, /Goon count: \*\*1\*\*/);
    assert.deepEqual(
      [...guild.memberCache.values()]
        .filter(member => member.roles.cache.has(ROLE_IDS.topGooner))
        .map(member => member.id),
      ['456'],
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('leaderboard shows a crown, medals and plain numbers in a gold embed', () => {
  const embed = buildLeaderboardEmbed([['1', 42], ['2', 30], ['3', 21], ['4', 9], ['5', 4]]).toJSON();
  assert.equal(embed.title, '🏆 Goon Leaderboard');
  assert.equal(embed.color, 0xF1C40F);
  assert.equal(embed.description, [
    '👑 **<@1> — 42**',
    '🥈 <@2> — 30',
    '🥉 <@3> — 21',
    '4. <@4> — 9',
    '5. <@5> — 4',
  ].join('\n'));
});

test('everyone tied for first place gets the crown', () => {
  const embed = buildLeaderboardEmbed([['1', 7], ['2', 7], ['3', 5], ['4', 2]]).toJSON();
  assert.equal(embed.description, [
    '👑 **<@1> — 7**',
    '👑 **<@2> — 7**',
    '🥉 <@3> — 5',
    '4. <@4> — 2',
  ].join('\n'));
});

test('an empty leaderboard explains how to get started', async () => {
  const directory = createStateDirectory();
  try {
    const feature = await createGoonFeature({}, { statePath: path.join(directory, 'counts.json') });
    const leaderboard = createInteraction('goon', '123', null, { subcommand: 'leaderboard' });
    await feature.handleInteraction(leaderboard);
    assert.match(leaderboard.replyPayload.content, /leaderboard is empty/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('resets counts at the start of a new year, archives previous season, and shows personal /goon stats', async () => {
  const directory = createStateDirectory();
  const statePath = path.join(directory, 'counts.json');
  try {
    let currentTime = new Date('2026-12-30T12:00:00.000Z');
    const guild = createGuild(['123', '456']);
    const feature = await createGoonFeature({}, { statePath, now: () => currentTime });

    // Record 2 days in late 2026.
    await feature.handleInteraction(createInteraction('goon', '123', guild));
    currentTime = new Date('2026-12-31T12:00:00.000Z');
    await feature.handleInteraction(createInteraction('goon', '123', guild));
    assert.equal(feature.getCount('123'), 2);

    // Roll over to 2027 -> seasonal reset archives 2026 and resets counts to 0.
    currentTime = new Date('2027-01-01T12:00:00.000Z');
    await feature.handleInteraction(createInteraction('goon', '123', guild));
    assert.equal(feature.getCount('123'), 1);

    const saved = JSON.parse(readFileSync(statePath, 'utf8'));
    assert.equal(saved.season, 2027);
    assert.deepEqual(saved.counts, { 123: 1 });
    assert.equal(saved.seasons['2026'].counts['123'], 2);
    assert.ok(saved.seasons['2026'].ranks['123'].elo > 0);

    // /goon stats shows current season (2027), career total, and yearly history (2027 + 2026).
    const statsIx = createInteraction('goon', '123', guild, { subcommand: 'stats', targetId: '123' });
    await feature.handleInteraction(statsIx);
    assert.equal(statsIx.deferredOptions, undefined);
    const embed = statsIx.replyPayload.embeds[0].toJSON();
    assert.match(embed.title, /Goon Stats/);
    const fields = Object.fromEntries(embed.fields.map(field => [field.name, field.value]));
    assert.equal(fields['Season 2027 Goons'], '**1**');
    assert.match(fields['Season 2027 Rank'], /Iron IV/);
    assert.match(fields['Career Total'], /\*\*3\*\* goons/);
    assert.match(fields['Yearly History'], /\*\*2027\*\* \*\(current\)\* — \*\*1\*\* goon/);
    assert.match(fields['Yearly History'], /\*\*2026\*\* — \*\*2\*\* goons/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
