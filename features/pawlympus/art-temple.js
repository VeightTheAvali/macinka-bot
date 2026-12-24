// The still parts of the picture: storm sky, mountains, the wolf temple with its
// marble columns, and the frame around the grid. Drawn once and reused.

export const WIDTH = 580;
export const HEIGHT = 500;
export const CELL_W = 80;
export const CELL_H = 72;
export const GRID = { x: 50, y: 62, w: CELL_W * 6, h: CELL_H * 5 };
export const STATUS = { x: 12, y: 435, w: WIDTH - 24, h: 56 };
export const HEADER = { x: 12, y: 8, w: WIDTH - 24, h: 40 };
export const SERIF = '"Palatino Linotype", Georgia, "Times New Roman", "DejaVu Serif", serif';
const GOLD = ['#fff0a6', '#f3b936', '#9c5a12'];

function gradient(c, x0, y0, x1, y1, ...colours) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  colours.forEach((colour, i) => g.addColorStop(i / (colours.length - 1), colour));
  return g;
}

function line(c, points, stroke, width) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.strokeStyle = stroke;
  c.lineWidth = width;
  c.lineJoin = 'round';
  c.stroke();
}

function fillPoints(c, points, fill) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

function cloud(c, x, y, size, fill) {
  c.fillStyle = fill;
  c.beginPath();
  for (const [dx, dy, r] of [[-1.5, 0.25, 0.5], [-0.8, -0.1, 0.7], [0, -0.35, 0.85], [0.85, -0.05, 0.7], [1.6, 0.25, 0.5]]) {
    c.moveTo(x + dx * size + r * size, y + dy * size);
    c.arc(x + dx * size, y + dy * size, r * size, 0, Math.PI * 2);
  }
  c.fill();
}

function sky(c, free) {
  c.fillStyle = free
    ? gradient(c, 0, 0, 0, HEIGHT, '#2a0d5e', '#7a259f', '#d1508f', '#5b1f6d')
    : gradient(c, 0, 0, 0, HEIGHT, '#0e1240', '#2c2a86', '#6a4bc0', '#2b1c5e');
  c.fillRect(0, 0, WIDTH, HEIGHT);
  c.fillStyle = 'rgba(255,255,255,0.8)';
  for (const [x, y, r] of [[22, 16, 1.4], [64, 34, 1], [118, 12, 1.2], [178, 22, 1], [404, 20, 1], [470, 10, 1.4], [520, 34, 1], [560, 14, 1.3], [12, 90, 1], [570, 104, 1.2]]) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  const cloudColours = free ? ['#4d1a86', '#6b2596', '#8d35a4'] : ['#23246f', '#34328c', '#4a43a8'];
  [[40, 130, 40], [548, 120, 42], [80, 60, 30], [500, 62, 30]].forEach(([x, y, s]) => cloud(c, x, y, s, cloudColours[0]));
  [[10, 200, 34], [574, 214, 38], [200, 44, 24], [380, 46, 26]].forEach(([x, y, s]) => cloud(c, x, y, s, cloudColours[1]));
  if (free) return; // the counter bar covers the corners in free spins
  // Lightning in the open corners beside the roof.
  for (const points of [[[52, -2], [40, 12], [50, 15], [30, 34], [40, 36], [26, 54]], [[40, 12], [22, 20], [14, 32]], [[536, -2], [546, 14], [536, 18], [554, 36], [546, 39], [558, 54]], [[546, 14], [564, 22], [570, 34]]]) {
    line(c, points, 'rgba(130,150,255,0.45)', 6);
    line(c, points, '#f4f2ff', 2);
  }
}

function column(c, x) {
  const width = 26;
  const top = GRID.y + 10;
  const bottom = GRID.y + GRID.h - 6;
  c.fillStyle = '#150b30';
  c.fillRect(x - 3, top - 12, width + 6, bottom - top + 26);
  c.fillStyle = gradient(c, x, 0, x + width, 0, '#8f88bd', '#ffffff', '#d8d6f0', '#7d74ae');
  c.fillRect(x, top, width, bottom - top);
  c.fillStyle = 'rgba(80,66,140,0.45)';
  for (const dx of [5, 11, 17, 22]) c.fillRect(x + dx, top + 8, 1.8, bottom - top - 16);
  for (const [y, h, grow] of [[top - 14, 9, 7], [top - 5, 8, 3], [bottom - 3, 8, 3], [bottom + 5, 10, 7]]) {
    c.beginPath();
    c.roundRect(x - grow, y, width + grow * 2, h, 3);
    c.lineWidth = 3;
    c.strokeStyle = '#150b30';
    c.stroke();
    c.fillStyle = h > 8 ? gradient(c, 0, y, 0, y + h, ...GOLD) : gradient(c, 0, y, 0, y + h, '#ffffff', '#a9a3d2');
    c.fill();
  }
}

function reels(c, free) {
  const { x, y, w, h } = GRID;
  c.beginPath();
  c.roundRect(x - 8, y - 8, w + 16, h + 16, 12);
  c.fillStyle = '#150b30';
  c.fill();
  c.beginPath();
  c.roundRect(x - 6, y - 6, w + 12, h + 12, 10);
  c.fillStyle = gradient(c, x, y, x + w, y + h, '#fff0a6', '#e9a92c', '#9c5a12', '#f3b936', '#fff0a6', '#9c5a12');
  c.fill();
  c.fillStyle = '#5a2f0a';
  c.fillRect(x - 2, y - 2, w + 4, h + 4);
  // Flat colours here on purpose: symbols slide over this area, and plain
  // shapes keep the GIF small and free of banding.
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  const tones = free ? ['#3a1259', '#451868', '#521f76', '#2c0d47'] : ['#1a1750', '#211d60', '#2a2572', '#141040'];
  c.fillStyle = tones[0];
  c.fillRect(x, y, w, h);
  c.fillStyle = tones[1];
  c.fillRect(x, y + 120, w, h);
  cloud(c, x + 90, y + 130, 62, tones[1]);
  cloud(c, x + 380, y + 120, 70, tones[1]);
  fillPoints(c, [[x, y + 330], [x + 80, y + 240], [x + 130, y + 285], [x + 240, y + 165], [x + 330, y + 270], [x + 390, y + 225], [x + w, y + 325], [x + w, y + h], [x, y + h]], tones[2]);
  // A far away temple on the highest peak.
  c.fillStyle = tones[2];
  fillPoints(c, [[x + 196, y + 134], [x + 240, y + 112], [x + 284, y + 134]], tones[2]);
  for (let i = 0; i < 5; i += 1) c.fillRect(x + 202 + i * 17, y + 137, 8, 36);
  c.fillRect(x + 196, y + 170, 88, 12);
  fillPoints(c, [[x, y + 345], [x + 150, y + 305], [x + 290, y + 340], [x + 400, y + 300], [x + w, y + 345], [x + w, y + h], [x, y + h]], tones[3]);
  c.fillStyle = 'rgba(8,4,30,0.5)';
  for (let i = 1; i < 6; i += 1) c.fillRect(x + i * CELL_W - 1, y, 2, h);
  c.restore();
}

export function panel(c, { x, y, w, h }, fill = ['#2b1b63', '#160c3a']) {
  c.beginPath();
  c.roundRect(x - 2, y - 2, w + 4, h + 4, 14);
  c.fillStyle = '#150b30';
  c.fill();
  c.beginPath();
  c.roundRect(x, y, w, h, 12);
  c.fillStyle = gradient(c, x, y, x + w, y + h, '#fff0a6', '#e9a92c', '#9c5a12', '#f3b936');
  c.fill();
  c.beginPath();
  c.roundRect(x + 3.5, y + 3.5, w - 7, h - 7, 9);
  c.fillStyle = gradient(c, 0, y, 0, y + h, ...fill);
  c.fill();
}

function pediment(c) {
  const roof = [[24, 50], [290, 1], [556, 50]];
  fillPoints(c, [[16, 56], [290, -4], [564, 56]], '#150b30');
  fillPoints(c, roof, gradient(c, 0, 4, 0, 50, '#ffffff', '#cfcbea', '#a29bcd'));
  line(c, [[24, 50], [290, 2], [556, 50]], '#150b30', 9);
  line(c, [[24, 50], [290, 2], [556, 50]], gradient(c, 24, 0, 556, 0, '#c07a1c', '#fff0a6', '#e9a92c', '#fff0a6', '#c07a1c'), 5.5);
  c.font = `bold 27px ${SERIF}`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.lineJoin = 'round';
  c.lineWidth = 6;
  c.strokeStyle = '#231152';
  const title = 'PAWLYMPUS';
  const width = Math.min(230, c.measureText(title).width);
  c.strokeText(title, 290, 45, 230);
  c.fillStyle = gradient(c, 0, 22, 0, 46, '#fff6c8', '#ffd04a', '#e08a1a');
  c.fillText(title, 290, 45, 230);
  for (const side of [1, -1]) {
    const x = 290 + side * (width / 2 + 26);
    c.fillStyle = '#5b3fa8';
    c.beginPath();
    c.ellipse(x, 42, 5.5, 4.5, 0, 0, Math.PI * 2);
    c.fill();
    for (const [dx, dy] of [[-6.4, -4.5], [-2.4, -8], [2.4, -8], [6.4, -4.5]]) {
      c.beginPath();
      c.arc(x + dx, 42 + dy, 2.1, 0, Math.PI * 2);
      c.fill();
    }
  }
}

export function paintTemple(createCanvas, scale, free) {
  const image = createCanvas(WIDTH * scale, HEIGHT * scale);
  const c = image.getContext('2d');
  c.scale(scale, scale);
  sky(c, free);
  column(c, 8);
  column(c, WIDTH - 34);
  reels(c, free);
  if (!free) pediment(c);
  return image;
}

