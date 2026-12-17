import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as joinPath } from 'node:path';
import test from 'node:test';
import { join, kick, leave, maybe, newEvent, setSpots } from './events.js';
import { REMINDER_BEFORE_MS, buildEventButtons, buildEventEmbed, createEventFeature } from './index.js';

const TZ = 'Europe/Prague';
const START = Date.UTC(2026, 11, 13, 11, 10); // Sunday 12:10 in Prague

function event(spots = 2) {
  return newEvent({ id: 1, hostId: 'host', guildId: 'g', channelId: 'c', title: 'Bowling', startsAt: START + 86_400_000, spots });
}

test('spots fill up, then people go on the waitlist and move up when someone leaves', () => {
  const e = event(2);
  assert.ok(join(e, 'a').changed);
  assert.ok(join(e, 'b').changed);
  assert.equal(join(e, 'b').changed, false);
  assert.match(join(e, 'c').message, /waitlist \(#1\)/);
  assert.deepEqual(e.waitlist, ['c']);
  const result = leave(e, 'a');
  assert.deepEqual(result.promoted, ['c']);
  assert.deepEqual(e.going, ['b', 'c']);
});

test('maybe frees a spot, and changing spots bumps or promotes people', () => {
  const e = event(2);
  join(e, 'a'); join(e, 'b'); join(e, 'c');
  assert.deepEqual(maybe(e, 'a').promoted, ['c']);
  assert.deepEqual(e.maybe, ['a']);
  assert.deepEqual(setSpots(e, 1).bumped, ['c']);
  assert.deepEqual(e.waitlist, ['c']);
  assert.deepEqual(setSpots(e, 3).promoted, ['c']);
  assert.equal(kick(e, 'zzz').changed, false);
  assert.ok(kick(e, 'b').changed);
});

test('embed shows spots taken and buttons switch to the waitlist when full', () => {
  const e = event(1);
  join(e, 'a');
  join(e, 'b');
  const { data } = buildEventEmbed(e);
  assert.ok(data.fields.some(field => field.name.startsWith('Going · 1/1 spots taken · full')));
  assert.ok(data.fields.some(field => field.name === 'Waitlist · 1'));
  assert.equal(buildEventButtons(e)[0].components[0].data.label, 'Join waitlist');
  e.status = 'cancelled';
  assert.deepEqual(buildEventButtons(e), []);
});

async function setup() {
  const statePath = joinPath(mkdtempSync(joinPath(tmpdir(), 'event-')), 'state.json');
  const clock = { now: START };
  const posts = [];
  const dms = [];
  const channel = {
    id: 'c',
    isTextBased: () => true,
    send: async payload => { posts.push(payload); return { id: `m${posts.length}` }; },
    messages: { fetch: async id => ({ id, edit: async () => {} }) },
  };
  const client = {
    channels: { fetch: async () => channel },
    users: { fetch: async id => ({ send: async payload => dms.push([id, payload.content]) }) },
  };
  const make = () => createEventFeature(client, { statePath, timeZone: TZ, now: () => clock.now });
  return { feature: await make(), make, clock, posts, dms, channel };
}

test('creating an event posts it, gives the host a spot and survives a restart', async () => {
  const { feature, make, posts, channel } = await setup();
  const { event: created } = await feature.createEvent({ hostId: 'host', guildId: 'g', channel, title: 'Bowling', when: 'tomorrow 18:00', spots: 3 });
  assert.equal(posts.length, 1);
  assert.deepEqual(created.going, ['host']);
  assert.equal(created.messageId, 'm1');
  assert.equal((await feature.createEvent({ hostId: 'host', guildId: 'g', channel, title: 'x', when: 'nonsense', spots: 1 })).error.includes("don't understand"), true);
  const restarted = await make();
  assert.equal(restarted.findEvent(created.id).title, 'Bowling');
});

test('button clicks take spots, promote from the waitlist and DM the promoted person', async () => {
  const { feature, channel, dms } = await setup();
  const { event: created } = await feature.createEvent({ hostId: 'host', guildId: 'g', channel, title: 'Kino', when: 'tomorrow 18:00', spots: 1 });
  const replies = [];
  const click = (userId, action) => feature.handleButton({
    customId: `event:${action}:${created.id}`,
    user: { id: userId },
    reply: async payload => replies.push(payload.content),
    update: async () => {},
    followUp: async payload => replies.push(payload.content),
  });
  await click('a', 'join');
  assert.match(replies.at(-1), /waitlist/);
  await click('host', 'leave');
  assert.deepEqual(created.going, ['a']);
  assert.match(dms.at(-1)[1], /spot opened up/);
  assert.equal(dms.at(-1)[0], 'a');
});

test('everyone with a spot is pinged an hour before, once, and the event closes afterwards', async () => {
  const { feature, clock, posts, channel } = await setup();
  const { event: created } = await feature.createEvent({ hostId: 'host', guildId: 'g', channel, title: 'Pivo', when: '3h', spots: 4 });
  clock.now = created.startsAt - REMINDER_BEFORE_MS - 60_000;
  await feature.checkDue();
  assert.equal(posts.length, 1);
  clock.now = created.startsAt - REMINDER_BEFORE_MS + 1;
  await feature.checkDue();
  await feature.checkDue();
  assert.equal(posts.length, 2);
  assert.match(posts[1].content, /<@host>/);
  assert.deepEqual(posts[1].allowedMentions, { users: ['host'] });
  clock.now = created.startsAt + 7 * 3_600_000;
  await feature.checkDue();
  assert.equal(created.status, 'ended');
});
