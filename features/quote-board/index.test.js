import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SAVED_MARK, buildQuoteEmbed, createQuoteBoardFeature, quoteContent, quoteTier } from './index.js';

async function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'quotes-'));
  const sent = [];
  const edits = [];
  const board = {
    id: 'board',
    name: 'citaty',
    isTextBased: () => true,
    send: async payload => {
      sent.push(payload);
      return { id: `q${sent.length}` };
    },
    messages: { fetch: async id => ({ id, edit: async payload => edits.push([id, payload]) }) },
  };
  const general = { id: 'general', name: 'general', isTextBased: () => true, send() {} };
  const guild = { channels: { cache: { find: predicate => [general, board].find(predicate) } } };
  const message = {
    id: 'm1',
    guild,
    channel: general,
    channelId: 'general',
    url: 'https://discord.com/channels/g/general/m1',
    content: 'nejlepsi citat',
    author: { id: 'author', username: 'pepa', displayAvatarURL: () => 'https://cdn/avatar.png' },
    attachments: new Map(),
  };
  const reactionFrom = (userIds, emoji = '🔥', target = message) => ({
    emoji: { name: emoji },
    message: target,
    users: { fetch: async () => new Map(userIds.map(id => [id, { id, bot: id === 'bot' }])) },
  });
  const feature = await createQuoteBoardFeature({}, { statePath: path.join(dir, 'state.json'), quotesChannelId: '', threshold: 3 });
  return { dir, sent, edits, board, message, reactionFrom, feature };
}

test('posts a message after three fire reactions, then updates the count', async () => {
  const { dir, sent, edits, feature, reactionFrom } = await setup();
  try {
    await feature.handleReactionAdd(reactionFrom(['author']));
    assert.equal(sent.length, 0, "the author's own fire reaction doesn't count");
    await feature.handleReactionAdd(reactionFrom(['author', 'u1', 'u2']));
    assert.equal(sent.length, 0, 'fewer than three fires do not count');
    await feature.handleReactionAdd(reactionFrom(['author', 'u1', 'u2', 'u3']));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].content, quoteContent(3, 'general'));
    assert.equal(sent[0].embeds[0].data.description, 'nejlepsi citat');
    assert.equal(sent[0].embeds[0].data.author.name, 'pepa');
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3', 'u4', 'bot']));
    assert.equal(sent.length, 1);
    assert.deepEqual(edits.map(([id, payload]) => [id, payload.content]), [['q1', quoteContent(4, 'general')]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ignores other emoji and messages in the quotes channel', async () => {
  const { dir, sent, feature, reactionFrom, message, board } = await setup();
  try {
    await feature.handleReactionAdd(reactionFrom(['u1'], '😂'));
    await feature.handleReactionAdd(reactionFrom(['u1'], '🔥', { ...message, channel: board, channelId: 'board' }));
    assert.equal(sent.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only accepts plain text outside the excluded category', async () => {
  const { dir, sent, feature, reactionFrom, message } = await setup();
  try {
    const excludedCategoryMessage = {
      ...message,
      channel: { ...message.channel, parentId: '1552611277946495117' },
    };
    const attachedImageMessage = {
      ...message,
      id: 'm2',
      attachments: new Map([['image', {
        contentType: 'image/png',
        name: 'image.png',
        url: 'https://cdn.example/image.png',
      }]]),
    };
    const embeddedImageMessage = {
      ...message,
      id: 'm3',
      embeds: [{ image: { url: 'https://cdn.example/image.png' } }],
    };
    const linkedImageMessage = {
      ...message,
      id: 'm4',
      content: 'https://cdn.example/image.jpg.',
    };
    const videoMessage = {
      ...message,
      id: 'm5',
      attachments: new Map([['video', {
        contentType: 'video/mp4',
        name: 'clip.mp4',
        url: 'https://cdn.example/clip.mp4',
      }]]),
    };
    const fileMessage = {
      ...message,
      id: 'm6',
      attachments: new Map([['file', {
        contentType: 'application/pdf',
        name: 'document.pdf',
        url: 'https://cdn.example/document.pdf',
      }]]),
    };
    const embeddedVideoMessage = {
      ...message,
      id: 'm7',
      embeds: [{ video: { url: 'https://cdn.example/clip.mp4' } }],
    };
    const emptyMessage = { ...message, id: 'm8', content: '   ' };

    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', excludedCategoryMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', attachedImageMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', embeddedImageMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', linkedImageMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', videoMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', fileMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', embeddedVideoMessage));
    await feature.handleReactionAdd(reactionFrom(['u1', 'u2', 'u3'], '🔥', emptyMessage));

    assert.equal(sent.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('header emoji and color grow with the count', () => {
  assert.equal(quoteContent(3, 'c'), '🔥 **3** · <#c>');
  assert.equal(quoteContent(5, 'c'), '❤️‍🔥 **5** · <#c>');
  assert.equal(quoteContent(12, 'c'), '🌋 **12** · <#c>');
  assert.notEqual(quoteTier(3).color, quoteTier(12).color);
});

test('embed uses the server nickname and avatar, the reply context and the channel name', () => {
  const message = {
    url: 'https://discord.com/channels/g/c/m',
    content: 'x'.repeat(5000),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    channel: { name: 'general' },
    author: { username: 'pepa', displayAvatarURL: () => 'https://cdn/user.png' },
  };
  const member = { displayName: 'Pepík', displayAvatarURL: () => 'https://cdn/member.png' };
  const repliedTo = { url: 'https://discord.com/channels/g/c/r', content: 'what [is]\nthis', author: { username: 'jana' } };
  const { data } = buildQuoteEmbed(message, { member, repliedTo, fireCount: 3 });
  assert.equal(data.author.name, 'Pepík');
  assert.equal(data.author.icon_url, 'https://cdn/member.png');
  assert.equal(data.description.length, 4096);
  assert.equal(data.fields[0].name, '↪ Replying to jana');
  assert.equal(data.fields[0].value, '[what is this](https://discord.com/channels/g/c/r)');
  assert.match(data.fields[1].value, /Jump to message/);
  assert.equal(data.footer.text, '#general');
});

test('marks the original message, ignores bot authors and accepts configured extra emoji', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'quotes-'));
  try {
    const sent = [];
    const board = { id: 'board', name: 'citaty', isTextBased: () => true, send: async payload => (sent.push(payload), { id: 'q1' }), messages: { fetch: async () => null } };
    const general = { id: 'general', name: 'general', isTextBased: () => true, send() {} };
    const guild = { channels: { cache: { find: predicate => [general, board].find(predicate) } } };
    const reacted = [];
    const base = { guild, channel: general, channelId: 'general', url: 'https://discord.com/channels/g/general/m', content: 'hi', attachments: new Map(), react: async emoji => reacted.push(emoji) };
    const users = ids => ({ fetch: async () => new Map(ids.map(id => [id, { id, bot: false }])) });
    const feature = await createQuoteBoardFeature({}, { statePath: path.join(dir, 's.json'), quotesChannelId: '', threshold: 3, quoteEmojis: ['🔥', 'macinka'] });

    const botMessage = { ...base, id: 'b', author: { id: 'bot', bot: true, username: 'bot' } };
    await feature.handleReactionAdd({ emoji: { name: '🔥' }, message: botMessage, users: users(['u1', 'u2', 'u3']) });
    assert.equal(sent.length, 0);

    const message = { ...base, id: 'm', author: { id: 'a', username: 'a' } };
    await feature.handleReactionAdd({ emoji: { name: 'macinka', id: '42' }, message, users: users(['u1', 'u2', 'u3']) });
    assert.equal(sent.length, 1);
    assert.deepEqual(reacted, [SAVED_MARK]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
