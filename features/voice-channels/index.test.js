import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ChannelType } from 'discord.js';
import { createVoiceChannelsFeature, defaultChannelName } from './index.js';

function setup() {
  const statePath = join(mkdtempSync(join(tmpdir(), 'voice-')), 'state.json');
  const channels = new Map();
  const deleted = [];
  let nextId = 1;
  const makeChannel = (id, name, extra = {}) => {
    const channel = {
      id, name, type: ChannelType.GuildVoice, parentId: 'cat', bitrate: 64000, members: new Map(),
      setName: async newName => { channel.name = newName; },
      setUserLimit: async limit => { channel.userLimit = limit; },
      delete: async () => { deleted.push(id); channels.delete(id); },
      ...extra,
    };
    channels.set(id, channel);
    return channel;
  };
  const guild = {
    id: 'g',
    channels: {
      fetch: async id => channels.get(id) ?? null,
      create: async options => makeChannel(`temp${nextId++}`, options.name, { userLimit: options.userLimit, parentId: options.parent }),
    },
  };
  const client = { guilds: { cache: new Map([['g', guild]]) } };
  const makeMember = (id, displayName) => {
    const member = {
      id, displayName, guild, user: { id, bot: false, username: id },
      voice: {
        channel: null,
        setChannel: async channel => {
          member.voice.channel?.members.delete(id);
          member.voice.channel = channel;
          channel.members.set(id, member);
        },
      },
    };
    return member;
  };
  const create = makeChannel('create', 'Join to create');
  const feature = createVoiceChannelsFeature(client, { statePath, createChannelId: '', defaultLimit: 0 });
  return { feature, channels, deleted, create, makeMember, guild };
}

async function move(feature, member, from, to) {
  from?.members.delete(member.id);
  to?.members.set(member.id, member);
  member.voice.channel = to;
  feature.handleVoiceStateUpdate(
    { channelId: from?.id ?? null, channel: from, guild: member.guild, member },
    { channelId: to?.id ?? null, channel: to, guild: member.guild, member },
  );
}

test('joining the create channel makes a channel and moves the member; it is deleted when empty', async () => {
  const { feature: pending, channels, deleted, create, makeMember } = setup();
  const feature = await pending;
  const pepa = makeMember('pepa', 'Pepa');
  await move(feature, pepa, null, create);
  await feature.idle();
  const temp = channels.get('temp1');
  assert.equal(temp.name, "Pepa's channel");
  assert.equal(temp.parentId, 'cat');
  assert.equal(pepa.voice.channel, temp);
  assert.equal(feature.owners().temp1.ownerId, 'pepa');

  await move(feature, pepa, temp, null);
  await feature.idle();
  assert.deepEqual(deleted, ['temp1']);
  assert.equal(feature.owners().temp1, undefined);
});

test('only the owner can rename or limit; others can claim once the owner left', async () => {
  const { feature: pending, channels, create, makeMember } = setup();
  const feature = await pending;
  const owner = makeMember('owner', 'Owner');
  const guest = makeMember('guest', 'Guest');
  await move(feature, owner, null, create);
  await feature.idle();
  const temp = channels.get('temp1');
  await move(feature, guest, null, temp);
  await feature.idle();

  const replies = [];
  const run = async (member, subcommand, values = {}) => {
    feature.handleInteraction({
      isChatInputCommand: () => true,
      commandName: 'voice',
      user: { id: member.id },
      member,
      options: {
        getSubcommand: () => subcommand,
        getString: name => values[name],
        getInteger: name => values[name],
        getUser: name => values[name],
      },
      reply: async payload => replies.push(payload.content),
    });
    await feature.idle();
  };

  await run(guest, 'name', { name: 'hacked' });
  assert.match(replies.at(-1), /Only the owner/);
  assert.equal(temp.name, "Owner's channel");
  await run(owner, 'limit', { limit: 4 });
  assert.equal(temp.userLimit, 4);
  await run(guest, 'claim');
  assert.match(replies.at(-1), /stays theirs/);

  await move(feature, owner, temp, null);
  await feature.idle();
  assert.ok(channels.has('temp1'), 'not deleted while someone is still inside');
  await run(guest, 'claim');
  assert.equal(feature.owners().temp1.ownerId, 'guest');
  await run(guest, 'name', { name: 'Chill' });
  assert.equal(temp.name, 'Chill');
});

test('cleanup after a restart removes empty leftover channels', async () => {
  const { feature: pending, channels, deleted, create, makeMember } = setup();
  const feature = await pending;
  const pepa = makeMember('pepa', 'Pepa');
  await move(feature, pepa, null, create);
  await feature.idle();
  channels.get('temp1').members.clear();
  await feature.cleanup();
  assert.deepEqual(deleted, ['temp1']);
});

test('default name uses the server nickname', () => {
  assert.equal(defaultChannelName({ displayName: 'Mája', user: { username: 'maja' } }), "Mája's channel");
});
