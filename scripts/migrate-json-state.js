import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeJsonStateStore, importJsonState } from '../lib/json-state.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const STATE_FILES = [
  '.bot-status-state.json',
  '.birthdays.json',
  '.city-of-day-state.json',
  '.counting-state.json',
  '.furdle-daily.json',
  '.furdle-name-history.json',
  '.github-updates-state.json',
  '.goon-counter.json',
  '.moderation-warnings.json',
  '.quote-board.json',
  '.reminders.json',
  '.restricted-access-requests.json',
  '.server-stats.json',
  '.sticky-messages.json',
  '.trivia-state.json',
  '.twitter-posts-state.json',
  '.weather-message.json',
  '.wordle-stats-cache.json',
  '.wordle-stats-state.json',
  path.join('features', 'furdle', 'names.json'),
];

function isAlreadyExists(error) {
  return error.code === 6 || error.code === 'already-exists';
}

async function main() {
  const args = process.argv.slice(2);
  const overwrite = args.includes('--overwrite');
  if (args.some(argument => argument !== '--overwrite')) {
    throw new Error('Usage: npm run state:migrate [-- --overwrite]');
  }

  await initializeJsonStateStore();
  let imported = 0;
  let skipped = 0;

  for (const relativePath of STATE_FILES) {
    const filePath = path.join(ROOT, relativePath);
    let content;
    try {
      content = await readFile(filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        console.log(`Skipped missing file: ${relativePath}`);
        skipped += 1;
        continue;
      }
      throw error;
    }

    let state;
    try {
      state = JSON.parse(content);
    } catch (error) {
      throw new Error(`Could not parse ${relativePath}; no state was imported from this file.`, { cause: error });
    }

    try {
      await importJsonState(filePath, state, { overwrite });
      console.log(`Imported ${relativePath}`);
      imported += 1;
    } catch (error) {
      if (!overwrite && isAlreadyExists(error)) {
        console.log(`Skipped existing Firebase document: ${path.basename(relativePath)}`);
        skipped += 1;
        continue;
      }
      throw error;
    }
  }

  console.log(`State migration complete: ${imported} imported, ${skipped} skipped.`);
}

main().catch(error => {
  console.error('State migration failed:', error);
  process.exitCode = 1;
});
