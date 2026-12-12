// Which file types can be converted to what, and the ffmpeg arguments for each.

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff', 'ico', 'avif'];
const VIDEO_EXTS = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'flv', 'wmv', 'mpeg', 'mpg', '3gp', 'ts'];
const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'opus', 'aac', 'wma', 'aiff', 'aif'];

// Maximum length of video turned into a GIF, in seconds.
export const GIF_MAX_SECONDS = 15;

const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
  '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2'];
const GIF_PALETTE = 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5';
// JPG has no transparency, so transparent pixels become white instead of black.
const WHITE_BACKGROUND = 'split[a][b];[a]drawbox=c=white:t=fill[bg];[bg][b]overlay=format=auto';

export const TARGETS = {
  // Video
  mp4: { label: 'MP4 video', from: ['video', 'animated'], args: () => [...H264, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'] },
  webm: { label: 'WebM video', from: ['video', 'animated'], args: () => ['-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-auto-alt-ref', '0', '-b:v', '0', '-crf', '10', '-qmin', '0', '-qmax', '50', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '128k'] },
  mov: { label: 'MOV video', from: ['video', 'animated'], args: () => [...H264, '-c:a', 'aac', '-b:a', '160k'] },
  mkv: { label: 'MKV video', from: ['video', 'animated'], args: () => [...H264, '-c:a', 'aac', '-b:a', '160k'] },
  avi: { label: 'AVI video', from: ['video', 'animated'], args: () => ['-c:v', 'mpeg4', '-q:v', '4', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:a', 'libmp3lame', '-q:a', '3'] },
  gif: {
    label: 'GIF (animated from video)',
    from: ['video', 'animated', 'image'],
    args: kind => (kind === 'image'
      ? ['-frames:v', '1', '-filter_complex', GIF_PALETTE]
      : ['-t', String(GIF_MAX_SECONDS), '-filter_complex', `fps=12,scale='min(480,iw)':-2:flags=lanczos,${GIF_PALETTE}`, '-loop', '0']),
  },
  // Audio (also pulls the sound out of a video)
  mp3: { label: 'MP3 audio', from: ['video', 'audio'], args: () => ['-vn', '-c:a', 'libmp3lame', '-q:a', '2'] },
  wav: { label: 'WAV audio', from: ['video', 'audio'], args: () => ['-vn', '-c:a', 'pcm_s16le'] },
  ogg: { label: 'OGG audio', from: ['video', 'audio'], args: () => ['-vn', '-c:a', 'libvorbis', '-q:a', '5'] },
  flac: { label: 'FLAC audio', from: ['video', 'audio'], args: () => ['-vn', '-c:a', 'flac'] },
  m4a: { label: 'M4A audio', from: ['video', 'audio'], args: () => ['-vn', '-c:a', 'aac', '-b:a', '192k'] },
  opus: { label: 'Opus audio', from: ['video', 'audio'], args: () => ['-vn', '-c:a', 'libopus', '-b:a', '128k'] },
  // Images (from a video or animated GIF, the first frame is used)
  png: { label: 'PNG image', from: ['image', 'animated', 'video'], args: () => ['-frames:v', '1'] },
  jpg: { label: 'JPG image', from: ['image', 'animated', 'video'], args: () => ['-frames:v', '1', '-filter_complex', `${WHITE_BACKGROUND},format=yuvj444p`, '-q:v', '2'] },
  webp: {
    label: 'WebP image',
    from: ['image', 'animated', 'video'],
    args: kind => (kind === 'animated'
      ? ['-c:v', 'libwebp_anim', '-quality', '85', '-loop', '0']
      : ['-frames:v', '1', '-c:v', 'libwebp', '-quality', '90']),
  },
  bmp: { label: 'BMP image', from: ['image', 'animated', 'video'], args: () => ['-frames:v', '1'] },
  tiff: { label: 'TIFF image', from: ['image', 'animated', 'video'], args: () => ['-frames:v', '1'] },
  ico: { label: 'ICO icon (max 256px)', from: ['image', 'animated', 'video'], args: () => ['-frames:v', '1', '-vf', "scale='min(256,iw)':'min(256,ih)':force_original_aspect_ratio=decrease"] },
};

export function extensionOf(fileName) {
  const match = /\.([a-z0-9]+)$/i.exec(fileName || '');
  return match ? match[1].toLowerCase() : '';
}

// 'image', 'animated' (GIF/animated input that can become video), 'video' or 'audio'; null if unsupported.
export function detectKind(fileName, contentType = '') {
  const ext = extensionOf(fileName);
  const type = (contentType || '').toLowerCase();
  if (ext === 'gif' || type === 'image/gif') return 'animated';
  if (IMAGE_EXTS.includes(ext) || type.startsWith('image/')) return 'image';
  if (VIDEO_EXTS.includes(ext) || type.startsWith('video/')) return 'video';
  if (AUDIO_EXTS.includes(ext) || type.startsWith('audio/')) return 'audio';
  return null;
}

const KIND_NAMES = { image: 'an image', animated: 'a GIF', video: 'a video', audio: 'an audio file' };

// Returns an error message, or null when the conversion is supported.
export function checkConversion(kind, target) {
  const info = TARGETS[target];
  if (!info) return `Unknown format: ${target}.`;
  if (!kind) return "I don't recognise that file type. Send an image, video or audio file.";
  if (!info.from.includes(kind)) {
    const options = Object.keys(TARGETS).filter(name => TARGETS[name].from.includes(kind));
    return `Can't convert ${KIND_NAMES[kind]} to ${target.toUpperCase()}. Try: ${options.join(', ')}.`;
  }
  return null;
}

export function buildConvertArgs(inputPath, outputPath, kind, target) {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath, ...TARGETS[target].args(kind), outputPath];
}

// Fits width x height inside a square of maxSide, keeping even numbers for the encoders.
export function fitSize(width, height, maxSide) {
  const w = Number(width) > 0 ? Number(width) : maxSide;
  const h = Number(height) > 0 ? Number(height) : maxSide;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const even = value => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(w), height: even(h) };
}

export const SLIDESHOW_FPS = 20;

// Several images -> one animated GIF. Every frame is fitted into the first image's size.
// Everything runs on a steady 20 fps timeline so each slide lasts exactly `delay` seconds;
// GIF inputs keep playing (looped) for their slide instead of freezing on the first frame.
export function buildSlideshowArgs(inputs, outputPath, { delay, width, height }) {
  const seconds = String(delay);
  const inputArgs = inputs.flatMap(({ path, animated }) => (animated
    ? ['-ignore_loop', '0', '-t', seconds, '-i', path]
    : ['-loop', '1', '-framerate', String(SLIDESHOW_FPS), '-t', seconds, '-i', path]));
  const frames = inputs.map((_, i) => (
    `[${i}:v]fps=${SLIDESHOW_FPS},scale=${width}:${height}:force_original_aspect_ratio=decrease,`
    + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=rgb24[f${i}]`
  ));
  const concat = `${inputs.map((_, i) => `[f${i}]`).join('')}concat=n=${inputs.length}:v=1:a=0,${GIF_PALETTE}`;
  return ['-hide_banner', '-loglevel', 'error', '-y', ...inputArgs, '-filter_complex', `${frames.join(';')};${concat}`, '-loop', '0', outputPath];
}

// Slide length in seconds, rounded to the 0.05 s steps a 20 fps GIF can show.
export function normalizeDelay(seconds) {
  const value = Number.isFinite(seconds) ? seconds : 0.5;
  return Math.min(10, Math.max(0.05, Math.round(value * SLIDESHOW_FPS) / SLIDESHOW_FPS));
}

export function outputName(fileName, target) {
  const base = (fileName || 'file').replace(/\.[^.]*$/, '').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'file';
  return `${base}.${target}`;
}
