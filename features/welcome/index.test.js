import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWelcomeMessage, createWelcomeFeature } from './index.js';

const member = {
  id: '42',
  displayName: 'Pepa',
  user: { username: 'pepa', bot: false, displayAvatarURL: () => 'https://cdn/a.png' },
  displayAvatarURL: () => 'https://cdn/a.png',
  guild: { name: 'Macinka', memberCount: 7 },
};

test('attaches the drawn card and pings only the new member', async () => {
  let drawn;
  const message = await buildWelcomeMessage(member, async options => {
    drawn = options;
    return Buffer.from('png');
  });
  assert.deepEqual(drawn, { name: 'Pepa', avatarUrl: 'https://cdn/a.png', memberNumber: 7, serverName: 'Macinka' });
  assert.equal(message.files[0].name, 'welcome.png');
  assert.deepEqual(message.allowedMentions, { users: ['42'] });
  assert.match(message.content, /<@42>/);
});

test('falls back to an embed when the card cannot be drawn', async () => {
  const message = await buildWelcomeMessage(member, async () => null);
  assert.equal(message.files, undefined);
  assert.equal(message.embeds[0].data.title, 'Welcome, Pepa!');
});

test('posts in the system channel when a member joins', async () => {
  const sent = [];
  const guild = { ...member.guild, systemChannel: { send: async payload => sent.push(payload) } };
  const feature = createWelcomeFeature({}, { channelId: '', render: async () => Buffer.from('png') });
  feature.handleMemberAdd({ ...member, guild });
  feature.handleMemberAdd({ ...member, user: { ...member.user, bot: true }, guild });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(sent.length, 1);
});
