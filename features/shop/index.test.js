import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { PermissionsBitField } from 'discord.js';
import { flushJsonState } from '../../lib/json-state.js';
import { createTestPlayer, createTestPoints } from '../fur-points/testing.js';
import { createShopFeature, parseColor, parseTitle, shopCommand } from './index.js';

const prices = { color: 50, nickname: 30, title: 20 };

async function setup({ permissions = PermissionsBitField.All, positionFails = false, managerId = null } = {}) {
  const { furPoints, dir } = await createTestPoints({ a: 100, b: 10 });
  const roles = new Map();
  const worn = new Set();
  const guild = {
    ownerId: managerId,
    members: { me: { permissions: new PermissionsBitField(permissions), roles: { highest: { position: 9 } } } },
    roles: {
      fetch: async id => roles.get(id) ?? null,
      create: async options => {
        const role = {
          id: `role${roles.size + 1}`, options,
          setPosition: async position => { if (positionFails) throw new Error('Missing Permissions'); role.position = position; },
          edit: async changes => Object.assign(role.options, changes),
          delete: async () => roles.delete(role.id),
        };
        roles.set(role.id, role);
        return role;
      },
    },
  };
  const make = async () => {
    const feature = await createShopFeature({}, { furPoints, prices, statePath: join(dir, 'shop.json') });
    const player = createTestPlayer(feature);
    const shop = (options, userId = 'a') => player.command('shop', options, userId, {
      guild, inCachedGuild: () => true,
      member: { displayName: 'Rex', roles: { cache: new Map(), add: async role => worn.add(role.id) } },
    });
    return { feature, shop };
  };
  return { furPoints, guild, roles, worn, make, ...await make() };
}

async function quietly(action) {
  const { error } = console;
  console.error = () => {};
  try {
    return await action();
  } finally {
    console.error = error;
  }
}

test('reads colors and refuses titles with formatting, links or mentions', () => {
  assert.equal(parseColor('#FF8800'), 0xff8800);
  assert.equal(parseColor('000000'), 1);
  assert.equal(parseColor('red'), null);
  assert.equal(parseTitle('  King  of Slots 🎰 '), 'King of Slots 🎰');
  for (const bad of ['', '**big**', '<@1>', '@everyone', '[x](https://x.y)']) assert.equal(parseTitle(bad), null);
});

test('a color is one role without permissions, recolored when bought again', async () => {
  const { furPoints, roles, worn, make, shop, guild } = await setup();
  assert.match((await shop({ subcommand: 'color', color: 'nope' })).content, /hex code/);
  assert.match((await shop({ subcommand: 'color', color: '#ff8800' })).content, /`#ff8800`\. That cost \*\*50\*\*.*Balance: \*\*50\*\*/);
  const role = roles.get('role1');
  assert.deepEqual([role.options.name, role.options.permissions, role.position], ['🎨 Rex', [], 8]);
  assert.ok(worn.has('role1'));
  await flushJsonState();
  const restarted = await make();
  await restarted.shop({ subcommand: 'color', color: '00ff00' });
  assert.equal(roles.size, 1);
  assert.equal(role.options.colors.primaryColor, 0x00ff00);
  assert.equal(furPoints.balance('a'), 0);
  assert.match((await restarted.shop({ subcommand: 'color', color: '00ff00' })).content, /costs \*\*50\*\*/);
  await restarted.feature.handleMemberRemove({ guild, id: 'a' });
  assert.equal(roles.size, 0, 'deleted when the member leaves');
});

test('a purchase that fails gives the points back and leaves no role behind', async () => {
  const { furPoints, roles, shop } = await setup({ positionFails: true });
  assert.match((await quietly(() => shop({ subcommand: 'color', color: '#ff8800' }))).content, /keep your points/);
  assert.equal(roles.size, 0);
  assert.equal(furPoints.available('a'), 100);
  const powerless = await setup({ permissions: 0n });
  assert.match((await powerless.shop({ subcommand: 'color', color: '#ff8800' })).content, /Manage Roles/);
});

test('nicknames only change for members below the bot', async () => {
  const { furPoints, shop } = await setup();
  const names = [];
  const friend = { id: 'b', displayName: 'B*b', manageable: true, setNickname: async name => names.push(name) };
  assert.match((await shop({ subcommand: 'nickname', member: { ...friend, manageable: false }, nickname: 'X' })).content, /above mine/);
  assert.match((await shop({ subcommand: 'nickname', member: null, nickname: 'X' })).content, /isn't on the server/);
  assert.match((await shop({ subcommand: 'nickname', member: friend, nickname: 'Bean' })).content, /renamed <@b> from \*\*B\\\*b\*\*/);
  assert.deepEqual(names, ['Bean']);
  assert.equal(furPoints.balance('a'), 70);
});

test('titles show on the leaderboard and moderators can remove them', async () => {
  const { furPoints, shop } = await setup({ managerId: 'mod' });
  await shop({ subcommand: 'title', title: 'King of Slots' });
  assert.equal(furPoints.label('a'), '<@a> *King of Slots*');
  assert.equal(furPoints.balance('a'), 80);
  assert.match((await shop({ subcommand: 'remove', item: 'title', member: { id: 'a' } }, 'b')).content, /Only moderators/);
  assert.match((await shop({ subcommand: 'remove', item: 'title', member: { id: 'a' } }, 'mod')).content, /Removed the title/);
  assert.equal(furPoints.label('a'), '<@a>');
  assert.match((await shop({ subcommand: 'remove', item: 'color' })).content, /no color/);
  assert.equal((await shop({ subcommand: 'list' })).embeds[0].data.fields.length, 3);
  assert.equal(shopCommand.toJSON().options.length, 5);
});
