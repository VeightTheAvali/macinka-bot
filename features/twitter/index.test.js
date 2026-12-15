import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CHANNELS } from '../../lib/config.js';
import { createTwitterFeature, parseTwitterTimeline, toFixupxLink } from './index.js';

const sampleTimeline = posts => ({
  code: 200,
  results: posts.map(({ id, link, author = 'Example', media = null }) => ({
    type: 'status',
    id,
    url: link,
    author: { screen_name: author },
    ...(media ? { media } : {}),
  })),
});

function withTempFiles(accounts, run) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'twitter-feed-'));
  const accountsPath = path.join(directory, 'accounts.json');
  const statePath = path.join(directory, 'state.json');
  writeFileSync(accountsPath, JSON.stringify(accounts));
  return Promise.resolve(run({ accountsPath, statePath })).finally(() => {
    rmSync(directory, { recursive: true, force: true });
  });
}

test('parses FxEmbed timeline statuses and converts X URLs into fixupx links', () => {
  const timeline = sampleTimeline([{
    id: 'post-1',
    link: 'https://x.com/example/status/1?ref=home&amp;src=share',
    media: {
      all: [
        { type: 'photo', url: 'https://pbs.twimg.com/media/photo.jpg' },
        { type: 'video', thumbnail_url: 'https://pbs.twimg.com/media/video.jpg' },
      ],
    },
  }, {
    id: 'repost-1',
    link: 'https://x.com/original/status/2',
    author: 'original',
  }]);

  assert.deepEqual(parseTwitterTimeline(timeline, 'EXAMPLE'), [{
    id: 'post-1',
    link: 'https://x.com/example/status/1?ref=home&amp;src=share',
    mediaUrls: [
      'https://pbs.twimg.com/media/photo.jpg',
      'https://pbs.twimg.com/media/video.jpg',
    ],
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
    let timeline = sampleTimeline([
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
    const feature = await createTwitterFeature(client, {
      accountsPath,
      statePath,
      fetchImpl: async (url, options) => {
        assert.match(url, /api\.fxtwitter\.com\/2\/profile\/example\/statuses\?count=20&with_replies=1&since=0$/);
        assert.ok(options.headers['User-Agent']);
        return { ok: true, json: async () => timeline };
      },
    });

    await feature.poll();
    assert.equal(sent.length, 0);

    timeline = sampleTimeline([
      { id: 'post-4', link: 'https://x.com/Example/status/4' },
      { id: 'post-3', link: 'https://x.com/Example/status/3' },
      { id: 'post-2', link: 'https://x.com/Example/status/2' },
      { id: 'post-1', link: 'https://x.com/Example/status/1' },
      {
        id: 'repost-1',
        link: 'https://x.com/Other/status/5',
        author: 'Other',
      },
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

test('retries a transient FxEmbed 404 once before initializing account tracking', async () => {
  await withTempFiles(['Example'], async ({ accountsPath, statePath }) => {
    let attempts = 0;
    const feature = await createTwitterFeature({}, {
      accountsPath,
      statePath,
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) return { ok: false, status: 404 };
        return {
          ok: true,
          json: async () => sampleTimeline([
            { id: 'post-1', link: 'https://x.com/Example/status/1' },
          ]),
        };
      },
    });

    await feature.poll();

    assert.equal(attempts, 2);
    assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')), { example: 'post-1' });
  });
});

test('retries transient FxEmbed 500 responses before reporting an unavailable timeline', async () => {
  await withTempFiles(['Example'], async ({ accountsPath, statePath }) => {
    let attempts = 0;
    const feature = await createTwitterFeature({}, {
      accountsPath,
      statePath,
      fetchImpl: async () => {
        attempts += 1;
        return { ok: false, status: 500 };
      },
    });

    await feature.poll();

    assert.equal(attempts, 2);
  });
});
