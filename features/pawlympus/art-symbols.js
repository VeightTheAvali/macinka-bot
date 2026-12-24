// Every symbol is drawn with paths in a 100 x 100 box around (0, 0), so nothing
// depends on emoji fonts and the same art works for the GIF and the sharp PNG.
export const SANS = '"Segoe UI", Arial, "Helvetica Neue", "DejaVu Sans", sans-serif';
const INK = '#120a26';

function trace(c, points) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

function shape(c, points, fill, stroke, width) {
  trace(c, points);
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.lineJoin = 'round';
    c.stroke();
  }
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
}

function gradient(c, x0, y0, x1, y1, ...colours) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  colours.forEach((colour, i) => g.addColorStop(i / (colours.length - 1), colour));
  return g;
}

function glow(c, x0, y0, radius, ...colours) {
  const g = c.createRadialGradient(x0, y0, 0, x0, y0, radius);
  colours.forEach((colour, i) => g.addColorStop(i / (colours.length - 1), colour));
  return g;
}

function mix(a, b, t) {
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map(i => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t)).join(',')})`;
}

const mirror = points => points.map(([x, y]) => [-x, y]);

function disc(c, x, y, r, fill) {
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fillStyle = fill;
  c.fill();
}

function paw(c, x, y, size, fill) {
  c.fillStyle = fill;
  c.beginPath();
  c.ellipse(x, y + size * 0.28, size * 0.5, size * 0.4, 0, 0, Math.PI * 2);
  c.fill();
  for (const [dx, dy, tilt] of [[-0.62, -0.12, -0.4], [-0.24, -0.48, -0.1], [0.24, -0.48, 0.1], [0.62, -0.12, 0.4]]) {
    c.beginPath();
    c.ellipse(x + dx * size, y + dy * size, size * 0.18, size * 0.26, tilt, 0, Math.PI * 2);
    c.fill();
  }
}

export function sparkle(c, x, y, r, fill = '#ffffff') {
  c.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const reach = i % 2 ? r * 0.24 : r;
    c.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
  }
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

// A cut stone: each side is lit by the way it faces, light from the upper left.
function stone(c, outline, { dark, mid, light }, table = 0.56, centerY = 0) {
  shape(c, outline, INK, INK, 9);
  const inner = outline.map(([x, y]) => [x * table, centerY + (y - centerY) * table]);
  const count = outline.length;
  for (let i = 0; i < count; i += 1) {
    const a = outline[i];
    const b = outline[(i + 1) % count];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lit = ((b[1] - a[1]) * -0.5 + (a[0] - b[0]) * -0.86) / length;
    const fill = lit > 0 ? mix(mid, light, Math.min(1, lit * 0.95)) : mix(mid, dark, Math.min(1, -lit));
    shape(c, [a, b, inner[(i + 1) % count], inner[i]], fill, fill, 0.8);
  }
  shape(c, inner, gradient(c, -22, -26, 22, 28, light, mid, mid), 'rgba(255,255,255,0.55)', 1.6);
  c.save();
  trace(c, inner);
  c.clip();
  shape(c, [[-60, 8], [18, -60], [34, -60], [-60, 26]], 'rgba(255,255,255,0.42)');
  c.restore();
  c.save();
  trace(c, outline);
  c.clip();
  shape(c, outline, null, 'rgba(255,255,255,0.28)', 3);
  c.restore();
}

function ring(count, radius, turn = 0) {
  return Array.from({ length: count }, (_, i) => {
    const angle = turn + (i * Math.PI * 2) / count;
    const r = Array.isArray(radius) ? radius[i % radius.length] : radius;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  });
}

function red(c) {
  const half = [[13, -33], [30, -36], [43, -22], [41, -2], [22, 22]];
  stone(c, [[0, -20], ...half, [0, 42], ...mirror(half).reverse()], { dark: '#7d0a25', mid: '#e3223f', light: '#ff9a96' }, 0.55, -2);
}

function purple(c) {
  const outline = ring(6, 43, -Math.PI / 2).map(([x, y]) => [x * 0.98, y]);
  stone(c, outline, { dark: '#451089', mid: '#9a3cf0', light: '#e3b3ff' });
}

function yellow(c) {
  const outline = ring(10, [47, 25], -Math.PI / 2).map(([x, y]) => [x, y + 3]);
  stone(c, outline, { dark: '#b05a00', mid: '#ffb80d', light: '#fff2a0' }, 0.5, 3);
}

function green(c) {
  const outline = [[-19, -42], [19, -42], [33, -28], [33, 28], [19, 42], [-19, 42], [-33, 28], [-33, -28]];
  stone(c, outline, { dark: '#045537', mid: '#12b765', light: '#9df7bd' }, 0.58);
}

function blue(c) {
  const outline = [[-25, -34], [25, -34], [45, -10], [0, 42], [-45, -10]];
  stone(c, outline, { dark: '#0c3aa6', mid: '#1f8df2', light: '#aee6ff' }, 0.52, -8);
}

const GOLD = ['#fff3b0', '#ffc933', '#b8690b'];

// The outer peaks of the crown are wolf ears.
function crown(c) {
  const outline = [[-38, 26], [-46, -34], [-22, -8], [0, -42], [22, -8], [46, -34], [38, 26]];
  shape(c, outline, INK, INK, 9);
  shape(c, outline, gradient(c, -20, -40, 14, 30, ...GOLD));
  for (const side of [1, -1]) {
    shape(c, [[41, -20], [35, 12], [24, 0]].map(([x, y]) => [x * side, y]), '#8d2450');
    shape(c, [[0, -36], [side * 14, -4], [0, 14]], side > 0 ? 'rgba(160,80,0,0.4)' : 'rgba(255,255,255,0.45)');
  }
  c.beginPath();
  c.roundRect(-42, 17, 84, 19, 6);
  c.strokeStyle = INK;
  c.lineWidth = 7;
  c.stroke();
  c.fillStyle = gradient(c, 0, 17, 0, 36, ...GOLD);
  c.fill();
  for (const [x, colour] of [[-28, '#2fb4ff'], [0, '#ff3558'], [28, '#2fb4ff']]) {
    disc(c, x, 26.5, 6, '#6a2f00');
    disc(c, x, 26.5, 4.6, colour);
    disc(c, x - 1.4, 25, 1.6, '#ffffff');
  }
  disc(c, 0, -42, 6.5, INK);
  disc(c, 0, -42, 4.6, '#ff6f86');
  paw(c, 0, 3, 11, '#7a3b00');
}

function hourglass(c) {
  const glass = () => {
    c.beginPath();
    c.moveTo(-23, -30);
    c.bezierCurveTo(-24, -10, -5, -6, -4, 0);
    c.bezierCurveTo(-5, 6, -24, 10, -23, 30);
    c.lineTo(23, 30);
    c.bezierCurveTo(24, 10, 5, 6, 4, 0);
    c.bezierCurveTo(5, -6, 24, -10, 23, -30);
    c.closePath();
  };
  c.lineJoin = 'round';
  for (const side of [1, -1]) {
    c.fillStyle = INK;
    c.fillRect(side * 30 - 6.5, -34, 13, 68);
  }
  glass();
  c.strokeStyle = INK;
  c.lineWidth = 9;
  c.stroke();
  c.fillStyle = '#29507f';
  c.fill();
  c.save();
  c.clip();
  c.fillStyle = gradient(c, 0, -16, 0, 34, '#eaffff', '#35e0ff', '#0a8fd6');
  shape(c, [[-24, -15], [24, -15], [3, 2], [-3, 2]], c.fillStyle);
  shape(c, [[0, 7], [26, 31], [-26, 31]], c.fillStyle);
  c.fillRect(-1.6, -2, 3.2, 20);
  shape(c, [[-20, -30], [-11, -30], [-9, -16], [-15, -14]], 'rgba(255,255,255,0.45)');
  c.restore();
  for (const side of [1, -1]) {
    c.fillStyle = gradient(c, side * 30 - 4, 0, side * 30 + 4, 0, '#ffcf8a', '#c26a2c', '#7a3415');
    c.fillRect(side * 30 - 3.5, -32, 7, 64);
  }
  for (const y of [-43, 30]) {
    c.beginPath();
    c.roundRect(-39, y, 78, 13, 5);
    c.strokeStyle = INK;
    c.lineWidth = 7;
    c.stroke();
    c.fillStyle = gradient(c, 0, y, 0, y + 13, '#ffdca0', '#d97b34', '#8a3c17');
    c.fill();
  }
}

function ringSymbol(c) {
  c.lineWidth = 19;
  c.strokeStyle = INK;
  c.beginPath();
  c.arc(0, 16, 25, 0, Math.PI * 2);
  c.stroke();
  c.lineWidth = 11.5;
  c.strokeStyle = gradient(c, -22, -6, 22, 42, '#ffe1d2', '#ff9d7e', '#a83c48', '#ffb79c');
  c.stroke();
  c.lineWidth = 2.5;
  c.strokeStyle = 'rgba(255,255,255,0.7)';
  c.beginPath();
  c.arc(0, 16, 27, Math.PI * 0.75, Math.PI * 1.15);
  c.stroke();
  const gem = [[-15, -44], [15, -44], [28, -29], [0, 1], [-28, -29]];
  shape(c, gem, INK, INK, 8);
  shape(c, [[-28, -29], [-12, -29], [0, 1]], '#7fd8ff');
  shape(c, [[-12, -29], [12, -29], [0, 1]], '#dff9ff');
  shape(c, [[12, -29], [28, -29], [0, 1]], '#4aa6e8');
  shape(c, [[-15, -44], [-28, -29], [-12, -29]], '#ffffff');
  shape(c, [[-15, -44], [15, -44], [12, -29], [-12, -29]], '#b9efff');
  shape(c, [[15, -44], [28, -29], [12, -29]], '#79c6f5');
  sparkle(c, -20, -36, 11);
}

function goblet(c) {
  const silver = ['#8b94bd', '#ffffff', '#aab3d8', '#59628f'];
  const cup = () => {
    c.beginPath();
    c.moveTo(-31, -34);
    c.bezierCurveTo(-31, 0, -18, 12, -6, 15);
    c.lineTo(-5, 28);
    c.lineTo(-22, 36);
    c.lineTo(-22, 42);
    c.lineTo(22, 42);
    c.lineTo(22, 36);
    c.lineTo(5, 28);
    c.lineTo(6, 15);
    c.bezierCurveTo(18, 12, 31, 0, 31, -34);
    c.closePath();
  };
  c.lineJoin = 'round';
  for (const pass of [[15, INK], [6.5, '#aab3d8']]) {
    [c.lineWidth, c.strokeStyle] = pass;
    for (const side of [1, -1]) {
      c.beginPath();
      c.arc(side * 30, -15, 11.5, side > 0 ? -Math.PI / 2 : Math.PI / 2, side > 0 ? Math.PI / 2 : Math.PI * 1.5);
      c.stroke();
    }
  }
  cup();
  c.strokeStyle = INK;
  c.lineWidth = 9;
  c.stroke();
  c.fillStyle = gradient(c, -31, 0, 31, 0, ...silver);
  c.fill();
  c.beginPath();
  c.ellipse(0, -34, 31, 8.5, 0, 0, Math.PI * 2);
  c.fillStyle = '#f4f6ff';
  c.fill();
  c.lineWidth = 3;
  c.strokeStyle = INK;
  c.stroke();
  c.beginPath();
  c.ellipse(0, -33, 25, 5.4, 0, 0, Math.PI * 2);
  c.fillStyle = '#d11f7c';
  c.fill();
  c.fillStyle = '#59628f';
  c.fillRect(-7, 18, 14, 4);
  paw(c, 0, -10, 15, '#6b2aa8');
}

// Thunder wolf, seen from the front, built from flat facets.
function scatter(c) {
  disc(c, 0, 1, 48.5, INK);
  disc(c, 0, 1, 45.5, gradient(c, -30, -36, 30, 44, ...GOLD));
  disc(c, 0, 1, 39, glow(c, 0, -4, 42, '#d08bff', '#7426d8', '#2b0c68'));
  const bolt = [[34, -47], [51, -47], [44, -24], [52, -24], [31, 18], [36, -11], [27, -11]];
  for (const points of [bolt, mirror(bolt)]) shape(c, points, gradient(c, 0, -47, 0, 18, '#fffbd0', '#ffe838', '#ffb300'), INK, 5);
  c.save();
  c.translate(0, 1);
  c.scale(0.86, 0.86);

  const head = [[0, -19], [10, -24], [25, -47], [33, -16], [35, 0], [44, 12], [34, 15], [36, 26], [24, 27], [15, 42], [0, 47]];
  const all = [...head, ...mirror(head).reverse()];
  shape(c, all, INK, INK, 7);
  shape(c, all, '#4d5d95');
  for (const side of [1, -1]) {
    const facet = (points, fill) => shape(c, points.map(([x, y]) => [x * side, y]), fill, fill, 0.5);
    const lit = side < 0;
    facet([[10, -24], [25, -47], [33, -16], [20, -13]], lit ? '#6f82bf' : '#46568d');
    facet([[16, -22], [24, -38], [28, -17], [21, -14]], '#e07fc0');
    facet([[0, -19], [10, -24], [20, -13], [8, -3], [0, 4]], lit ? '#8fa3dc' : '#6d80bb');
    facet([[20, -13], [33, -16], [35, 0], [27, 3]], lit ? '#5f71ad' : '#3c4a7e');
    facet([[8, -3], [20, -13], [27, 3], [18, 12], [7, 9]], lit ? '#c9d6fb' : '#a9b8e8');
    facet([[27, 3], [35, 0], [44, 12], [34, 15], [36, 26], [24, 27], [18, 12]], lit ? '#e9efff' : '#bcc8ef');
    facet([[18, 12], [24, 27], [15, 42], [9, 28], [7, 9]], lit ? '#ffffff' : '#d3dcfa');
    facet([[0, 2], [7, 9], [9, 28], [0, 30]], lit ? '#f7f9ff' : '#dfe6ff');
    facet([[0, 28], [9, 28], [15, 42], [0, 47]], lit ? '#dbe3fb' : '#b4c1ea');
    facet([[8, 5], [25, -5], [23, 5], [13, 9]], INK);
    facet([[11, 4.5], [23, -2.5], [21.5, 4], [14, 7]], '#4df3ff');
    facet([[16, 1.5], [18.5, 0.5], [18, 5], [16, 5.5]], '#ffffff');
  }
  shape(c, [[-8, 24], [8, 24], [5, 31], [0, 34], [-5, 31]], INK);
  shape(c, [[-5, 25.5], [1, 25.5], [-1, 28]], '#7d8cc0');
  c.strokeStyle = INK;
  c.lineWidth = 2.4;
  c.beginPath();
  c.moveTo(-10, 38);
  c.lineTo(0, 35);
  c.lineTo(10, 38);
  c.moveTo(0, 33);
  c.lineTo(0, 36);
  c.stroke();
  shape(c, [[0, -13], [5, -7], [1.5, -6], [4, 1], [-4, -7], [-1, -8]], '#fff27a');
  c.restore();
}

const ORB_TIERS = [
  [4, ['#d9ffe9', '#1fcf8a', '#05614c']],
  [8, ['#d6f4ff', '#2a9dff', '#0c3591']],
  [20, ['#f3dcff', '#a94bff', '#48109a']],
  [50, ['#ffe0ee', '#ff3d8b', '#8c0a4e']],
  [Infinity, ['#fffbe0', '#ff9d14', '#a92c00']],
];
export const orbColours = value => ORB_TIERS.find(([limit]) => value <= limit)[1];

function orb(c, value) {
  const [light, mid, dark] = orbColours(value);
  const wing = [[10, 12], [22, -20], [49, -40], [47, -27], [50, -21], [45, -10], [47, -3], [40, 5], [40, 12], [28, 20]];
  for (const points of [wing, mirror(wing)]) {
    shape(c, points, gradient(c, 0, -40, 0, 20, '#ffffff', '#ffeeb5', '#e2a02c'), INK, 7);
  }
  c.lineWidth = 2;
  c.strokeStyle = '#b9771c';
  for (const side of [1, -1]) {
    for (const [x0, y0, x1, y1] of [[26, -8, 45, -25], [28, 2, 44, -8], [28, 11, 40, 7]]) {
      c.beginPath();
      c.moveTo(side * x0, y0);
      c.lineTo(side * x1, y1);
      c.stroke();
    }
  }
  disc(c, 0, 4, 36, INK);
  disc(c, 0, 4, 32.5, gradient(c, -20, -24, 20, 34, ...GOLD));
  disc(c, 0, 4, 28.5, glow(c, -8, -8, 44, light, mid, dark));
  c.beginPath();
  c.ellipse(-6, -13, 14, 6, -0.35, 0, Math.PI * 2);
  c.fillStyle = 'rgba(255,255,255,0.6)';
  c.fill();
  const text = `×${value}`;
  let size = 40;
  do {
    size -= 1;
    c.font = `bold ${size}px ${SANS}`;
  } while (c.measureText(text).width > 76);
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.lineJoin = 'round';
  c.lineWidth = 9;
  c.strokeStyle = INK;
  c.strokeText(text, 0, 8 + size * 0.34);
  c.fillStyle = '#ffffff';
  c.fillText(text, 0, 8 + size * 0.34);
}

const DRAW = { crown, hourglass, ring: ringSymbol, goblet, red, purple, yellow, green, blue, scatter };

// The plate behind a winning symbol.
function plate(c) {
  c.beginPath();
  c.roundRect(-49, -49, 98, 98, 12);
  c.save();
  c.clip();
  c.fillStyle = glow(c, 0, 0, 66, '#ffffff', '#ffe29a', '#d98a22');
  c.fillRect(-50, -50, 100, 100);
  c.fillStyle = 'rgba(255,240,170,0.45)';
  for (let i = 0; i < 12; i += 1) {
    const angle = (i * Math.PI) / 6;
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(Math.cos(angle) * 90, Math.sin(angle) * 90);
    c.lineTo(Math.cos(angle + 0.24) * 90, Math.sin(angle + 0.24) * 90);
    c.fill();
  }
  c.restore();
  c.beginPath();
  c.roundRect(-46.5, -46.5, 93, 93, 10);
  c.lineWidth = 5;
  c.strokeStyle = '#fff1a8';
  c.stroke();
}

function bolt(c) {
  shape(c, [[4, -48], [30, -48], [12, -10], [28, -10], [-16, 48], [-4, 4], [-22, 4]], gradient(c, 0, -48, 0, 48, '#ffffff', '#fff27a', '#ffa800'), INK, 7);
}

// Sprites are drawn once per scale and reused in every spin.
export class SymbolArt {
  constructor(createCanvas, size) {
    this.createCanvas = createCanvas;
    this.size = size;
    this.cache = new Map();
  }

  sprite(name, draw) {
    let image = this.cache.get(name);
    if (!image) {
      image = this.createCanvas(this.size, this.size);
      const c = image.getContext('2d');
      c.translate(this.size / 2, this.size / 2);
      c.scale(this.size / 108, this.size / 108);
      draw(c);
      this.cache.set(name, image);
    }
    return image;
  }

  cell(cell) {
    if (cell.id === 'orb') return this.sprite(`orb${cell.value}`, c => orb(c, cell.value));
    return this.sprite(cell.id, DRAW[cell.id]);
  }

  plate() {
    return this.sprite('plate', plate);
  }

  bolt() {
    return this.sprite('bolt', bolt);
  }
}
