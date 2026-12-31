// Draws one moment of a spin from a plain state object. The same code makes the
// GIF frames and, at a bigger scale, the final PNG.
import { SANS, SymbolArt, orbColours, sparkle } from './art-symbols.js';
import { CELL_H, CELL_W, GRID, HEADER, HEIGHT, SERIF, STATUS, WIDTH, paintTemple, panel } from './art-temple.js';

const INK = '#150b30';
const SPRITE = 74;
// Panel top, panel bottom and light rays for each banner tier.
const BANNERS = [
  ['#43269a', '#2b1569', '#6d4fd6'],
  ['#1f4fae', '#143178', '#3387cf'],
  ['#7420aa', '#4a1180', '#a04fd0'],
  ['#a81e60', '#6e0f45', '#d0508a'],
  ['#b3520f', '#7a2a08', '#e08a2c'],
];

export const cellCenter = (column, row) => [GRID.x + (column + 0.5) * CELL_W, GRID.y + (row + 0.5) * CELL_H];

// At most two decimals, thousand separators, no trailing zeros.
export function formatNumber(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}
export const formatPoints = (hundredths, bet) => formatNumber((hundredths * bet) / 100);

export function fitFont(c, text, maxWidth, size, family = SANS) {
  c.font = `bold ${size}px ${family}`;
  const width = c.measureText(text).width;
  if (width <= maxWidth) return size;
  const fitted = Math.max(8, Math.floor((size * maxWidth) / width));
  c.font = `bold ${fitted}px ${family}`;
  return fitted;
}

function gold(c, y0, y1) {
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#fffbe0');
  g.addColorStop(0.5, '#ffd84f');
  g.addColorStop(1, '#ee9417');
  return g;
}

function outlined(c, text, x, y, fill, width) {
  c.lineJoin = 'round';
  c.lineWidth = width;
  c.strokeStyle = INK;
  c.strokeText(text, x, y);
  c.fillStyle = fill;
  c.fillText(text, x, y);
}

export class Scene {
  constructor(createCanvas, scale) {
    this.createCanvas = createCanvas;
    this.scale = scale;
    this.art = new SymbolArt(createCanvas, Math.round(SPRITE * scale));
    this.temples = new Map();
    this.canvas = createCanvas(WIDTH * scale, HEIGHT * scale);
    this.context = this.canvas.getContext('2d');
  }

  temple(free) {
    if (!this.temples.has(free)) this.temples.set(free, paintTemple(this.createCanvas, this.scale, free));
    return this.temples.get(free);
  }

  /*
   * state: { free, header: { left, right, pulse }, status, items, marks, dim, shade, flash, comets, banner, sparks }
   * items: { cell, x, y, grow, stretch, plate, bright, glow } with x, y the centre
   */
  draw(state) {
    const c = this.context;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.drawImage(this.temple(state.free), 0, 0);
    c.scale(this.scale, this.scale);

    c.save();
    c.beginPath();
    c.rect(GRID.x, GRID.y, GRID.w, GRID.h);
    c.clip();
    if (state.banner) this.rays(BANNERS[state.banner.tier][2]);
    for (const item of state.items) if (!item.front) this.item(item);
    if (state.dim) {
      c.fillStyle = `rgba(10,5,34,${state.dim})`;
      c.fillRect(GRID.x, GRID.y, GRID.w, GRID.h);
    }
    for (const item of state.items) if (item.front) this.item(item);
    for (const spark of state.sparks ?? []) sparkle(c, spark.x, spark.y, spark.r, spark.fill);
    for (const mark of state.marks ?? []) this.mark(mark);
    if (state.flash) {
      c.fillStyle = `rgba(214,204,255,${state.flash})`;
      c.fillRect(GRID.x, GRID.y, GRID.w, GRID.h);
    }
    if (state.banner) this.banner(state.banner);
    c.restore();

    if (state.free) this.header(state.header);
    this.status(state.status);
    for (const comet of state.comets ?? []) this.comet(comet);
  }

  item({ cell, x, y, grow = 1, stretch = 1, plate = 0, glow = 0, alpha = 1 }) {
    if (grow <= 0) return;
    const c = this.context;
    c.globalAlpha = alpha;
    if (plate) c.drawImage(this.art.plate(), x - 41 * plate, y - 36.5 * plate, 82 * plate, 73 * plate);
    if (glow) {
      const [light, mid] = cell.id === 'orb' ? orbColours(cell.value) : ['#fff6b0', '#ffc021'];
      c.beginPath();
      c.arc(x, y + 1, 28 + glow * 7, 0, Math.PI * 2);
      c.fillStyle = mid;
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = light;
      c.stroke();
    }
    const w = SPRITE * grow * (2 - stretch);
    const h = SPRITE * grow * stretch;
    c.drawImage(this.art.cell(cell), x - w / 2, y + SPRITE * grow / 2 - h, w, h);
    c.globalAlpha = 1;
  }

  // The little win label that sits on a group of winning symbols.
  mark({ text, x, y, grow = 1 }) {
    const c = this.context;
    const size = fitFont(c, text, 210, 25);
    const width = c.measureText(text).width + 24;
    const half = width / 2;
    const left = Math.max(GRID.x + half + 4, Math.min(GRID.x + GRID.w - half - 4, x));
    c.save();
    c.translate(left, y);
    c.scale(grow, grow);
    c.beginPath();
    c.roundRect(-half, -19, width, 38, 19);
    c.fillStyle = '#2a0f5c';
    c.fill();
    c.lineWidth = 3;
    c.strokeStyle = '#ffd84f';
    c.stroke();
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#ffffff';
    c.fillText(text, 0, size * 0.36);
    c.restore();
  }

  header({ left, right, pulse = 0 }) {
    const c = this.context;
    panel(c, HEADER, ['#5a1f86', '#2f0f55']);
    const baseline = HEADER.y + HEADER.h / 2;
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    let size = fitFont(c, left, 330, 22);
    outlined(c, left, HEADER.x + 18, baseline + size * 0.36, '#ffffff', 4);
    const chip = 172;
    const edge = HEADER.x + HEADER.w - 6;
    c.beginPath();
    c.roundRect(edge - chip, HEADER.y + 6, chip, HEADER.h - 12, 8);
    c.fillStyle = pulse ? '#ffcf3f' : '#1c0a38';
    c.fill();
    c.textAlign = 'center';
    size = fitFont(c, right, chip - 16, 23);
    if (pulse) {
      c.fillStyle = '#3a1300';
      c.fillText(right, edge - chip / 2, baseline + size * 0.36);
    } else {
      outlined(c, right, edge - chip / 2, baseline + size * 0.36, '#ffd84f', 4);
    }
  }

  // status: { main, unit, pill, tone, pulse }
  status({ main, unit = '', pill = '', tone = 'plain', pulse = 0 }) {
    const c = this.context;
    panel(c, STATUS);
    const middle = STATUS.y + STATUS.h / 2;
    let room = STATUS.w - 36;
    c.textBaseline = 'alphabetic';
    if (pill) {
      const size = fitFont(c, pill, 190, 25);
      const width = Math.max(76, c.measureText(pill).width + 26);
      const x = STATUS.x + STATUS.w - 10 - width;
      c.beginPath();
      c.roundRect(x, STATUS.y + 10, width, STATUS.h - 20, 10);
      c.fillStyle = tone === 'orb' ? '#8a2be2' : tone === 'win' ? '#7a3b00' : '#33246e';
      c.fill();
      c.lineWidth = 2.5;
      c.strokeStyle = tone === 'plain' ? '#7a68c9' : '#ffd84f';
      c.stroke();
      c.textAlign = 'center';
      outlined(c, pill, x + width / 2, middle + size * 0.36, '#ffffff', 4);
      room -= width + 14;
    }
    c.textAlign = 'left';
    c.font = `bold 20px ${SANS}`;
    const unitWidth = unit ? c.measureText(unit).width + 10 : 0;
    const size = fitFont(c, main, room - unitWidth, pulse ? 36 : 33);
    const x = STATUS.x + 18;
    const winning = tone !== 'plain';
    outlined(c, main, x, middle + size * 0.36, winning ? gold(c, middle - 14, middle + 14) : '#ffffff', 5);
    const mainWidth = c.measureText(main).width;
    if (unit) {
      c.font = `bold 20px ${SANS}`;
      outlined(c, unit, x + mainWidth + 10, middle + 11, '#e6dcff', 4);
    }
  }

  comet({ x, y, r, value, text }) {
    const c = this.context;
    const [light, mid] = orbColours(value);
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = mid;
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = light;
    c.stroke();
    if (!text) return;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    const size = fitFont(c, text, r * 2.2, 24);
    outlined(c, text, x, y + size * 0.36, '#ffffff', 5);
  }

  rays(colour) {
    const c = this.context;
    const x = GRID.x + GRID.w / 2;
    const y = GRID.y + GRID.h / 2;
    c.fillStyle = colour;
    for (let i = 0; i < 18; i += 1) {
      const angle = (i * Math.PI) / 9 + 0.09;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(angle) * 330, y + Math.sin(angle) * 330);
      c.lineTo(x + Math.cos(angle + 0.17) * 330, y + Math.sin(angle + 0.17) * 330);
      c.fill();
    }
  }

  // banner: { title, detail, tier, grow }. The ribbon stays inside the grid.
  banner({ title, detail, tier = 0, grow = 1 }) {
    const c = this.context;
    const w = 404;
    const h = detail ? 144 : 96;
    c.save();
    c.translate(GRID.x + GRID.w / 2, GRID.y + GRID.h / 2);
    c.scale(grow, grow);
    const [top, bottom] = BANNERS[tier];
    panel(c, { x: -w / 2, y: -h / 2, w, h }, [top, bottom]);
    for (const side of [1, -1]) c.drawImage(this.art.bolt(), side * (w / 2 - 6) - 38, -h / 2 - 34, 76, 76);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    const titleSize = fitFont(c, title, w - 84, 46, SERIF);
    const titleY = detail ? -h / 2 + 58 : titleSize * 0.35;
    outlined(c, title, 0, titleY, gold(c, titleY - 32, titleY + 2), 8);
    if (detail) {
      const size = fitFont(c, detail, w - 44, 50);
      outlined(c, detail, 0, h / 2 - 24 - (50 - size) * 0.36, '#ffffff', 8);
    }
    c.restore();
  }

  pixels() {
    const data = this.canvas.data?.() ?? this.context.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    return new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
  }
}
