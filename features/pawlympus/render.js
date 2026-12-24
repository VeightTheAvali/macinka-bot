// Draws a spin as a GIF that plays once, plus a sharp PNG of its last frame.
// The work happens in one reused worker thread, one spin at a time.
import { Worker } from 'node:worker_threads';

const TIME_LIMIT = 15_000;
const QUEUE_LIMIT = 25;
// The worker keeps about 200 MB for its canvases, so it is closed when nobody plays.
const IDLE_LIMIT = 2 * 60_000;

export function createRenderer({
  workerUrl = new URL('./render-worker.js', import.meta.url),
  timeLimit = TIME_LIMIT,
  queueLimit = QUEUE_LIMIT,
  idleLimit = IDLE_LIMIT,
} = {}) {
  const queue = [];
  let worker = null;
  let current = null;
  let nextId = 1;
  let missing = false;
  let idleTimer = null;

  function finish(result) {
    clearTimeout(current.timer);
    const { resolve } = current;
    current = null;
    resolve(result);
    advance();
  }

  // Drops a broken, stuck or idle worker; the next spin starts a new one.
  function drop(reason) {
    const broken = worker;
    worker = null;
    broken?.terminate();
    if (!current) return;
    console.error('Pawlympus picture failed:', reason);
    finish(null);
  }

  function start() {
    const started = new Worker(workerUrl);
    started.on('message', message => {
      if (started !== worker) return;
      if (message.missing) {
        missing = true;
        drop(`it needs @napi-rs/canvas (run npm install): ${message.missing}`);
        return;
      }
      if (message.id !== current?.id) return;
      if (message.error) {
        console.error('Pawlympus picture failed:', message.error);
        finish(null);
        return;
      }
      const { gif, png, durationMs } = message.result;
      finish({ gif: asBuffer(gif), png: asBuffer(png), durationMs });
    });
    started.on('error', error => started === worker && drop(error));
    started.on('exit', code => started === worker && drop(`the worker stopped (${code})`));
    return started;
  }

  function advance() {
    if (current) return;
    const job = queue.shift();
    if (!job) {
      worker?.unref(); // an idle worker must not keep the process alive
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => drop('idle'), idleLimit);
      idleTimer.unref();
      return;
    }
    if (missing) {
      job.resolve(null);
      advance();
      return;
    }
    clearTimeout(idleTimer);
    current = job;
    try {
      worker ??= start();
      worker.ref();
      job.timer = setTimeout(() => drop(`no answer after ${timeLimit} ms`), timeLimit);
      worker.postMessage({ id: job.id, job: job.data });
    } catch (error) {
      drop(error);
    }
  }

  return function renderSpin({ spin, bet } = {}) {
    if (missing) return Promise.resolve(null);
    if (queue.length >= queueLimit) {
      console.error('Pawlympus picture skipped: too many spins are waiting.');
      return Promise.resolve(null);
    }
    return new Promise(resolve => {
      queue.push({ id: nextId++, data: { spin, bet }, resolve, timer: null });
      advance();
    });
  };
}

const asBuffer = bytes => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export const renderSpin = createRenderer();
