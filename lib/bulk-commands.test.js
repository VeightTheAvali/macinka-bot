import assert from 'node:assert/strict';
import test from 'node:test';
import { createBulkCommandRegistrar } from './bulk-commands.js';

test('collects guild.commands.create calls and sends them in one bulk set()', async () => {
  const created = [];
  let bulkSet = null;
  const guild = {
    commands: {
      create: async data => { created.push(data); return data; },
      set: async list => { bulkSet = list; return list; },
    },
  };

  const registrar = createBulkCommandRegistrar(guild);
  await guild.commands.create({ name: 'furdle', description: 'Furdle' });
  await guild.commands.create({ name: 'zeuswildpaw', description: 'Zeus' });
  // Duplicate name overwrites previous definition rather than duplicating.
  await guild.commands.create({ name: 'furdle', description: 'Furdle updated' });

  assert.equal(created.length, 0);
  assert.equal(registrar.count(), 2);

  const count = await registrar.flush();
  assert.equal(count, 2);
  assert.deepEqual(bulkSet, [
    { name: 'furdle', description: 'Furdle updated' },
    { name: 'zeuswildpaw', description: 'Zeus' },
  ]);

  // After flush, create() delegates back to the original method.
  await guild.commands.create({ name: 'late', description: 'Late' });
  assert.deepEqual(created, [{ name: 'late', description: 'Late' }]);
});
