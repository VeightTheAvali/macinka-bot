import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditLogEvent } from 'discord.js';
import { buildLeaveMessage, createMemberLeavesFeature, findRemoval } from './index.js';

const NOW = 1_800_000_000_000;

function makeMember(id = '42') {
  return {
    id,
    displayName: 'Pepa',
    joinedTimestamp: NOW - 10 * 86_400_000,
    user: { id, username: 'pepa', tag: 'pepa#0', bot: false, displayAvatarURL: () => null },
  };
}

function makeGuild({ entries = {}, auditError = null } = {}) {
  const sent = [];
  return {
    sent,
    memberCount: 9,
    systemChannel: { send: async payload => sent.push(payload) },
    channels: { fetch: async () => null, cache: { find: () => null } },
    fetchAuditLogs: async ({ type }) => {
      if (auditError) throw auditError;
      return { entries: new Map((entries[type] ?? []).map((entry, index) => [String(index), entry])) };
    },
  };
}

async function leave(guild, member = makeMember()) {
  const feature = createMemberLeavesFeature({}, { channelId: '', lookupDelaysMs: [0], now: () => NOW });
  feature.handleMemberRemove({ ...member, guild });
  await new Promise(resolve => setTimeout(resolve, 20));
  return guild.sent;
}

test('says a member left by themselves when there is no kick or ban', async () => {
  const sent = await leave(makeGuild());
  assert.equal(sent.length, 1);
  const embed = sent[0].embeds[0].data;
  assert.equal(embed.title, '👋 Pepa left the server');
  assert.match(embed.description, /<@42> · @pepa · `42`/);
  assert.match(embed.description, /10 days ago/);
  assert.doesNotMatch(embed.description, /By:/);
  assert.deepEqual(sent[0].allowedMentions, { parse: [] });
});

test('says who kicked the member and why', async () => {
  const guild = makeGuild({ entries: {
    [AuditLogEvent.MemberKick]: [{ targetId: '42', createdTimestamp: NOW - 2_000, executorId: '7', reason: 'spam' }],
  } });
  const [message] = await leave(guild);
  const embed = message.embeds[0].data;
  assert.equal(embed.title, '👢 Pepa was kicked');
  assert.match(embed.description, /By:\*\* <@7>/);
  assert.match(embed.description, /Reason:\*\* spam/);
});

test('a ban wins over an old kick and old entries are ignored', async () => {
  const guild = makeGuild({ entries: {
    [AuditLogEvent.MemberBanAdd]: [{ targetId: '42', createdTimestamp: NOW - 1_000, executorId: '8', reason: null }],
    [AuditLogEvent.MemberKick]: [{ targetId: '42', createdTimestamp: NOW - 3_600_000, executorId: '7' }],
  } });
  const [message] = await leave(guild);
  assert.equal(message.embeds[0].data.title, '🔨 Pepa was banned');
  assert.match(message.embeds[0].data.description, /no reason given/);

  const oldKickOnly = makeGuild({ entries: {
    [AuditLogEvent.MemberKick]: [{ targetId: '42', createdTimestamp: NOW - 3_600_000, executorId: '7' }],
  } });
  assert.equal(await findRemoval(oldKickOnly, '42', { now: () => NOW }), null);
});

test('falls back to "left" when the audit log cannot be read, and skips bots', async () => {
  const guild = makeGuild({ auditError: new Error('Missing Permissions') });
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await leave(guild);
    await leave(guild, { ...makeMember('99'), user: { ...makeMember('99').user, bot: true } });
  } finally {
    console.error = original;
  }
  assert.equal(guild.sent.length, 1);
  assert.equal(guild.sent[0].embeds[0].data.title, '👋 Pepa left the server');
  assert.match(errors[0][0], /View Audit Log/);
});

test('buildLeaveMessage works without a join date', () => {
  const member = { ...makeMember(), joinedTimestamp: null, guild: { memberCount: 3 } };
  const message = buildLeaveMessage(member, null, { now: NOW });
  assert.doesNotMatch(message.embeds[0].data.description, /Joined/);
});
