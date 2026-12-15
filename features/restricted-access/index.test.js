import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CHANNELS, COMMANDS } from '../../lib/config.js';
import { createRestrictedAccessFeature, restrictedAccessCommand } from './index.js';

async function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'restricted-access-'));
  const statePath = join(directory, 'requests.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const assignedRoles = new Set();
  const moderators = new Set();
  const sentRequests = [];
  const dms = [];
  const edits = [];
  const overwrites = [];
  const guild = {
    id: 'guild',
    ownerId: 'owner',
    commands: { create: async command => command },
    roles: {
      everyone: { id: 'everyone' },
      fetch: async id => ({ id }),
    },
    members: {
      fetch: async userId => ({
        roles: {
          cache: { has: id => assignedRoles.has(id) || (userId === 'moderator' && moderators.has(id)) },
          add: async (id, reason) => {
            assignedRoles.add(id);
            assignedRoles.lastAssignment = { id, reason };
          },
        },
      }),
    },
  };
  const home = {
    guild,
    guildId: guild.id,
    isTextBased: () => true,
    send: async () => {},
  };
  const requestChannel = {
    guildId: guild.id,
    isTextBased: () => true,
    send: async payload => {
      sentRequests.push(payload);
      return {
        id: 'request-message',
        edit: async update => edits.push(update),
      };
    },
  };
  const gatedChannel = {
    guildId: guild.id,
    permissionOverwrites: {
      edit: async (target, permissions, options) => overwrites.push({ target, permissions, options }),
    },
  };
  const channels = new Map([
    [CHANNELS.wordleOutput, home],
    ['request-channel', requestChannel],
    ['gated-channel', gatedChannel],
  ]);
  const client = {
    channels: { fetch: async id => channels.get(id) },
    users: {
      fetch: async id => ({ send: async message => dms.push({ id, message }) }),
    },
  };
  const feature = await createRestrictedAccessFeature(client, {
    statePath,
    requestChannelId: 'request-channel',
    gatedChannelIds: ['gated-channel'],
    roleId: 'access-role',
    moderatorRoleId: 'moderator-role',
  });
  return { feature, guild, assignedRoles, moderators, sentRequests, dms, edits, overwrites, statePath };
}

function requestInteraction(guild, id = 'request-1') {
  const replies = [];
  const interaction = {
    id,
    guild,
    user: { id: 'member' },
    commandName: COMMANDS.restrictedAccess,
    isButton: () => false,
    isChatInputCommand: () => true,
    options: { getSubcommand: () => 'request' },
    deferred: false,
    replied: false,
    deferReply: async () => { interaction.deferred = true; },
    editReply: async payload => replies.push(payload),
    reply: async payload => {
      interaction.replied = true;
      replies.push(payload);
    },
  };
  return {
    replies,
    interaction,
  };
}

function reviewInteraction(guild, customId, userId, memberRoleIds = []) {
  const replies = [];
  const edits = [];
  const interaction = {
    deferred: false,
    replied: false,
    guild,
    user: { id: userId },
    member: { roles: { cache: { has: id => memberRoleIds.includes(id) } } },
    customId,
    isButton: () => true,
    isChatInputCommand: () => false,
    message: { edit: async payload => edits.push(payload) },
    deferReply: async () => { interaction.deferred = true; },
    editReply: async payload => replies.push(payload),
    reply: async payload => {
      interaction.replied = true;
      replies.push(payload);
    },
  };
  return {
    replies,
    edits,
    interaction,
  };
}

test('requests are sent for moderator review without assigning the role', async t => {
  const { feature, guild, assignedRoles, sentRequests } = await setup(t);
  const { interaction, replies } = requestInteraction(guild);

  await feature.handleInteraction(interaction);

  assert.equal(assignedRoles.has('access-role'), false);
  assert.equal(sentRequests.length, 1);
  assert.match(sentRequests[0].components[0].components[0].data.custom_id, /^restricted-access:approve:/);
  assert.match(replies[0].content, /sent to the moderators/);
});

test('only the owner or moderator role can approve, and approval grants and logs the role', async t => {
  const { feature, guild, assignedRoles, moderators, dms, statePath } = await setup(t);
  await feature.handleInteraction(requestInteraction(guild).interaction);

  const unauthorized = reviewInteraction(guild, 'restricted-access:approve:request-1', 'member');
  await feature.handleInteraction(unauthorized.interaction);
  assert.equal(assignedRoles.has('access-role'), false);
  assert.match(unauthorized.replies[0].content, /Only the server owner or a moderator/);

  moderators.add('moderator-role');
  const approved = reviewInteraction(guild, 'restricted-access:approve:request-1', 'moderator');
  await feature.handleInteraction(approved.interaction);

  assert.equal(assignedRoles.has('access-role'), true);
  assert.equal(feature.requests['request-1'].status, 'approved');
  assert.equal(feature.requests['request-1'].reviewedBy, 'moderator');
  assert.equal(typeof feature.requests['request-1'].reviewedAt, 'number');
  assert.equal(approved.interaction.deferred, true);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).requests['request-1'].reviewedBy, 'moderator');
  assert.equal(dms[0].id, 'member');
  assert.match(dms[0].message, /approved/);
  assert.equal(approved.edits.length, 1);
  assert.deepEqual(approved.edits[0].components, []);
});

test('denial records the moderator and notifies the member without assigning the role', async t => {
  const { feature, guild, assignedRoles, dms } = await setup(t);
  await feature.handleInteraction(requestInteraction(guild).interaction);
  const denied = reviewInteraction(guild, 'restricted-access:deny:request-1', 'owner');

  await feature.handleInteraction(denied.interaction);

  assert.equal(assignedRoles.has('access-role'), false);
  assert.equal(feature.requests['request-1'].status, 'denied');
  assert.equal(feature.requests['request-1'].reviewedBy, 'owner');
  assert.match(dms[0].message, /declined/);
});

test('uses the configurable restricted-access command name', () => {
  assert.equal(restrictedAccessCommand.name, COMMANDS.restrictedAccess);
});

test('initialization applies access and moderator channel overwrites without assigning the role', async t => {
  const { feature, assignedRoles, overwrites } = await setup(t);

  await feature.initialize();

  assert.equal(assignedRoles.has('access-role'), false);
  assert.deepEqual(overwrites.map(overwrite => overwrite.target.id), [
    'everyone',
    'access-role',
    'moderator-role',
  ]);
  assert.deepEqual(overwrites.map(overwrite => overwrite.permissions), [
    { ViewChannel: false },
    { ViewChannel: true },
    { ViewChannel: true },
  ]);
});
