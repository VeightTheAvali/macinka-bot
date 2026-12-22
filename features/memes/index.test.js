import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { createMemesFeature, memeCommand } from './index.js';
import { cleanName, mediaExtension, nameKey } from './library.js';
import { cleanLink, discordFileName, embedLink, parseFixers } from './links.js';

async function setup(t, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'memes-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const open = extra => createMemesFeature({}, {
    directory,
    fetchImpl: async url => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(url).buffer }),
    ...options,
    ...extra,
  });
  return { directory, open, feature: await open() };
}

function base(user, moderator = false, canLink = true) {
  const calls = [];
  const record = kind => async payload => { calls.push({ kind, payload }); };
  const interaction = {
    calls,
    user: { id: user },
    memberPermissions: { has: bit => bit === PermissionFlagsBits.ManageMessages ? moderator : canLink },
    isAutocomplete: () => false,
    isButton: () => false,
    isChatInputCommand: () => false,
    reply: record('reply'),
    editReply: record('edit'),
    followUp: record('followUp'),
    respond: record('respond'),
    deferReply: async () => { interaction.deferred = true; },
    deferUpdate: async () => { interaction.deferred = true; },
  };
  return interaction;
}

async function run(feature, subcommand, { user = 'a', moderator = false, name, file, link, canLink, limit, autocomplete } = {}) {
  const interaction = base(user, moderator, canLink);
  interaction.commandName = 'meme';
  interaction.isChatInputCommand = () => !autocomplete;
  interaction.isAutocomplete = () => Boolean(autocomplete);
  interaction.attachmentSizeLimit = limit;
  interaction.options = {
    getSubcommand: () => subcommand,
    getString: option => (option === 'link' ? link ?? null : name),
    getFocused: () => name,
    getAttachment: () => file ?? null,
  };
  await feature.handleInteraction(interaction);
  return interaction.calls;
}

async function press(feature, customId, user, { failEdits = 0 } = {}) {
  const interaction = base(user);
  interaction.isButton = () => true;
  interaction.customId = customId;
  const edit = interaction.editReply;
  let failures = failEdits;
  interaction.editReply = async payload => {
    if (failures > 0) {
      failures -= 1;
      throw new Error('Invalid Form Body');
    }
    await edit(payload);
  };
  await feature.handleInteraction(interaction);
  return interaction.calls;
}

const upload = (name, size = 100) => ({ name, size, url: `https://cdn.example/${name}` });

function card(calls) {
  const { payload } = calls.at(-1);
  assert.equal(payload.flags, MessageFlags.IsComponentsV2);
  const [gallery, text, row] = payload.components[0].toJSON().components;
  return {
    media: gallery.items[0].media.url,
    text: text.content,
    buttons: row.components.map(button => ({ id: button.custom_id, label: button.label })),
    files: payload.files ?? [],
  };
}

test('cleans names and only accepts pictures and videos', () => {
  assert.equal(cleanName('  free  pomdo '), 'free_pomdo');
  assert.equal(cleanName('Kočka-2'), 'Kočka-2');
  for (const bad of ['', '   ', '../x', '**bold**', '<@1>', 'x'.repeat(41)]) assert.equal(cleanName(bad), null);
  assert.equal(nameKey('Kočka 2'), 'kocka_2');
  assert.equal(mediaExtension('clip.MP4'), 'mp4');
  assert.equal(mediaExtension('virus.exe'), null);
  assert.equal(mediaExtension('noextension'), null);
  assert.equal(memeCommand.toJSON().options.length, 5);
});

test('adds a meme to the folder and finds it again after a restart', async t => {
  const { directory, open, feature } = await setup(t);
  const added = card(await run(feature, 'add', { name: 'free pomdo', file: upload('clip.mp4') }));
  assert.match(added.text, /free\\_pomdo\n-# by <@a> · <t:\d+:d> · rating 0$/);
  assert.equal(added.media, `attachment://${added.files[0].name}`);
  assert.equal(readFileSync(join(directory, added.files[0].name), 'utf8'), 'https://cdn.example/clip.mp4');

  const restarted = await open();
  const shown = card(await run(restarted, 'show', { name: 'FREE_pomdo' }));
  assert.equal(shown.media, added.media);
  assert.equal(shown.files[0].attachment.toString(), 'https://cdn.example/clip.mp4');
  assert.equal((await run(restarted, 'show', { name: 'nope' }))[0].payload.flags, MessageFlags.Ephemeral);
});

test('refuses taken names, wrong files, big files and a full library', async t => {
  const { directory, feature } = await setup(t, { maxBytes: 150 });
  const refused = async (options, pattern) => {
    const [{ kind, payload }] = await run(feature, 'add', options);
    assert.equal(kind, 'reply');
    assert.match(payload.content, pattern);
  };
  await refused({ name: 'x/y', file: upload('a.png') }, /letters, numbers/);
  await refused({ name: 'x', file: upload('a.txt') }, /Memes can be/);
  await refused({ name: 'x', file: upload('a.png', 101), limit: 100 }, /smaller/);
  await refused({ name: 'x', file: upload('a.png', 151) }, /full/);
  await run(feature, 'add', { name: 'kočka', file: upload('a.png') });
  await refused({ name: 'Kocka', file: upload('b.png') }, /already/);
  assert.equal(readdirSync(directory).length, 2);
});

test('two people adding the same name at once: one wins and no file is left over', async t => {
  const { directory, feature } = await setup(t);
  const results = await Promise.all([
    run(feature, 'add', { name: 'same', file: upload('a.png') }),
    run(feature, 'add', { name: 'same', user: 'b', file: upload('b.png') }),
  ]);
  const refused = results.filter(calls => /already/.test(calls.at(-1).payload));
  assert.equal(refused.length, 1);
  assert.equal(readdirSync(directory).length, 2);
});

test('votes count once per member, switch, come off again and survive a restart', async t => {
  const { open, feature } = await setup(t);
  const { buttons: [up, down] } = card(await run(feature, 'add', { name: 'x', file: upload('a.png') }));
  const labels = calls => card(calls).buttons.map(button => button.label);
  assert.deepEqual(labels(await press(feature, up.id, 'a')), ['1', '0']);
  const second = await press(feature, up.id, 'b');
  assert.deepEqual(labels(second), ['2', '0']);
  assert.match(card(second).text, /rating \+2$/);
  assert.equal(card(second).files.length, 0);
  assert.deepEqual(labels(await press(feature, down.id, 'b')), ['1', '1']);
  assert.deepEqual(labels(await press(feature, up.id, 'a')), ['0', '1']);

  const restarted = await open();
  assert.match(card(await run(restarted, 'show', { name: 'x' })).text, /rating -1$/);
});

test('uploads the file again when the card cannot be edited in place', async t => {
  const { feature } = await setup(t);
  const { buttons: [up] } = card(await run(feature, 'add', { name: 'x', file: upload('a.png') }));
  const calls = await press(feature, up.id, 'a', { failEdits: 1 });
  assert.equal(card(calls).files.length, 1);
  assert.deepEqual(calls.at(-1).payload.attachments, []);
});

test('random goes through the library without repeats', async t => {
  const { feature } = await setup(t, { random: () => 0 });
  assert.match((await run(feature, 'random'))[0].payload.content, /empty/);
  for (const name of ['a', 'b', 'c']) await run(feature, 'add', { name, file: upload(`${name}.png`) });
  const seen = [];
  for (let i = 0; i < 6; i += 1) seen.push(card(await run(feature, 'random')).media);
  assert.equal(new Set(seen.slice(0, 3)).size, 3);
  assert.deepEqual(seen.slice(0, 3), seen.slice(3));
});

test('top sorts by rating', async t => {
  const { feature } = await setup(t);
  await run(feature, 'add', { name: 'first', file: upload('a.png') });
  const { buttons: [up] } = card(await run(feature, 'add', { name: 'second', file: upload('b.png') }));
  await press(feature, up.id, 'a');
  const [{ payload }] = await run(feature, 'top');
  assert.match(payload.embeds[0].data.description, /^1\. \*\*second\*\* · \+1 .*\n2\. \*\*first\*\* · 0 /);
});

test('only whoever added a meme or a moderator can remove it', async t => {
  const { directory, feature } = await setup(t);
  const { buttons: [up] } = card(await run(feature, 'add', { name: 'x', file: upload('a.png') }));
  await run(feature, 'add', { name: 'y', file: upload('b.png') });
  assert.match((await run(feature, 'remove', { name: 'x', user: 'b' }))[0].payload.content, /^Only/);
  assert.match((await run(feature, 'remove', { name: 'x', user: 'b', moderator: true }))[0].payload.content, /^Removed/);
  assert.match((await run(feature, 'remove', { name: 'y' }))[0].payload.content, /^Removed/);
  assert.deepEqual(readdirSync(directory), ['library.json']);
  assert.match((await press(feature, up.id, 'a'))[0].payload.content, /no longer/);
});

test('suggests names by any part, ignoring accents, and only own memes for remove', async t => {
  const { feature } = await setup(t);
  await run(feature, 'add', { name: 'velká kočka', file: upload('a.png') });
  await run(feature, 'add', { name: 'kocour', user: 'b', file: upload('b.png') });
  const suggest = async (subcommand, options) => (
    (await run(feature, subcommand, { autocomplete: true, ...options }))[0].payload.map(choice => choice.value)
  );
  assert.deepEqual(await suggest('show', { name: 'koc' }), ['kocour', 'velká_kočka']);
  assert.deepEqual(await suggest('remove', { name: '' }), ['velká_kočka']);
  assert.equal((await suggest('remove', { name: '', moderator: true })).length, 2);
});

test('says so when a file is gone, and a damaged library only turns off /meme', async t => {
  const { directory, open, feature } = await setup(t);
  const { files } = card(await run(feature, 'add', { name: 'x', file: upload('a.png') }));
  unlinkSync(join(directory, files[0].name));
  assert.match((await run(feature, 'show', { name: 'x' })).at(-1).payload, /missing/);

  writeFileSync(join(directory, 'library.json'), '{ broken');
  const broken = await open();
  assert.match((await run(broken, 'random'))[0].payload.content, /could not be opened/);
  assert.equal(readFileSync(join(directory, 'library.json'), 'utf8'), '{ broken');
});

test('reads links and sends sites Discord cannot preview through their fixer', () => {
  assert.equal(cleanLink(' <https://youtu.be/abc> '), 'https://youtu.be/abc');
  for (const bad of ['hello', 'javascript:alert(1)', 'https://user:pass@x.com/', 'http://localhost/', `https://x.com/${'a'.repeat(1000)}`]) {
    assert.equal(cleanLink(bad), null);
  }
  const fixers = parseFixers('instagram.com=kk.example, tiktok.com=tn.example,x.com=fx.example');
  assert.equal(embedLink('https://www.instagram.com/reel/abc/?igsh=1', fixers), 'https://kk.example/reel/abc/?igsh=1');
  assert.equal(embedLink('https://vm.tiktok.com/abc', fixers), 'https://vm.tn.example/abc');
  assert.equal(embedLink('https://m.tiktok.com/v/1', fixers), 'https://tn.example/v/1');
  assert.equal(embedLink('https://netflix.com/1', fixers), 'https://netflix.com/1');
  assert.equal(embedLink('https://youtu.be/abc', fixers), 'https://youtu.be/abc');
  assert.throws(() => parseFixers('instagram.com'), /MEME_LINK_FIXERS/);
  assert.equal(discordFileName('https://cdn.discordapp.com/attachments/1/2/cat.mp4?ex=1'), 'cat.mp4');
  assert.equal(discordFileName('https://cdn.discordapp.com.evil.example/cat.mp4'), null);
});

test('saves a link, shows it as a normal message and votes without touching the preview', async t => {
  const { directory, open, feature } = await setup(t);
  const [{ kind, payload }] = await run(feature, 'add', { name: 'reel', link: 'https://www.instagram.com/reel/abc/' });
  assert.equal(kind, 'reply');
  assert.equal(payload.flags, undefined);
  assert.match(payload.content, /^### 🖼️ reel\n-# by <@a> · <t:\d+:d>\nhttps:\/\/kkinstagram\.com\/reel\/abc\/$/);
  assert.match(readFileSync(join(directory, 'library.json'), 'utf8'), /www\.instagram\.com/);

  const up = payload.components[0].toJSON().components[0].custom_id;
  const voted = (await press(feature, up, 'b')).at(-1).payload;
  assert.deepEqual(Object.keys(voted), ['components']);
  assert.deepEqual(voted.components[0].toJSON().components.map(button => button.label), ['1', '0', 'rating +1']);

  const restarted = await open();
  assert.match((await run(restarted, 'show', { name: 'reel' }))[0].payload.content, /kkinstagram/);
  assert.match((await run(restarted, 'random'))[0].payload.content, /kkinstagram/);
  assert.match((await run(restarted, 'remove', { name: 'reel' }))[0].payload.content, /^Removed/);
  assert.deepEqual(readdirSync(directory), ['library.json']);
});

test('saves the file behind a Discord link, because those links expire', async t => {
  const { directory, feature } = await setup(t);
  const link = 'https://cdn.discordapp.com/attachments/1/2/cat.mp4?ex=1';
  const { files } = card(await run(feature, 'add', { name: 'cat', link }));
  assert.equal(readFileSync(join(directory, files[0].name), 'utf8'), link);
  assert.match((await run(feature, 'add', { name: 'big', link, limit: 10 })).at(-1).payload, /smaller/);
});

test('needs exactly one of file and link, a real link, and permission to post previews', async t => {
  const { feature } = await setup(t);
  const link = 'https://youtu.be/abc';
  const answer = async options => (await run(feature, 'add', { name: 'x', ...options }))[0].payload.content;
  assert.match(await answer({}), /either/);
  assert.match(await answer({ link, file: upload('a.png') }), /either/);
  assert.match(await answer({ link: 'nope' }), /not a web link/);
  assert.match(await answer({ link, canLink: false }), /Embed Links/);
  assert.match(await answer({ link }), /youtu\.be\/abc$/);
  assert.match(await answer({ link }), /already/);
});
