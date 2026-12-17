import assert from 'node:assert/strict';
import test from 'node:test';
import { HARD_BLACKLIST, buildPostEmbed, buildTags, createE621Feature, pickPost } from './index.js';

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

test('pickPost skips posts without files, unsafe posts in SFW channels and blacklisted tags', () => {
  const posts = [
    { id: 1, rating: 's', file: { url: null } },
    { id: 2, rating: 'e', file: { url: 'https://x/2.png' }, tags: {} },
    { id: 3, rating: 's', file: { url: 'https://x/3.png' }, tags: { general: ['cub'] } },
    { id: 4, rating: 's', file: { url: 'https://x/4.png' }, tags: { general: ['wolf'] } },
  ];
  assert.equal(pickPost(posts, { nsfw: false, blacklist: [] }).id, 4);
  assert.equal(pickPost(posts, { nsfw: true, blacklist: [] }).id, 2);
});

test('embed links the post and uses a preview for videos', () => {
  const image = buildPostEmbed({ id: 5, rating: 's', file: { url: 'https://x/5.png', ext: 'png' }, tags: { artist: ['someone', 'conditional_dnp'] }, score: { total: 9 } }, 'wolf').data;
  assert.equal(image.url, 'https://e621.net/posts/5');
  assert.equal(image.image.url, 'https://x/5.png');
  assert.equal(image.fields[0].value, 'someone');
  const video = buildPostEmbed({ id: 6, rating: 's', file: { url: 'https://x/6.webm', ext: 'webm' }, sample: { url: 'https://x/6.jpg' } }).data;
  assert.equal(video.image.url, 'https://x/6.jpg');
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
      return { ok: true, json: async () => ({ posts: [{ id: 7, rating: 's', file: { url: 'https://x/7.png' }, tags: {} }] }) };
    },
  });
  assert.equal((await feature.findPost('wolf', false)).id, 7);
  await feature.findPost('fox', false);
  assert.equal(calls.length, 2);
  assert.match(calls[0][1].headers['User-Agent'], /macinka-bot/);
  assert.match(decodeURIComponent(calls[1][0]), /fox/);
  assert.deepEqual(slept, [1000]);
});
