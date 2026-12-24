// Worker thread that draws and encodes, so a spin never blocks the bot.
import { parentPort } from 'node:worker_threads';
import { GifWriter, PaletteMap, buildPalette } from './draw-gif.js';
import { HEIGHT, WIDTH } from './art-temple.js';
import { Scene } from './draw-scene.js';
import { MAX_DURATION, paletteStates, playSpin } from './draw-timeline.js';

const PNG_SCALE = 2;
const SIZE_LIMIT = 6 * 1024 * 1024;

const canvas = await import('@napi-rs/canvas').catch(error => {
  parentPort.postMessage({ missing: error.message });
  return null;
});

let small;
let large;
const palettes = new Map();

function paletteFor(free) {
  if (!palettes.has(free)) {
    const samples = paletteStates(free).map(state => {
      small.draw(state);
      return small.pixels();
    });
    palettes.set(free, new PaletteMap(buildPalette(samples)));
  }
  return palettes.get(free);
}

function render({ spin, bet }) {
  small ??= new Scene(canvas.createCanvas, 1);
  large ??= new Scene(canvas.createCanvas, PNG_SCALE);
  const palette = paletteFor(spin.free);
  let gif;
  let writer;
  let last;
  // A very long spin that comes out too big for Discord is made again, shorter
  // and with fewer frames.
  for (const [frame, limit] of [[50, MAX_DURATION], [80, 9000], [100, 6000]]) {
    writer = new GifWriter(WIDTH, HEIGHT, palette);
    last = playSpin({
      spin,
      bet,
      frame,
      limit,
      show(state, delay) {
        small.draw(state);
        writer.addFrame(small.pixels(), delay);
      },
    });
    gif = writer.finish();
    if (gif.length <= SIZE_LIMIT) break;
  }
  large.draw(last);
  const png = new Uint8Array(large.canvas.toBuffer('image/png'));
  return { gif, png, durationMs: writer.durationMs };
}

if (canvas) {
  parentPort.on('message', ({ id, job }) => {
    try {
      const result = render(job);
      parentPort.postMessage({ id, result }, [result.gif.buffer, result.png.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: error.stack ?? String(error) });
    }
  });
}
