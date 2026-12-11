import { performance } from 'node:perf_hooks';
import {
  CHANNELS,
  LIBRETRANSLATE_API_KEY,
  LIBRETRANSLATE_URL,
} from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { getLibreTranslateMemoryBytes } from '../../lib/memory-log.js';

const DISCORD_MESSAGE_LIMIT = 2000;
const BYTES_PER_MEGABYTE = 1024 * 1024;

function getResourceSnapshot() {
  return getLibreTranslateMemoryBytes()
    .then(libreTranslateRss => ({
      botRss: process.memoryUsage().rss,
      libreTranslateRss,
    }))
    .catch(error => {
      console.error('Failed to measure LibreTranslate memory for a message:', error);
      return { botRss: process.memoryUsage().rss, libreTranslateRss: null };
    });
}

function formatMemoryDelta(bytes) {
  const sign = bytes >= 0 ? '+' : '-';
  return `${sign}${(Math.abs(bytes) / BYTES_PER_MEGABYTE).toFixed(1)} MB`;
}

function createResourceReport(authorName, elapsedMilliseconds, before, after) {
  const botDelta = after.botRss - before.botRss;
  const libreTranslateDetected = before.libreTranslateRss !== null
    && after.libreTranslateRss !== null;
  const libreTranslateDelta = libreTranslateDetected
    ? after.libreTranslateRss - before.libreTranslateRss
    : null;
  const totalDelta = botDelta + (libreTranslateDelta || 0);
  const libreTranslateUsage = libreTranslateDetected
    ? formatMemoryDelta(libreTranslateDelta)
    : 'not detected';
  const totalUsage = `${formatMemoryDelta(totalDelta)}${libreTranslateDetected ? '' : ' (bot only)'}`;
  return `Resource use for ${authorName}'s message (approx.): ${elapsedMilliseconds.toFixed(0)} ms; RSS change: bot ${formatMemoryDelta(botDelta)}, LibreTranslate ${libreTranslateUsage}, total: ${totalUsage}.`;
}

function normalizeElongatedLetters(text) {
  return text.replace(/(\p{L})\1{2,}/giu, '$1');
}

function getTypoCandidates(text, normalizedText) {
  const candidates = new Set();
  for (const wordMatch of text.matchAll(/\p{L}+/gu)) {
    if (!/(\p{L})\1{2,}/iu.test(wordMatch[0])) continue;

    const normalizedWord = normalizeElongatedLetters(wordMatch[0]);
    const start = normalizeElongatedLetters(text.slice(0, wordMatch.index)).length;
    const end = start + normalizedWord.length;
    const letters = Array.from(normalizedWord);
    if (letters.length < 4) continue;

    for (let index = letters.length - 1; index >= 0; index -= 1) {
      const correctedWord = [...letters.slice(0, index), ...letters.slice(index + 1)].join('');
      candidates.add(`${normalizedText.slice(0, start)}${correctedWord}${normalizedText.slice(end)}`);
    }
  }
  return [...candidates].filter(candidate => candidate !== normalizedText).slice(0, 5);
}

function emphasizeFirstTranslatedWord(text, shouldEmphasize) {
  if (!shouldEmphasize) return text;
  return text.replace(/\p{L}[\p{L}'’-]*/u, word => {
    const vowelRuns = [...word.matchAll(/[aeiou]+/gi)];
    const lastVowelRun = vowelRuns[vowelRuns.length - 1];
    if (!lastVowelRun) return word;

    const vowel = lastVowelRun[0].slice(-1);
    return `${word.slice(0, lastVowelRun.index)}${vowel.repeat(3)}${word.slice(lastVowelRun.index + lastVowelRun[0].length)}`;
  });
}

async function requestTranslation(text, fetchImpl, { endpoint, apiKey }) {
  const url = `${endpoint.replace(/\/+$/, '')}/translate`;
  const request = {
    q: text,
    source: 'auto',
    target: 'en',
    format: 'text',
  };
  if (apiKey) request.api_key = apiKey;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`LibreTranslate request failed with status ${response.status}.`);
  }

  const result = await response.json();
  if (
    typeof result.translatedText !== 'string'
    || typeof result.detectedLanguage?.language !== 'string'
  ) {
    throw new Error('LibreTranslate returned an invalid translation response.');
  }

  const language = result.detectedLanguage.language.toLowerCase();
  return {
    translatedText: result.translatedText,
    language,
    languageName: {
      cs: 'Czech',
      en: 'English',
      sk: 'Slovak',
    }[language] || language,
  };
}

async function translateToEnglish(text, fetchImpl, options) {
  const normalizedText = normalizeElongatedLetters(text);
  let result = await requestTranslation(normalizedText, fetchImpl, options);

  if (result.language !== 'cs' && result.language !== 'sk') {
    for (const candidate of getTypoCandidates(text, normalizedText)) {
      const correctedResult = await requestTranslation(candidate, fetchImpl, options);
      if (correctedResult.language === 'cs' || correctedResult.language === 'sk') {
        result = correctedResult;
        break;
      }
    }
  }

  return {
    text: result.language === 'cs' || result.language === 'sk'
      ? emphasizeFirstTranslatedWord(result.translatedText, normalizedText !== text)
      : text,
    language: result.languageName,
    languageCode: result.language,
  };
}

function splitMessage(text, maxLength) {
  const characters = Array.from(text);
  const chunks = [];
  let chunk = '';
  let length = 0;

  for (const character of characters) {
    if (length + character.length > maxLength) {
      chunks.push(chunk);
      chunk = '';
      length = 0;
    }
    chunk += character;
    length += character.length;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

export function createTranslationFeature(client, {
  endpoint = LIBRETRANSLATE_URL,
  apiKey = LIBRETRANSLATE_API_KEY,
  fetchImpl = fetch,
  getResourceSnapshot: readResourceSnapshot = getResourceSnapshot,
  now = () => performance.now(),
} = {}) {
  let messageQueue = Promise.resolve();

  async function forwardMessage(message) {
    if (
      message.channelId !== CHANNELS.wordleSource
      || message.author?.bot
      || (!message.content && message.attachments.size === 0)
    ) {
      return;
    }

    const startedAt = now();
    const before = await readResourceSnapshot();
    const translation = message.content
      ? await translateToEnglish(message.content, fetchImpl, { endpoint, apiKey })
      : { text: '', language: 'Unknown', languageCode: '' };
    const attachmentUrls = [...message.attachments.values()].map(attachment => attachment.url);
    const text = [translation.text, ...attachmentUrls].filter(Boolean).join('\n');
    const authorName = message.member?.displayName || message.author.globalName || message.author.username;
    const languageLabel = translation.languageCode === 'en'
      ? 'English'
      : translation.languageCode === 'cs' || translation.languageCode === 'sk'
        ? `${translation.language} → English`
        : `${translation.language} (not translated)`;
    const prefix = `**${authorName} · ${languageLabel}:**\n`;
    const firstChunkLimit = DISCORD_MESSAGE_LIMIT - prefix.length;
    const chunks = splitMessage(text, firstChunkLimit);
    if (chunks.length === 0) chunks.push('');
    chunks[0] = `${prefix}${chunks[0]}`;

    const translationChannel = await getTextChannel(
      client,
      CHANNELS.translationOutput,
      'Translation output'
    );
    for (const content of chunks) {
      await translationChannel.send({ content, allowedMentions: { parse: [] } });
    }

    const after = await readResourceSnapshot();
    const memoryChannel = await getTextChannel(client, CHANNELS.memoryUsage, 'Memory usage');
    await memoryChannel.send({
      content: createResourceReport(authorName, now() - startedAt, before, after),
      allowedMentions: { parse: [] },
    });
  }

  function handleMessageCreate(message) {
    const queuedMessage = messageQueue.then(() => forwardMessage(message));
    messageQueue = queuedMessage.catch(() => {});
    return queuedMessage;
  }

  return { handleMessageCreate };
}
