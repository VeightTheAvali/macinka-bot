import assert from 'node:assert/strict';
import test from 'node:test';
import { detectRestartMode } from './restart.js';

test('knows when the bot can restart itself', () => {
  assert.equal(detectRestartMode({ MACINKA_SUPERVISED: '1' }), 'supervisor');
  assert.equal(detectRestartMode({ pm_id: '0' }), 'pm2');
  assert.equal(detectRestartMode({}), null);
});
