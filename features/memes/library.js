import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const MEDIA_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov']);
export const MAX_NAME_LENGTH = 40;

const INDEX_NAME = 'library.json';

export class MemeError extends Error {}

// Spaces become underscores, so "free pomdo" and "free_pomdo" are the same meme.
export function cleanName(value) {
  const name = String(value ?? '').normalize('NFC').trim().replace(/\s+/g, '_');
  if (!name || [...name].length > MAX_NAME_LENGTH || !/^[\p{L}\p{M}\p{N}_-]+$/u.test(name)) return null;
  return name;
}

// What names are compared by: case and accents don't matter.
export function nameKey(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, '_').toLowerCase();
}

export function mediaExtension(fileName) {
  const extension = /\.([a-z0-9]+)$/i.exec(String(fileName ?? ''))?.[1].toLowerCase();
  return MEDIA_EXTENSIONS.has(extension) ? extension : null;
}

export function countVotes(meme) {
  const votes = Object.values(meme.votes);
  const up = votes.filter(vote => vote === 1).length;
  const down = votes.length - up;
  return { up, down, rating: up - down };
}

// Memes live in one folder on the bot's computer: the media files, plus library.json with
// their names, links, authors and votes. A meme has either a file or a link. Copying the folder backs up or moves everything.
export async function openLibrary(directory, { maxBytes = Infinity, now = Date.now } = {}) {
  const indexPath = join(directory, INDEX_NAME);
  await mkdir(directory, { recursive: true });
  let saved = null;
  try {
    saved = JSON.parse(await readFile(indexPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (saved !== null && !Array.isArray(saved?.memes)) {
    throw new Error(`${indexPath} must contain a list of memes.`);
  }
  const memes = new Map((saved?.memes ?? []).map(meme => [meme.id, { ...meme, votes: meme.votes ?? {} }]));
  let writes = Promise.resolve();

  // Writes go one after another through a temporary file, so a crash can't leave half a library.
  function save() {
    const write = writes.then(async () => {
      const temporaryPath = `${indexPath}.tmp`;
      await writeFile(temporaryPath, `${JSON.stringify({ memes: [...memes.values()] }, null, 2)}\n`);
      await rename(temporaryPath, indexPath);
    });
    writes = write.catch(() => {});
    return write;
  }

  function filePath(meme) {
    return join(directory, meme.file);
  }

  function find(name) {
    const key = nameKey(name);
    return [...memes.values()].find(meme => nameKey(meme.name) === key) ?? null;
  }

  // Why a meme can't be added, or null when it can.
  function addProblem(name, size) {
    const existing = find(name);
    if (existing) return `There is already a meme called **${existing.name.replaceAll('_', '\\_')}**. Pick another name.`;
    const used = [...memes.values()].reduce((sum, meme) => sum + (meme.size || 0), 0);
    if (size && used + size > maxBytes) return 'The meme library is full. A moderator has to remove some memes first.';
    return null;
  }

  async function deleteFile(meme) {
    if (meme.file) await rm(filePath(meme), { force: true });
  }

  async function add({ name, extension, data, link, userId }) {
    const id = randomBytes(6).toString('hex');
    const media = link ? { link, size: 0 } : { file: `${id}.${extension}`, size: data.length };
    const meme = { id, name, ...media, addedBy: userId, addedAt: now(), votes: {} };
    if (meme.file) await writeFile(filePath(meme), data);
    // Checked after the file is written, with nothing awaited before the meme is listed, so two
    // people adding the same name at once can't both succeed.
    const problem = addProblem(name, meme.size);
    if (problem) {
      await deleteFile(meme);
      throw new MemeError(problem);
    }
    memes.set(id, meme);
    try {
      await save();
    } catch (error) {
      memes.delete(id);
      await deleteFile(meme);
      throw error;
    }
    return meme;
  }

  // One vote per member: the same vote again takes it back, the other one replaces it.
  async function vote(id, userId, value) {
    const meme = memes.get(id);
    if (!meme) return null;
    if (meme.votes[userId] === value) delete meme.votes[userId];
    else meme.votes[userId] = value;
    await save();
    return meme;
  }

  async function remove(id) {
    const meme = memes.get(id);
    if (!meme) return false;
    memes.delete(id);
    try {
      await save();
    } catch (error) {
      memes.set(id, meme);
      throw error;
    }
    await deleteFile(meme);
    return true;
  }

  return {
    add, addProblem, vote, remove, find, filePath,
    get: id => memes.get(id) ?? null,
    list: () => [...memes.values()],
    flush: () => writes,
  };
}
