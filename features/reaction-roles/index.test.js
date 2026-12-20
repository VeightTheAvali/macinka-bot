import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createReactionRolesFeature, formatMenu, parseEmoji, parseMessageId, roleMenuCommand,
} from './index.js';

const MENU_ID = '123456789012345678';

function role(id, position, extra = {}) {
  return { id, position, managed: false, ...extra };
}

function highest(position) {
  return { comparePositionTo: other => position - other.position };
}

async function setup(t) {
  const directory = mkdtempSync(join(tmpdir(), 'reaction-roles-'));
  const statePath = join(directory, 'menus.json');
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const sent = [];
  const edits = [];
  const reacted = [];
  const roleChanges = [];
  let menuMessage;
  const channel = {
    id: 'menu-channel',
    isTextBased: () => true,
    send: async payload => {
      menuMessage = {
        id: MENU_ID,
        payload,
        react: async emoji => {
          if (emoji === '<:missing:999999999999999999>') {
            throw Object.assign(new Error('Unknown Emoji'), { code: 10014 });
          }
          reacted.push(emoji);
        },
        edit: async payload => { edits.push(payload.content); },
        reactions: { cache: { find: () => null } },
      };
      sent.push(payload);
      return menuMessage;
    },
    messages: {
      fetch: async id => {
        if (id !== MENU_ID || !menuMessage) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
        return menuMessage;
      },
    },
  };
  const memberRoles = new Set();
  const member = {
    roles: {
      cache: { has: id => memberRoles.has(id) },
      add: async (id, reason) => { memberRoles.add(id); roleChanges.push(['add', id, reason]); },
      remove: async (id, reason) => { memberRoles.delete(id); roleChanges.push(['remove', id, reason]); },
    },
  };
  const guild = {
    id: 'guild',
    ownerId: 'owner',
    commands: { create: async command => command },
    members: {
      me: { permissions: { has: () => true }, roles: { highest: highest(10) } },
      fetch: async () => member,
    },
  };
  const client = {
    channels: { fetch: async () => ({ ...channel, guild }) },
    guilds: { fetch: async () => guild },
  };
  const feature = await createReactionRolesFeature(client, { statePath });
  return { feature, channel, guild, sent, edits, reacted, roleChanges, memberRoles, statePath };
}

function interaction(guild, channel, action, options = {}, { userId = 'mod', manageRoles = true, modPosition = 8 } = {}) {
  const replies = [];
  return {
    replies,
    isChatInputCommand: () => true,
    commandName: 'rolemenu',
    inGuild: () => true,
    guild,
    guildId: guild.id,
    channel,
    user: { id: userId },
    member: { roles: { highest: highest(modPosition) } },
    memberPermissions: { has: () => manageRoles },
    replied: false,
    deferred: false,
    options: {
      getSubcommand: () => action,
      getString: name => options[name] ?? null,
      getChannel: () => null,
      getRole: () => options.role,
    },
    reply: async payload => { replies.push(payload.content); },
  };
}

function reaction(emoji, messageId = MENU_ID, guild) {
  return { partial: false, emoji, message: { id: messageId, guild } };
}

test('parses message IDs and links', () => {
  assert.equal(parseMessageId(MENU_ID), MENU_ID);
  assert.equal(parseMessageId(`https://discord.com/channels/1/2/${MENU_ID}`), MENU_ID);
  assert.equal(parseMessageId('hello'), null);
});

test('parses unicode and custom emoji', () => {
  assert.deepEqual(parseEmoji('🔞'), { key: '🔞', display: '🔞', react: '🔞' });
  assert.equal(parseEmoji('<:blob:111111111111111111>').key, '111111111111111111');
  assert.equal(parseEmoji('<a:dance:222222222222222222>').key, '222222222222222222');
  assert.equal(parseEmoji('gooner'), null);
  assert.equal(parseEmoji(''), null);
});

test('formats the menu like "Role Menu: <title>"', () => {
  assert.equal(
    formatMenu({ title: 'Nsfw', description: '', roles: [{ emoji: '🔞', roleId: '5' }] }),
    '**Role Menu: Nsfw**\nReact to give yourself a role.\n\n🔞 : <@&5>',
  );
});

test('creates a menu, adds a role and hands it out on reaction', async t => {
  const { feature, channel, guild, sent, edits, reacted, roleChanges, memberRoles, statePath } = await setup(t);

  const create = interaction(guild, channel, 'create', { title: 'Nsfw' });
  await feature.handleInteraction(create);
  assert.equal(sent[0].content, '**Role Menu: Nsfw**\nReact to give yourself a role.');
  assert.match(create.replies[0], /Posted the role menu/);

  const add = interaction(guild, channel, 'add', { message: MENU_ID, emoji: '🔞', role: role('gooner', 3) });
  await feature.handleInteraction(add);
  assert.deepEqual(reacted, ['🔞']);
  assert.equal(edits.at(-1), '**Role Menu: Nsfw**\nReact to give yourself a role.\n\n🔞 : <@&gooner>');
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).menus[MENU_ID].roles[0].roleId, 'gooner');

  await feature.handleReactionAdd(reaction({ name: '🔞', id: null }, MENU_ID, guild), { id: 'member', bot: false });
  assert.ok(memberRoles.has('gooner'));
  await feature.handleReactionAdd(reaction({ name: '🔥', id: null }, MENU_ID, guild), { id: 'member', bot: false });
  await feature.handleReactionAdd(reaction({ name: '🔞', id: null }, 'other-message', guild), { id: 'member', bot: false });
  await feature.handleReactionAdd(reaction({ name: '🔞', id: null }, MENU_ID, guild), { id: 'bot', bot: true });
  assert.equal(roleChanges.length, 1);

  await feature.handleReactionRemove(reaction({ name: '🔞', id: null }, MENU_ID, guild), { id: 'member', bot: false });
  assert.equal(memberRoles.has('gooner'), false);
  assert.deepEqual(roleChanges.map(change => change[0]), ['add', 'remove']);
});

test('matches custom emoji by ID', async t => {
  const { feature, channel, guild, memberRoles } = await setup(t);
  await feature.handleInteraction(interaction(guild, channel, 'create', { title: 'Colors' }));
  await feature.handleInteraction(interaction(guild, channel, 'add', {
    message: MENU_ID, emoji: '<:blob:111111111111111111>', role: role('blue', 2),
  }));
  await feature.handleReactionAdd(reaction({ name: 'blob', id: '111111111111111111' }, MENU_ID, guild), { id: 'member' });
  assert.ok(memberRoles.has('blue'));
});

test('refuses roles above the bot or the moderator, and bad emoji', async t => {
  const { feature, channel, guild, reacted } = await setup(t);
  await feature.handleInteraction(interaction(guild, channel, 'create', { title: 'Nsfw' }));

  const aboveBot = interaction(guild, channel, 'add', { message: MENU_ID, emoji: '🔞', role: role('admin', 12) });
  await feature.handleInteraction(aboveBot);
  assert.match(aboveBot.replies[0], /above my highest role/);

  const aboveMod = interaction(guild, channel, 'add', { message: MENU_ID, emoji: '🔞', role: role('mods', 9) });
  await feature.handleInteraction(aboveMod);
  assert.match(aboveMod.replies[0], /not below your highest role/);

  const managed = interaction(guild, channel, 'add', { message: MENU_ID, emoji: '🔞', role: role('bot', 1, { managed: true }) });
  await feature.handleInteraction(managed);
  assert.match(managed.replies[0], /bot or integration/);

  const word = interaction(guild, channel, 'add', { message: MENU_ID, emoji: 'gooner', role: role('gooner', 3) });
  await feature.handleInteraction(word);
  assert.match(word.replies[0], /doesn't look like an emoji/);

  const unknown = interaction(guild, channel, 'add', {
    message: MENU_ID, emoji: '<:missing:999999999999999999>', role: role('gooner', 3),
  });
  await feature.handleInteraction(unknown);
  assert.match(unknown.replies[0], /can't use that emoji/);
  assert.equal(reacted.length, 0);
  assert.equal(feature.menus[MENU_ID].roles.length, 0);
});

test('only members with Manage Roles can manage menus', async t => {
  const { feature, channel, guild, sent } = await setup(t);
  const attempt = interaction(guild, channel, 'create', { title: 'Nsfw' }, { manageRoles: false });
  await feature.handleInteraction(attempt);
  assert.match(attempt.replies[0], /Manage Roles/);
  assert.equal(sent.length, 0);
});

test('removes an emoji, lists menus and forgets deleted menus', async t => {
  const { feature, channel, guild, edits, memberRoles } = await setup(t);
  await feature.handleInteraction(interaction(guild, channel, 'create', { title: 'Nsfw' }));
  await feature.handleInteraction(interaction(guild, channel, 'add', { message: MENU_ID, emoji: '🔞', role: role('gooner', 3) }));

  const list = interaction(guild, channel, 'list');
  await feature.handleInteraction(list);
  assert.match(list.replies[0], /Nsfw/);
  assert.match(list.replies[0], /🔞 <@&gooner>/);

  const remove = interaction(guild, channel, 'remove', { message: MENU_ID, emoji: '🔞' });
  await feature.handleInteraction(remove);
  assert.match(remove.replies[0], /Removed 🔞/);
  assert.equal(edits.at(-1), '**Role Menu: Nsfw**\nReact to give yourself a role.');
  await feature.handleReactionAdd(reaction({ name: '🔞', id: null }, MENU_ID, guild), { id: 'member' });
  assert.equal(memberRoles.size, 0);

  await feature.handleMessageDelete({ id: MENU_ID });
  assert.equal(feature.menus[MENU_ID], undefined);
});

test('command is restricted to Manage Roles by default', () => {
  const json = roleMenuCommand.toJSON();
  assert.equal(json.name, 'rolemenu');
  assert.equal(json.default_member_permissions, String(1n << 28n));
  assert.deepEqual(json.options.map(option => option.name), ['create', 'add', 'remove', 'list']);
});
