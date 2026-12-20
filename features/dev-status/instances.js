import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import { readJsonState, writeJsonState } from '../../lib/json-state.js';

export const INSTANCES_STATE_PATH = '.bot-instances.json';
// An instance counts as online while its heartbeat is newer than this.
export const ONLINE_WINDOW_MS = 3 * 60_000;
// Entries for instances that stopped without saying so are dropped after a day.
const FORGET_AFTER_MS = 24 * 60 * 60_000;

export function newInstanceId() {
  return `${hostname()}-${process.pid}-${randomBytes(3).toString('hex')}`;
}

export function onlineInstances(instances, nowMs, windowMs = ONLINE_WINDOW_MS) {
  return Object.entries(instances ?? {})
    .filter(([, instance]) => nowMs - Date.parse(instance.lastSeenAt) <= windowMs)
    .map(([id, instance]) => ({ id, ...instance }))
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

// Every running bot writes a heartbeat into one shared state document, so any of them can
// tell how many copies are connected at once (two copies answer every command twice).
export function createInstanceRegistry({
  statePath = INSTANCES_STATE_PATH,
  instanceId = newInstanceId(),
  info = {},
  now = () => new Date(),
  read = readJsonState,
  write = writeJsonState,
} = {}) {
  const startedAt = now().toISOString();

  function ownEntry() {
    return {
      host: hostname(),
      pid: process.pid,
      ...info,
      startedAt,
      lastSeenAt: now().toISOString(),
    };
  }

  async function update(change) {
    const state = await read(statePath) || {};
    state.instances ??= {};
    const nowMs = now().getTime();
    for (const [id, instance] of Object.entries(state.instances)) {
      if (nowMs - Date.parse(instance.lastSeenAt) > FORGET_AFTER_MS) delete state.instances[id];
    }
    change(state.instances);
    await write(statePath, state);
    return state.instances;
  }

  async function heartbeat() {
    const instances = await update(all => {
      all[instanceId] = ownEntry();
    });
    return onlineInstances(instances, now().getTime());
  }

  async function list() {
    const state = await read(statePath) || {};
    const instances = { ...state.instances, [instanceId]: { ...state.instances?.[instanceId], ...ownEntry() } };
    return onlineInstances(instances, now().getTime());
  }

  async function remove() {
    await update(all => {
      delete all[instanceId];
    });
  }

  return { instanceId, startedAt, heartbeat, list, remove };
}
