import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminAlerts, formatAdminError } from './admin-alerts.js';

test('formats error alerts without stack traces and prevents mentions', async () => {
  const sent = [];
  const client = {
    channels: {
      fetch: async id => {
        assert.equal(id, 'admin');
        return {
          isTextBased: () => true,
          send: async payload => sent.push(payload),
        };
      },
    },
  };
  const alerts = createAdminAlerts(client, { channelId: 'admin' });
  const error = new Error('request failed');
  error.stack = 'Error: request failed\nat private/path.js:1';

  assert.equal(formatAdminError(['Feature failed:', error]), '🚨 Bot error:\nFeature failed: Error: request failed');
  alerts.reportError(['Feature failed:', error]);
  assert.equal(sent.length, 0);

  await alerts.markReady();
  await alerts.sendMemoryUsage('RAM usage report');

  assert.deepEqual(sent.map(message => message.content), [
    '🚨 Bot error:\nFeature failed: Error: request failed',
    'RAM usage report',
  ]);
  assert.ok(sent.every(message => message.allowedMentions.parse.length === 0));
});
