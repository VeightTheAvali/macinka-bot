import assert from 'node:assert/strict';
import test from 'node:test';
import { findFeatureChannel, isFeatureChannel } from './find-channel.js';

test('matches a channel by ID or, without one, by name', () => {
  assert.equal(isFeatureChannel({ id: '1', name: 'x' }, '1', /^citaty$/), true);
  assert.equal(isFeatureChannel({ id: '2', name: 'citaty' }, '1', /^citaty$/), false);
  assert.equal(isFeatureChannel({ id: '2', name: 'citaty' }, '', /^citaty$/), true);
  assert.equal(isFeatureChannel(null, '', /^citaty$/), false);
});

test('finds a channel by name when no ID is configured', async () => {
  const channels = [
    { id: 'a', name: 'general', isTextBased: () => true, send() {} },
    { id: 'b', name: 'citaty', isTextBased: () => true, send() {} },
  ];
  const guild = { channels: { cache: { find: predicate => channels.find(predicate) } } };
  assert.equal((await findFeatureChannel(guild, '', /^citaty$/)).id, 'b');
  assert.equal(await findFeatureChannel(guild, '', /^nope$/), null);
});
