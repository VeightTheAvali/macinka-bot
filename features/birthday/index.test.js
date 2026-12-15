import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBirthdayFeature } from './index.js';
import { importBirthdayCsvFile } from './import-csv.js';

const CSV_HEADER = 'UserId,Username,DisplayName,Nickname,MonthDayDisp,Month,Day,TimeZone';

async function setup(t, {
  members = {},
  initialTime = '2026-01-15T00:30:00.000Z',
  roleId = '',
} = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'birthday-'));
  const statePath = join(directory, 'birthdays.json');
  if (Object.keys(members).length) writeFileSync(statePath, JSON.stringify({ version: 1, members }));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  let currentTime = new Date(initialTime);
  const announcements = [];
  const roleChanges = [];
  const roleMembers = new Map();
  const announcementChannel = {
    id: 'birthday-channel',
    isTextBased: () => true,
    send: async payload => announcements.push(payload),
  };
  const guild = {
    commands: { create: async command => command },
    channels: { fetch: async () => announcementChannel },
    members: {
      fetch: async userId => {
        if (!roleMembers.has(userId)) {
          const roles = new Set();
          roleMembers.set(userId, {
            roles: {
              cache: { has: role => roles.has(role) },
              add: async role => {
                roles.add(role);
                roleChanges.push({ action: 'add', userId, role });
              },
              remove: async role => {
                roles.delete(role);
                roleChanges.push({ action: 'remove', userId, role });
              },
            },
          });
        }
        return roleMembers.get(userId);
      },
    },
  };
  const homeChannel = {
    guild,
    isTextBased: () => true,
    send: async () => {},
  };
  const client = { channels: { fetch: async () => homeChannel } };
  const feature = await createBirthdayFeature(client, {
    statePath,
    channelId: 'birthday-channel',
    roleId,
    now: () => currentTime,
  });

  return {
    feature,
    statePath,
    announcements,
    roleChanges,
    setTime: value => { currentTime = new Date(value); },
  };
}

test('imports BirthdayBot CSV rows and merges them without losing existing members', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'birthday-import-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const csvPath = join(directory, 'birthdays.csv');
  const statePath = join(directory, 'birthdays.json');
  writeFileSync(statePath, JSON.stringify({
    version: 1,
    members: { '123': { month: 1, day: 2, timeZone: 'Europe/Prague', lastAnnouncedYear: 2025 } },
  }));
  writeFileSync(csvPath, `\uFEFF${CSV_HEADER}\r\n`
    + '"123","old-user","Old Name",,Jan-02,1,2,\r\n'
    + '"987654321098765432","user","Name, With Comma",,Feb-29,2,29,"Europe/Prague"\r\n');

  const result = await importBirthdayCsvFile(csvPath, statePath);
  const state = JSON.parse(readFileSync(statePath, 'utf8'));

  assert.deepEqual(result, { imported: 2, added: 1, updated: 1 });
  assert.deepEqual(state.members['123'], {
    month: 1,
    day: 2,
    timeZone: 'Europe/Prague',
    lastAnnouncedYear: 2025,
  });
  assert.deepEqual(state.members['987654321098765432'], {
    month: 2,
    day: 29,
    timeZone: 'Europe/Prague',
  });
});

test('announces each birthday once per local year using each member timezone', async t => {
  const { feature, announcements, statePath, setTime } = await setup(t, {
    members: {
      '123456789012345678': { month: 1, day: 15, timeZone: 'Europe/Bratislava' },
      '987654321098765432': { month: 1, day: 15, timeZone: 'America/Los_Angeles' },
    },
  });

  await feature.checkSchedule();
  await feature.checkSchedule();
  assert.equal(announcements.length, 1);
  assert.match(announcements[0].embeds[0].data.description, /<@123456789012345678>/);

  setTime('2026-01-15T09:00:00.000Z');
  await feature.checkSchedule();
  assert.equal(announcements.length, 2);
  assert.match(announcements[1].embeds[0].data.description, /<@987654321098765432>/);

  const restarted = await setup(t, {
    members: JSON.parse(readFileSync(statePath, 'utf8')).members,
    initialTime: '2026-01-15T09:00:00.000Z',
  });
  await restarted.feature.checkSchedule();
  assert.equal(restarted.announcements.length, 0);
});

test('adds the optional birthday role on the birthday and removes it the following day', async t => {
  const { feature, roleChanges, setTime } = await setup(t, {
    members: { '123456789012345678': { month: 1, day: 15, timeZone: 'Europe/Prague' } },
    roleId: 'cake-role',
  });

  await feature.checkSchedule();
  assert.deepEqual(roleChanges, [{ action: 'add', userId: '123456789012345678', role: 'cake-role' }]);

  setTime('2026-01-16T00:00:00.000Z');
  await feature.checkSchedule();
  assert.deepEqual(roleChanges, [
    { action: 'add', userId: '123456789012345678', role: 'cake-role' },
    { action: 'remove', userId: '123456789012345678', role: 'cake-role' },
  ]);
});

