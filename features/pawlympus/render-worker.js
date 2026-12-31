// Child process that draws and encodes, so a spin never blocks the bot and
// native Skia/canvas memory stays out of the bot's RSS.
import { GifWriter, PaletteMap, buildPalette } from './draw-gif.js';
import { HEIGHT, WIDTH } from './art-temple.js';
import { Scene } from './draw-scene.js';
import { MAX_DURATION, paletteStates, playSpin } from './draw-timeline.js';

const SIZE_LIMIT = 6 * 1024 * 1024;

process.on('disconnect', () => process.exit(0));

const canvas = await import('@napi-rs/canvas').catch(error => {
  process.send?.({ missing: error.message });
  return null;
});

let scene;
let writer;
const palettes = new Map();

function paletteFor(free) {
  if (!palettes.has(free)) {
    const samples = paletteStates(free).map(state => {
      scene.draw(state);
      return scene.pixels();
    });
    palettes.set(free, new PaletteMap(buildPalette(samples)));
  }
  return palettes.get(free);
}

function render({ spin, bet, needPng = true }) {
  scene ??= new Scene(canvas.createCanvas, 1);
  const palette = paletteFor(spin.free);
  let gif;
  let last;
  // A very long spin that comes out too big for Discord is made again, shorter
  // and with fewer frames.
  for (const [frame, limit] of [[65, MAX_DURATION], [90, 9000], [110, 6000]]) {
    if (!writer) writer = new GifWriter(WIDTH, HEIGHT, palette);
    else writer.reset(palette);
    last = playSpin({
      spin,
      bet,
      frame,
      limit,
      show(state, delay) {
        scene.draw(state);
        writer.addFrame(scene.pixels(), delay);
      },
    });
    gif = writer.finish();
    if (gif.length <= SIZE_LIMIT) break;
  }
  let png = null;
  if (needPng) {
    // `last` is already on `scene.canvas` after the final `show()` call, so we can
    // encode the still frame directly without keeping a second 2x canvas in memory.
    png = new Uint8Array(scene.canvas.toBuffer('image/png'));
  }
  return { gif, png, durationMs: writer.durationMs };
}

if (canvas) {
  process.on('message', ({ id, job }) => {
    try {
      const result = render(job);
      process.send?.({ id, result });
    } catch (error) {
      process.send?.({ id, error: error.stack ?? String(error) });
    }
  });
}
