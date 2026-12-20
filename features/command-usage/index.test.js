import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createCommandUsageFeature, createUsageEmbed, usageCommand } from './index.js';

function chatInteraction({ commandName, subcommand = null, userId = 'u1', developer = false, period = null }) {
  const replies = [];
  return {
    replies,
    commandName,
    user: { id: userId },
    isChatInputCommand: () => true,
    inCachedGuild: () => true,
    member: { roles: { cache: [{ name: developer ? 'developer' : 'Member' }] } },
    guild: {
      commands: {
        fetch: async () => new Map([
          ['1', { name: 'cookie', type: 1, options: [] }],
          ['2', { name: 'hangman', type: 1, options: [{ type: 1, name: 'start' }] }],
          ['3', { name: 'usage', type: 1, options: [{ type: 3, name: 'period' }] }],
        ]),
      },
    },
    options: {
      getSubcommandGroup: () => null,
      getSubcommand: () => subcommand,
      getString: () => period,
    },
    reply: async payload => { replies.push(['reply', payload]); },
    deferReply: async payload => { replies.push(['defer', payload]); },
    editReply: async payload => { replies.push(['edit', payload]); },
  };
}

async function tempStatePath() {
  const directory = await mkdtemp(path.join(tmpdir(), 'usage-'));
  return path.join(directory, '.command-usage.json');
}

test('counts every slash command and shows unused ones to developers', async () => {
  const statePath = await tempStatePath();
  const feature = await createCommandUsageFeature({}, { statePath, saveDelayMs: 60_000 });

  feature.handleInteraction(chatInteraction({ commandName: 'cookie', userId: 'a' }));
  feature.handleInteraction(chatInteraction({ commandName: 'cookie', userId: 'b' }));
  feature.handleInteraction({ isChatInputCommand: () => false });

  const request = chatInteraction({ commandName: 'usage', developer: true, period: '7' });
  feature.handleInteraction(request);
  await new Promise(resolve => setImmediate(resolve));

  const [, edit] = request.replies.find(([kind]) => kind === 'edit');
  const embed = edit.embeds[0].data;
  assert.equal(embed.title, 'Command usage: last 7 days');
  assert.match(embed.description, /1\. `\/cookie`: 2 uses by 2 people/);
  assert.match(embed.description, /`\/usage`: 1 use by 1 person/);
  assert.deepEqual(embed.fields, [{ name: 'Not used (1)', value: '/hangman start' }]);

  await feature.flush();
  const saved = JSON.parse(await readFile(statePath, 'utf8'));
  assert.equal(saved.commands.cookie.total, 2);
  assert.deepEqual(saved.commands.cookie.users, ['a', 'b']);
});

test('refuses /usage without the developer role', async () => {
  const feature = await createCommandUsageFeature({}, { statePath: await tempStatePath(), saveDelayMs: 60_000 });
  const request = chatInteraction({ commandName: 'usage' });
  feature.handleInteraction(request);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(request.replies[0][0], 'reply');
  assert.match(request.replies[0][1].content, /Developer role/);
  await feature.flush();
});

test('shortens a long unused list to fit the embed field', () => {
  const unused = Array.from({ length: 200 }, (_, index) => `command-number-${index}`);
  const embed = createUsageEmbed({ rows: [], unused, totalUses: 0 }, { periodLabel: 'all time', since: '2026-12-20T00:00:00Z' });
  const field = embed.data.fields[0];
  assert.ok(field.value.length <= 1024);
  assert.match(field.value, /and \d+ more$/);
  assert.equal(usageCommand.name, 'usage');
});
