import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { resolveFfmpegPath, runFfmpeg } from './ffmpeg.js';
import {
  TARGETS, buildConvertArgs, buildSlideshowArgs, checkConversion, detectKind, fitSize, normalizeDelay, outputName,
} from './formats.js';

test('detects file kinds by extension or content type', () => {
  assert.equal(detectKind('clip.MP4'), 'video');
  assert.equal(detectKind('song.mp3'), 'audio');
  assert.equal(detectKind('pic.jpeg'), 'image');
  assert.equal(detectKind('funny.gif'), 'animated');
  assert.equal(detectKind('noext', 'audio/ogg'), 'audio');
  assert.equal(detectKind('notes.txt', 'text/plain'), null);
});

test('only allows sensible conversions', () => {
  assert.equal(checkConversion('video', 'mp3'), null);
  assert.equal(checkConversion('image', 'gif'), null);
  assert.equal(checkConversion('animated', 'mp4'), null);
  assert.match(checkConversion('audio', 'png'), /Can't convert an audio file to PNG. Try: mp3/);
  assert.match(checkConversion('image', 'mp4'), /Can't convert an image/);
  assert.match(checkConversion(null, 'mp3'), /don't recognise/);
});

test('fits sizes, delays and names', () => {
  assert.deepEqual(fitSize(1920, 1080, 480), { width: 480, height: 270 });
  assert.deepEqual(fitSize(101, 75, 480), { width: 102, height: 76 });
  assert.deepEqual(fitSize(undefined, undefined, 480), { width: 480, height: 480 });
  assert.equal(normalizeDelay(0.33), 0.35);
  assert.equal(normalizeDelay(99), 10);
  assert.equal(outputName('my video (1).MOV', 'mp4'), 'my_video_1_.mp4');
  assert.ok(Object.keys(TARGETS).length <= 25, 'Discord allows at most 25 choices');
});

// Real conversions, only when ffmpeg is available on this machine.
const ffmpegPath = await resolveFfmpegPath();
const hasFfmpeg = spawnSync(ffmpegPath, ['-version']).status === 0;

test('converts real files with ffmpeg', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'convert-test-'));
  const video = join(dir, 'in.mp4');
  const image = join(dir, 'in.png');
  await runFfmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1',
    '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);
  await runFfmpeg(['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=50x40', '-frames:v', '1', image]);

  for (const [input, kind, target] of [[video, 'video', 'mp3'], [video, 'video', 'gif'], [image, 'image', 'jpg'], [image, 'image', 'webp']]) {
    const output = join(dir, `out.${target}`);
    await runFfmpeg(buildConvertArgs(input, output, kind, target));
    assert.ok(statSync(output).size > 0, target);
  }
  const gif = join(dir, 'slides.gif');
  await runFfmpeg(buildSlideshowArgs([{ path: image }, { path: join(dir, 'out.jpg') }], gif, { delay: 0.5, width: 64, height: 64 }));
  assert.ok(statSync(gif).size > 0);
});
