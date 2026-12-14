// Draws the welcome picture with @napi-rs/canvas. Returns null when the package
// isn't installed, so the bot can fall back to a plain embed.
const WIDTH = 1000;
const HEIGHT = 360;
const AVATAR = 220;
const FONT = '"Segoe UI", Arial, "Helvetica Neue", "DejaVu Sans", sans-serif';

let canvasModule;
async function loadCanvas() {
  if (canvasModule === undefined) {
    canvasModule = await import('@napi-rs/canvas').catch(error => {
      console.error('Welcome cards need @napi-rs/canvas (run npm install):', error.message);
      return null;
    });
  }
  return canvasModule;
}

function fitText(context, text, maxWidth, size, weight = 'bold') {
  let fontSize = size;
  do {
    context.font = `${weight} ${fontSize}px ${FONT}`;
    if (context.measureText(text).width <= maxWidth) break;
    fontSize -= 2;
  } while (fontSize > 40);
  let shown = text;
  while (context.measureText(shown).width > maxWidth && shown.length > 1) shown = shown.slice(0, -1);
  return shown === text ? text : `${shown.slice(0, -1)}…`;
}

async function fetchImage(canvas, url) {
  if (!url) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await canvas.loadImage(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error('Welcome card could not load the avatar:', error.message);
    return null;
  }
}

export async function renderWelcomeCard({ name, avatarUrl, memberNumber, serverName }) {
  const canvas = await loadCanvas();
  if (!canvas) return null;
  const image = canvas.createCanvas(WIDTH, HEIGHT);
  const context = image.getContext('2d');

  const background = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
  background.addColorStop(0, '#23272f');
  background.addColorStop(0.55, '#3b2f63');
  background.addColorStop(1, '#5865f2');
  context.fillStyle = background;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  // Soft circles for depth.
  context.fillStyle = 'rgba(255, 255, 255, 0.06)';
  for (const [x, y, r] of [[880, 40, 160], [960, 330, 110], [80, 340, 90]]) {
    context.beginPath();
    context.arc(x, y, r, 0, Math.PI * 2);
    context.fill();
  }

  const avatarX = 70;
  const avatarY = (HEIGHT - AVATAR) / 2;
  const centerX = avatarX + AVATAR / 2;
  const centerY = avatarY + AVATAR / 2;
  context.beginPath();
  context.arc(centerX, centerY, AVATAR / 2 + 8, 0, Math.PI * 2);
  context.fillStyle = '#ffffff';
  context.fill();

  const avatar = await fetchImage(canvas, avatarUrl);
  context.save();
  context.beginPath();
  context.arc(centerX, centerY, AVATAR / 2, 0, Math.PI * 2);
  context.clip();
  if (avatar) {
    context.drawImage(avatar, avatarX, avatarY, AVATAR, AVATAR);
  } else {
    context.fillStyle = '#5865f2';
    context.fillRect(avatarX, avatarY, AVATAR, AVATAR);
  }
  context.restore();

  const textX = avatarX + AVATAR + 50;
  const textWidth = WIDTH - textX - 50;
  context.fillStyle = 'rgba(255, 255, 255, 0.75)';
  context.font = `bold 34px ${FONT}`;
  context.fillText('VÍTEJ / WELCOME', textX, 120);

  context.fillStyle = '#ffffff';
  const shownName = fitText(context, name, textWidth, 72);
  context.fillText(shownName, textX, 205);

  context.fillStyle = 'rgba(255, 255, 255, 0.85)';
  const subtitle = fitText(context, `Member #${memberNumber}${serverName ? ` of ${serverName}` : ''}`, textWidth, 32, 'normal');
  context.fillText(subtitle, textX, 262);

  return image.toBuffer('image/png');
}
