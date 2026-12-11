import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHANNELS } from '../../lib/config.js';
import { createTwitterFeature, parseTwitterFeed, toFixupxLink } from './index.js';

const sampleFeed = posts => (
  `<?xml version="1.0"?><rss><channel>${posts.map(({ id, link }) => (
    `<item><guid>${id}</guid><link>${link}</link></item>`
  )).join('')}</channel></rss>`
);

function withTempFiles(accounts, run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'twitter-feed-'));
  const accountsPath = path.join(directory, 'accounts.json');
  const statePath = path.join(directory, 'state.json');
  writeFileSync(accountsPath, JSON.stringify(accounts));
  return Promise.resolve(run({ accountsPath, statePath })).finally(() => {
    rmSync(directory, { recursive: true, force: true });
  });
}

test('parses RSS posts and converts X URLs into fixupx links', () => {
  const xml = sampleFeed([{
    id: 'post-1',
    link: 'https://x.com/example/status/1?ref=home&amp;src=share',
  }]);

  assert.deepEqual(parseTwitterFeed(xml), [{
    id: 'post-1',
    link: 'https://x.com/example/status/1?ref=home&src=share',
  }]);
  assert.equal(
    toFixupxLink('https://twitter.com/example/status/1'),
    'https://fixupx.com/example/status/1'
  );
  assert.throws(() => toFixupxLink('https://example.com/post'), /unsupported post host/);
});

test('initializes without backfilling, then forwards new posts once in chronological order', async () => {
  await withTempFiles(['Example'], async ({ accountsPath, statePath }) => {
    const sent = [];
    let feed = sampleFeed([
      { id: 'post-2', link: 'https://x.com/Example/status/2' },
      { id: 'post-1', link: 'https://x.com/Example/status/1' },
    ]);
    const client = {
      channels: {
        fetch: async channelId => {
          assert.equal(channelId, CHANNELS.twitterOutput);
          return {
            isTextBased: () => true,
            send: async payload => sent.push(payload),
          };
        },
      },
    };
    const feature = createTwitterFeature(client, {
      accountsPath,
      statePath,
      fetchImpl: async (url, options) => {
        assert.match(url, /fxtwitter\.com\/example\/feed\.xml\?count=20$/);
        assert.ok(options.headers['User-Agent']);
        return { ok: true, text: async () => feed };
      },
    });

    await feature.poll();
    assert.equal(sent.length, 0);

    feed = sampleFeed([
      { id: 'post-4', link: 'https://x.com/Example/status/4' },
      { id: 'post-3', link: 'https://x.com/Example/status/3' },
      { id: 'post-2', link: 'https://x.com/Example/status/2' },
      { id: 'post-1', link: 'https://x.com/Example/status/1' },
    ]);
    await feature.poll();

    assert.deepEqual(sent.map(message => message.content), [
      'New post from @example:\nhttps://fixupx.com/Example/status/3',
      'New post from @example:\nhttps://fixupx.com/Example/status/4',
    ]);
    assert.ok(sent.every(message => message.allowedMentions.parse.length === 0));
    await feature.poll();
    assert.equal(sent.length, 2);
  });
});
