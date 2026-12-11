import assert from 'node:assert/strict';
import test from 'node:test';
import { CHANNELS } from '../../lib/config.js';
import { createTranslationFeature } from './index.js';

function createMessage(content, channelId = CHANNELS.wordleSource) {
  return {
    channelId,
    content,
    author: { bot: false, globalName: 'Test User', username: 'test-user' },
    member: null,
    attachments: new Map(),
  };
}

function createClient(translationMessages, memoryMessages) {
  const messagesByChannel = new Map([
    [CHANNELS.translationOutput, translationMessages],
    [CHANNELS.memoryUsage, memoryMessages],
  ]);
  return {
    channels: {
      fetch: async channelId => {
        const messages = messagesByChannel.get(channelId);
        assert.ok(messages, `Unexpected output channel ${channelId}`);
        return {
          isTextBased: () => true,
          send: async payload => messages.push(payload),
        };
      },
    },
  };
}

function createTestFeature(client, fetchImpl, options = {}) {
  return createTranslationFeature(client, {
    endpoint: 'http://translator.test',
    apiKey: 'test-libre-key',
    fetchImpl,
    getResourceSnapshot: async () => ({ botRss: 100, libreTranslateRss: 500 }),
    now: () => 0,
    ...options,
  });
}

test('translates Czech and Slovak messages, while keeping English unchanged', async () => {
  const translationMessages = [];
  const memoryMessages = [];
  const requests = [];
  const client = createClient(translationMessages, memoryMessages);
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    const request = JSON.parse(options.body);
    const responseByText = {
      'Dobrý den': { translatedText: 'Good day', detectedLanguage: { language: 'cs' } },
      'Dobrý deň': { translatedText: 'Good day', detectedLanguage: { language: 'sk' } },
      'Hello there': { translatedText: 'Hello there', detectedLanguage: { language: 'en' } },
    };
    return {
      ok: true,
      json: async () => responseByText[request.q],
    };
  };
  const feature = createTestFeature(client, fetchImpl);

  await feature.handleMessageCreate(createMessage('Dobrý den'));
  await feature.handleMessageCreate(createMessage('Dobrý deň'));
  await feature.handleMessageCreate(createMessage('Hello there'));

  assert.deepEqual(translationMessages.map(payload => payload.content), [
    '**Test User · Czech → English:**\nGood day',
    '**Test User · Slovak → English:**\nGood day',
    '**Test User · English:**\nHello there',
  ]);
  assert.equal(memoryMessages.length, 3);
  assert.ok(memoryMessages.every(payload => payload.content.startsWith('Resource use for ')));
  assert.ok([...translationMessages, ...memoryMessages]
    .every(payload => payload.allowedMentions.parse.length === 0));
  assert.ok(requests.every(({ url, options }) => {
    const request = JSON.parse(options.body);
    return url === 'http://translator.test/translate'
      && request.source === 'auto'
      && request.target === 'en'
      && request.api_key === 'test-libre-key';
  }));
});

test('normalizes stretched Czech spelling, corrects one extra letter, and preserves emphasis', async () => {
  const translationMessages = [];
  const requests = [];
  const fetchImpl = async (url, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    const responseByText = {
      Ahoij: { translatedText: 'Ahoij', detectedLanguage: { language: 'en' } },
      Ahoi: { translatedText: 'Ahoi', detectedLanguage: { language: 'en' } },
      Ahoj: { translatedText: 'Hi', detectedLanguage: { language: 'cs' } },
    };
    return {
      ok: true,
      json: async () => responseByText[request.q],
    };
  };
  const feature = createTestFeature(createClient(translationMessages, []), fetchImpl);

  await feature.handleMessageCreate(createMessage('Ahoijjjjjj'));

  assert.deepEqual(requests.map(request => request.q), ['Ahoij', 'Ahoi', 'Ahoj']);
  assert.equal(translationMessages[0].content, '**Test User · Czech → English:**\nHiii');
});

test('ignores bots and messages outside the configured source channel', async () => {
  const fetchImpl = async () => {
    throw new Error('Translation should not be requested.');
  };
  const feature = createTestFeature({}, fetchImpl);
  const botMessage = createMessage('Hello there');
  botMessage.author.bot = true;

  await feature.handleMessageCreate(botMessage);
  await feature.handleMessageCreate(createMessage('Hello there', 'another-channel'));
});

test('preserves source message order when translation requests have different delays', async () => {
  const translationMessages = [];
  const memoryMessages = [];
  const client = createClient(translationMessages, memoryMessages);
  const fetchImpl = async (url, options) => {
    const request = JSON.parse(options.body);
    if (request.q === 'first') await new Promise(resolve => setTimeout(resolve, 20));
    return {
      ok: true,
      json: async () => ({
        translatedText: `English ${request.q}`,
        detectedLanguage: { language: 'cs' },
      }),
    };
  };
  const feature = createTestFeature(client, fetchImpl);

  await Promise.all([
    feature.handleMessageCreate(createMessage('first')),
    feature.handleMessageCreate(createMessage('second')),
  ]);

  assert.deepEqual(translationMessages.map(payload => payload.content), [
    '**Test User · Czech → English:**\nEnglish first',
    '**Test User · Czech → English:**\nEnglish second',
  ]);
  assert.equal(memoryMessages.length, 2);
});

test('reports elapsed time and approximate RSS change separately for each message', async () => {
  const translationMessages = [];
  const memoryMessages = [];
  const client = createClient(translationMessages, memoryMessages);
  const snapshots = [
    { botRss: 100 * 1024 * 1024, libreTranslateRss: 500 * 1024 * 1024 },
    { botRss: 101 * 1024 * 1024, libreTranslateRss: 502 * 1024 * 1024 },
  ];
  const times = [100, 1600];
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      translatedText: 'Good day',
      detectedLanguage: { language: 'cs' },
    }),
  });
  const feature = createTestFeature(client, fetchImpl, {
    getResourceSnapshot: async () => snapshots.shift(),
    now: () => times.shift(),
  });

  await feature.handleMessageCreate(createMessage('Dobrý den'));

  assert.deepEqual(translationMessages.map(payload => payload.content), [
    '**Test User · Czech → English:**\nGood day',
  ]);
  assert.deepEqual(memoryMessages.map(payload => payload.content), [
    "Resource use for Test User's message (approx.): 1500 ms; RSS change: bot +1.0 MB, LibreTranslate +2.0 MB, total: +3.0 MB.",
  ]);
});

test('allows an API key to be omitted for self-hosted LibreTranslate', async () => {
  let requestMade = false;
  const feature = createTestFeature(createClient([], []), async () => {
    requestMade = true;
    return {
      ok: true,
      json: async () => ({
        translatedText: 'Good day',
        detectedLanguage: { language: 'cs' },
      }),
    };
  }, { apiKey: '' });

  await feature.handleMessageCreate(createMessage('Dobrý den'));
  assert.equal(requestMade, true);
});
