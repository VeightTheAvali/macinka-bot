import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRemindersFeature, nextOccurrence } from './index.js';

const TZ = 'Europe/Prague';
const START = Date.UTC(2026, 11, 13, 11, 10); // Sunday 12:10 in Prague

async function setup({ dmFails = false } = {}) {
  const statePath = join(mkdtempSync(join(tmpdir(), 'remind-')), 'state.json');
  const clock = { now: START };
  const dms = [];
  const posts = [];
  const client = {
    users: {
      fetch: async id => ({
        send: async payload => {
          if (dmFails) throw new Error('Cannot send messages to this user');
          dms.push({ id, payload });
        },
      }),
    },
    channels: {
      fetch: async id => ({ isTextBased: () => true, send: async payload => { posts.push({ id, payload }); } }),
    },
  };
  const make = () => createRemindersFeature(client, { statePath, timeZone: TZ, now: () => clock.now });
  return { feature: await make(), make, clock, dms, posts, statePath };
}

const base = { userId: 'u1', target: 'user', channelId: 'c1', guildId: 'g1' };

test('a reminder is sent by DM when it is due, then removed', async () => {
  const { feature, clock, dms } = await setup();
  const { reminder } = await feature.addReminder({ ...base, when: '10m', what: 'Take the pizza out' });
  assert.equal(reminder.id, 1);

  clock.now += 9 * 60_000;
  await feature.checkDue();
  assert.equal(dms.length, 0);

  clock.now += 60_000;
  await feature.checkDue();
  assert.equal(dms.length, 1);
  assert.equal(dms[0].payload.embeds[0].data.description, 'Take the pizza out');
  assert.equal(feature.userReminders('u1').length, 0);
});

test('channel reminders post in the channel and mention nobody', async () => {
  const { feature, clock, posts } = await setup();
  await feature.addReminder({ ...base, target: 'channel', channelId: 'c9', when: '1h', what: 'Deadline @everyone' });
  clock.now += 3_600_000;
  await feature.checkDue();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, 'c9');
  assert.match(posts[0].payload.content, /Reminder from <@u1>/);
  assert.deepEqual(posts[0].payload.allowedMentions, { users: [] });
});

test('closed DMs fall back to the channel with a ping', async () => {
  const { feature, clock, posts } = await setup({ dmFails: true });
  await feature.addReminder({ ...base, when: '5m', what: 'Stretch' });
  clock.now += 5 * 60_000;
  await feature.checkDue();
  assert.equal(posts[0].payload.content, '<@u1>');
  assert.deepEqual(posts[0].payload.allowedMentions, { users: ['u1'] });
});

test('reminders survive a restart and late ones are marked late', async () => {
  const { feature, make, clock, dms, statePath } = await setup();
  await feature.addReminder({ ...base, when: '18:00', what: 'Call grandma' });
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).reminders.length, 1);

  clock.now = Date.UTC(2026, 11, 13, 19, 0); // bot was offline at 18:00 Prague
  const restarted = await make();
  await restarted.checkDue();
  assert.equal(dms.length, 1);
  assert.equal(dms[0].payload.embeds[0].data.fields[0].name, 'Late');
});

test('repeating reminders move to the next day at the same local time', async () => {
  const { feature, clock, dms } = await setup();
  const { reminder } = await feature.addReminder({ ...base, when: 'tomorrow 9:00', what: 'Standup', repeat: 'daily' });
  clock.now = reminder.dueAt;
  await feature.checkDue();
  assert.equal(dms.length, 1);
  const [next] = feature.userReminders('u1');
  assert.equal(next.dueAt, Date.UTC(2026, 11, 15, 8, 0));

  assert.equal(nextOccurrence({ dueAt: Date.UTC(2026, 11, 14, 8, 0), repeat: 'weekly' }, Date.UTC(2026, 11, 30), TZ), Date.UTC(2027, 0, 4, 8, 0));
});

test('rejects times it cannot understand or that are in the past', async () => {
  const { feature } = await setup();
  assert.match((await feature.addReminder({ ...base, when: 'someday', what: 'x' })).error, /don't understand/);
  assert.match((await feature.addReminder({ ...base, when: '2026-12-01 10:00', what: 'x' })).error, /in the past/);
  assert.match((await feature.addReminder({ ...base, when: '2028-01-01', what: 'x' })).error, /a year ahead/);
});

test('only the owner or a moderator can cancel', async () => {
  const { feature } = await setup();
  const { reminder } = await feature.addReminder({ ...base, when: '1d', what: 'Exam' });
  assert.match((await feature.cancelReminder(reminder.id, 'someone-else')).error, /no reminder/);
  assert.equal((await feature.cancelReminder(reminder.id, 'mod', true)).reminder.id, reminder.id);
  assert.equal(feature.userReminders('u1').length, 0);
});

test('a failing reminder is retried, not lost', async () => {
  const ctx = await setup({ dmFails: true });
  await ctx.feature.addReminder({ ...base, when: '1m', what: 'Retry me' });
  ctx.clock.now += 60_000;
  // Channel fallback broken too.
  const feature = await createRemindersFeature({
    users: { fetch: async () => { throw new Error('down'); } },
    channels: { fetch: async () => { throw new Error('down'); } },
  }, { statePath: ctx.statePath, timeZone: TZ, now: () => ctx.clock.now });
  await feature.checkDue();
  assert.equal(feature.userReminders('u1').length, 1);
  assert.equal(feature.userReminders('u1')[0].attempts, 1);
});
