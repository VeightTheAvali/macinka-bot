import assert from 'node:assert/strict';
import test from 'node:test';
import { HARD_BLACKLIST, buildPostEmbed, buildTags, createE621Feature, isAllowedChannel, normalizePost, pickPost, postsFromResponse } from './index.js';

test('outside NSFW channels the search is forced to safe and rating tags are dropped', () => {
  const tags = buildTags('Wolf rating:e order:score', { nsfw: false, blacklist: ['gore'] }).split(' ');
  assert.ok(tags.includes('wolf'));
  assert.ok(tags.includes('rating:s'));
  assert.ok(!tags.includes('rating:e'));
  assert.ok(!tags.includes('order:score'));
  assert.ok(tags.includes('order:random'));
  assert.ok(tags.includes('-gore'));
  for (const tag of HARD_BLACKLIST) assert.ok(tags.includes(`-${tag}`));
});

test('NSFW channels keep the user rating and do not add rating:s', () => {
  const tags = buildTags('rating:e', { nsfw: true, blacklist: [] }).split(' ');
  assert.ok(tags.includes('rating:e'));
  assert.ok(!tags.includes('rating:s'));
});

// Current API shape: a bare array, `files`, `stats` and a flat tag list.
function current({ id, rating = 's', ext = 'png', tags = [], url = `https://x/${id}.${ext}` }) {
  return {
    id, rating, tags,
    files: { meta: { ext }, original: { url }, sample: { jpg: `https://x/${id}-sample.jpg`, webp: `https://x/${id}-sample.webp` } },
    stats: { score: { total: 9 }, fav_count: 2 },
  };
}

test('embeds use the small sample image and link the full size', () => {
  const { data } = buildPostEmbed(normalizePost(current({ id: 8 })));
  assert.equal(data.image.url, 'https://x/8-sample.webp');
  assert.match(data.description, /\[Full size\]\(https:\/\/x\/8.png\)/);
});

test('an unexpected e621 response is an error, not an empty search', () => {
  assert.throws(() => postsFromResponse({ success: false, message: 'blocked' }), /Unexpected e621 response/);
});

test('reads the current e621 response format', () => {
  const posts = postsFromResponse([current({ id: 1, tags: ['deer'] }), current({ id: 2, ext: 'mp4' })]);
  assert.deepEqual(posts.map(post => [post.id, post.url, post.ext]), [[1, 'https://x/1.png', 'png'], [2, 'https://x/2.mp4', 'mp4']]);
  assert.deepEqual(posts[0].tags, ['deer']);
  assert.equal(posts[0].score, 9);
  assert.equal(posts[1].previewUrl, 'https://x/2-sample.webp');
});

test('still reads the older { posts } format with grouped tags', () => {
  const [post] = postsFromResponse({ posts: [{ id: 5, rating: 's', file: { url: 'https://x/5.png', ext: 'png' }, tags: { artist: ['someone', 'conditional_dnp'], general: ['wolf'] }, score: { total: 3 } }] });
  assert.equal(post.url, 'https://x/5.png');
  assert.deepEqual(post.artists, ['someone']);
  assert.ok(post.tags.includes('wolf'));
});

test('pickPost skips posts without files, unsafe posts in SFW channels and blacklisted tags', () => {
  const posts = postsFromResponse([
    current({ id: 1, url: null }),
    current({ id: 2, rating: 'e' }),
    current({ id: 3, tags: ['cub'] }),
    current({ id: 4, tags: ['wolf'] }),
  ]);
  assert.equal(pickPost(posts, { nsfw: false, blacklist: [] }).id, 4);
  assert.equal(pickPost(posts, { nsfw: true, blacklist: [] }).id, 2);
});

test('embed links the post and uses a preview for videos', () => {
  const image = buildPostEmbed(normalizePost(current({ id: 5 })), 'wolf').data;
  assert.equal(image.url, 'https://e621.net/posts/5');
  assert.equal(image.image.url, 'https://x/5-sample.webp');
  const video = buildPostEmbed(normalizePost(current({ id: 6, ext: 'webm' }))).data;
  assert.equal(video.image.url, 'https://x/6-sample.webp');
  assert.match(video.description, /webm/);
});

test('requests send a User-Agent and are spaced at least a second apart', async () => {
  let clock = 0;
  const calls = [];
  const slept = [];
  const feature = createE621Feature({}, {
    now: () => clock,
    sleep: async ms => { slept.push(ms); clock += ms; },
    fetch: async (url, options) => {
      calls.push([url, options]);
      return { ok: true, json: async () => [current({ id: 7 })] };
    },
  });
  assert.equal((await feature.findPost('wolf', false)).id, 7);
  await feature.findPost('fox', false);
  assert.equal(calls.length, 2);
  assert.match(calls[0][1].headers['User-Agent'], /macinka-bot/);
  assert.match(decodeURIComponent(calls[1][0]), /fox/);
  assert.deepEqual(slept, [1000]);
});

test('only the configured channels and their threads are allowed', () => {
  assert.ok(isAllowedChannel({ id: 'a' }, ['a']));
  assert.ok(isAllowedChannel({ id: 'thread', parentId: 'a' }, ['a']));
  assert.equal(isAllowedChannel({ id: 'b' }, ['a']), false);
  assert.equal(isAllowedChannel(null, ['a']), false);
});

test('the command refuses other channels without calling e621', async () => {
  let fetched = false;
  const feature = createE621Feature({}, { allowedChannelIds: ['a'], fetch: async () => { fetched = true; } });
  let reply;
  feature.handleInteraction({
    isChatInputCommand: () => true,
    commandName: 'e621',
    channel: { id: 'b', nsfw: true },
    options: { getString: () => null },
    reply: async payload => { reply = payload; },
    deferReply: async () => { throw new Error('should not defer'); },
  });
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(reply.content, /only works in <#a>/);
  assert.equal(fetched, false);
});
