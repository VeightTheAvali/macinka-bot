import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { writeJsonState } from '../../lib/json-state.js';
import { loadBirthdayState, mergeBirthdayRecords, parseBirthdayBotCsv } from './data.js';

const STATE_PATH = fileURLToPath(new URL('../../.birthdays.json', import.meta.url));

export function importBirthdayCsvFile(csvPath, statePath = STATE_PATH) {
  const records = parseBirthdayBotCsv(readFileSync(csvPath, 'utf8'));
  const state = loadBirthdayState(statePath);
  const result = mergeBirthdayRecords(state, records);
  writeJsonState(statePath, result.state);
  return { imported: records.length, added: result.added, updated: result.updated };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const csvPath = process.argv[2];
    if (!csvPath) throw new Error('Usage: npm run birthdays:import -- <path-to-csv>');
    const result = importBirthdayCsvFile(csvPath);
    console.log(`Imported ${result.imported} birthday records (${result.added} added, ${result.updated} updated).`);
  } catch (error) {
    console.error(`Birthday CSV import failed: ${error.message}`);
    process.exitCode = 1;
  }
}
