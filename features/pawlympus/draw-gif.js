// A small GIF writer for one shared palette. The package's own GifEncoder needs
// over 100 ms per frame, picks new colours each time (flicker) and always writes
// a loop block, so it can't make a picture that plays exactly once.
const CLEAR_AT = 4096;
const KEEP = 0; // palette slot 0 means "leave this pixel as it was"

// Weighted median cut, then a few k-means rounds. Colours are 0xRRGGBB.
export function buildPalette(pixelSets, size = 255) {
  const counts = new Uint32Array(1 << 18);
  for (const pixels of pixelSets) {
    for (let i = 0; i < pixels.length; i += 1) {
      const p = pixels[i];
      counts[((p & 0xfc) << 10) | ((p >>> 4) & 0xfc0) | ((p >>> 18) & 0x3f)] += 1;
    }
  }
  const colours = [];
  for (let key = 0; key < counts.length; key += 1) {
    if (!counts[key]) continue;
    // The square root keeps big plain areas from taking every slot.
    colours.push([(key >> 12) * 4 + 2, ((key >> 6) & 63) * 4 + 2, (key & 63) * 4 + 2, Math.sqrt(counts[key])]);
  }

  const makeBox = items => {
    let weight = 0;
    const sum = [0, 0, 0];
    const squares = [0, 0, 0];
    for (const c of items) {
      weight += c[3];
      for (let k = 0; k < 3; k += 1) {
        sum[k] += c[k] * c[3];
        squares[k] += c[k] * c[k] * c[3];
      }
    }
    const spread = sum.map((s, k) => squares[k] - (s * s) / weight);
    const axis = spread.indexOf(Math.max(...spread));
    return { items, axis, score: items.length > 1 ? spread[axis] : -1, mean: sum.map(s => s / weight) };
  };
  const boxes = [makeBox(colours)];
  while (boxes.length < size) {
    let best = 0;
    for (let i = 1; i < boxes.length; i += 1) if (boxes[i].score > boxes[best].score) best = i;
    const { items, axis, score, mean } = boxes[best];
    if (score <= 0) break;
    const low = items.filter(c => c[axis] <= mean[axis]);
    const high = items.filter(c => c[axis] > mean[axis]);
    if (!low.length || !high.length) break;
    boxes[best] = makeBox(low);
    boxes.push(makeBox(high));
  }
  let means = boxes.map(box => box.mean);
  for (let round = 0; round < 2; round += 1) {
    const totals = means.map(() => [0, 0, 0, 0]);
    for (const c of colours) {
      const total = totals[nearest(means, c[0], c[1], c[2])];
      for (let k = 0; k < 3; k += 1) total[k] += c[k] * c[3];
      total[3] += c[3];
    }
    means = totals.map((t, i) => (t[3] ? [t[0] / t[3], t[1] / t[3], t[2] / t[3]] : means[i]));
  }
  return means.map(m => m.map(Math.round));
}

function nearest(palette, r, g, b) {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < palette.length; i += 1) {
    const c = palette[i];
    const dr = c[0] - r;
    const dg = c[1] - g;
    const db = c[2] - b;
    const distance = 3 * dr * dr + 5 * dg * dg + 2 * db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

export class PaletteMap {
  constructor(palette) {
    this.palette = palette;
    this.cache = new Uint8Array(1 << 18); // filled as colours turn up
  }

  slot(pixel) {
    const key = ((pixel & 0xfc) << 10) | ((pixel >>> 4) & 0xfc0) | ((pixel >>> 18) & 0x3f);
    const known = this.cache[key];
    if (known) return known;
    const found = nearest(this.palette, pixel & 255, (pixel >>> 8) & 255, (pixel >>> 16) & 255) + 1;
    this.cache[key] = found;
    return found;
  }
}

// LZW tables are shared: the worker encodes one GIF at a time.
const children = new Int32Array(4096 * 256);
let generation = 0;

export class GifWriter {
  constructor(width, height, paletteMap) {
    this.width = width;
    this.height = height;
    this.shown = new Uint8Array(width * height);
    this.area = new Uint8Array(width * height); // scratch, reused by every frame
    this.output = new Uint8Array(1 << 20);
    this.reset(paletteMap);
  }

  reset(paletteMap) {
    this.map = paletteMap;
    this.pixels = null;
    this.shown.fill(0);
    if (this.output.length > (1 << 21)) this.output = new Uint8Array(1 << 20);
    this.length = 0;
    this.pending = null;
    this.durationMs = 0;
    this.frames = 0;
    this.header();
  }

  room(bytes) {
    if (this.length + bytes <= this.output.length) return;
    const bigger = new Uint8Array(Math.max(this.output.length * 2, this.length + bytes));
    bigger.set(this.output.subarray(0, this.length));
    this.output = bigger;
  }

  bytes(...values) {
    this.room(values.length);
    for (const value of values) this.output[this.length++] = value;
  }

  word(value) {
    this.bytes(value & 255, (value >> 8) & 255);
  }

  // No NETSCAPE loop block: the GIF then plays once and stops on its last frame.
  header() {
    this.bytes(...Buffer.from('GIF89a'));
    this.word(this.width);
    this.word(this.height);
    this.bytes(0xf7, KEEP, 0, 0, 0, 0);
    for (let i = 0; i < 255; i += 1) this.bytes(...(this.map.palette[i] ?? [0, 0, 0]));
  }

  // `pixels` is the whole picture as RGBA words. Only what changed is written,
  // and a frame that changes nothing just makes the last one stay longer.
  addFrame(pixels, delayMs) {
    this.durationMs += delayMs;
    const { width, height, shown, map } = this;
    const before = this.pixels;
    const area = this.area.fill(KEEP);
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0, i = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1, i += 1) {
        if (before !== null && before[i] === pixels[i]) continue;
        const slot = map.slot(pixels[i]);
        if (slot === shown[i]) continue;
        shown[i] = slot;
        area[i] = slot;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
    }
    this.pixels = pixels;
    if (right < 0) {
      this.pending.delay += delayMs;
      return;
    }
    this.flushDelay();
    this.frames += 1;
    this.bytes(0x21, 0xf9, 4, 0x05); // keep the picture, slot 0 is see-through
    this.pending = { at: this.length, delay: delayMs };
    this.word(0);
    this.bytes(KEEP, 0, 0x2c);
    this.word(left);
    this.word(top);
    this.word(right - left + 1);
    this.word(bottom - top + 1);
    this.bytes(0, 8);
    this.compress(area, left, top, right, bottom);
  }

  flushDelay() {
    if (!this.pending) return;
    const hundredths = Math.round(this.pending.delay / 10);
    this.output[this.pending.at] = hundredths & 255;
    this.output[this.pending.at + 1] = hundredths >> 8;
  }

  compress(area, left, top, right, bottom) {
    this.room((right - left + 1) * (bottom - top + 1) * 2 + 1024);
    const out = this.output;
    let at = this.length;
    let blockStart = at++;
    let bits = 0;
    let bitCount = 0;
    let size = 9;
    let next = 258;
    generation = generation >= 500_000 ? 1 : generation + 1;
    if (generation === 1) children.fill(0);

    const emit = code => {
      bits |= code << bitCount;
      bitCount += size;
      while (bitCount >= 8) {
        out[at++] = bits & 255;
        bits >>>= 8;
        bitCount -= 8;
        if (at - blockStart === 256) {
          out[blockStart] = 255;
          blockStart = at++;
        }
      }
    };

    emit(256);
    let prefix = -1;
    for (let y = top; y <= bottom; y += 1) {
      const end = y * this.width + right;
      for (let i = y * this.width + left; i <= end; i += 1) {
        const value = area[i];
        if (prefix < 0) {
          prefix = value;
          continue;
        }
        const slot = (prefix << 8) | value;
        const entry = children[slot];
        if (entry >>> 12 === generation) {
          prefix = entry & 4095;
          continue;
        }
        emit(prefix);
        if (next < CLEAR_AT) {
          if (next === 1 << size) size += 1;
          children[slot] = (generation << 12) | next;
          next += 1;
        } else {
          emit(256);
          size = 9;
          next = 258;
          generation += 1;
        }
        prefix = value;
      }
    }
    emit(prefix);
    if (next === 1 << size && size < 12) size += 1;
    emit(257);
    if (bitCount > 0) out[at++] = bits & 255;
    // Close the open block. An empty one is already the terminator.
    const used = at - blockStart - 1;
    out[blockStart] = used;
    if (used > 0) out[at++] = 0;
    this.length = at;
  }

  finish() {
    this.flushDelay();
    this.bytes(0x3b);
    return this.output.slice(0, this.length);
  }
}
