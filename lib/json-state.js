import { readFileSync, writeFileSync } from 'node:fs';

// Returns null when the file has not been created yet.
export function readJsonState(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function writeJsonState(path, state) {
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}
