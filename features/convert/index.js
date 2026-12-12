import { AttachmentBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import { runFfmpeg } from './ffmpeg.js';
import {
  GIF_MAX_SECONDS, TARGETS, buildConvertArgs, buildSlideshowArgs, checkConversion, detectKind,
  extensionOf, fitSize, normalizeDelay, outputName,
} from './formats.js';

const MAX_INPUT_BYTES = 50 * 1024 * 1024;
// Discord's upload limit for servers without boosts; boosted servers report a higher one.
const DEFAULT_UPLOAD_LIMIT = 10 * 1024 * 1024;
const MAX_GIF_IMAGES = 10;

export const convertCommand = new SlashCommandBuilder()
  .setName('convert')
  .setDescription('Convert files between formats')
  .addSubcommand(subcommand => subcommand
    .setName('file')
    .setDescription('Convert a video, audio or image file (e.g. mp4 -> mp3, jpg -> png, video -> gif)')
    .addAttachmentOption(option => option.setName('file').setDescription('File to convert').setRequired(true))
    .addStringOption(option => option
      .setName('to')
      .setDescription('Format to convert to')
      .setRequired(true)
      .addChoices(...Object.entries(TARGETS).map(([value, { label }]) => ({ name: `${value} - ${label}`, value })))))
  .addSubcommand(subcommand => {
    subcommand
      .setName('gif')
      .setDescription('Turn up to 10 images into an animated GIF')
      .addAttachmentOption(option => option.setName('image1').setDescription('First image').setRequired(true));
    for (let i = 2; i <= MAX_GIF_IMAGES; i += 1) {
      subcommand.addAttachmentOption(option => option.setName(`image${i}`).setDescription(`Image ${i}`));
    }
    return subcommand
      .addNumberOption(option => option.setName('seconds').setDescription('How long each image shows (default 0.5)').setMinValue(0.05).setMaxValue(10))
      .addIntegerOption(option => option.setName('size').setDescription('Max width/height in pixels (default 480)').setMinValue(64).setMaxValue(1024));
  });

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function createConvertFeature(client, { fetchImpl = fetch, run = runFfmpeg } = {}) {
  // One conversion at a time, so several big videos can't use up the bot's memory and CPU.
  let queue = Promise.resolve();

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Convert command registration');
    await channel.guild.commands.create(convertCommand.toJSON());
  }

  async function download(attachment, path) {
    const response = await fetchImpl(attachment.url);
    if (!response.ok) throw new Error(`Downloading ${attachment.name} failed (HTTP ${response.status}).`);
    await writeFile(path, Buffer.from(await response.arrayBuffer()));
  }

  async function sendResult(interaction, outputPath, fileName, note) {
    const { size } = await stat(outputPath);
    const limit = interaction.attachmentSizeLimit || DEFAULT_UPLOAD_LIMIT;
    if (size > limit) {
      await interaction.editReply(`The converted file is ${formatBytes(size)}, over this server's ${formatBytes(limit)} upload limit. Try a shorter clip or a smaller format.`);
      return;
    }
    await interaction.editReply({ content: note, files: [new AttachmentBuilder(outputPath, { name: fileName })] });
  }

  async function convertFile(interaction, dir) {
    const file = interaction.options.getAttachment('file', true);
    const target = interaction.options.getString('to', true);
    const kind = detectKind(file.name, file.contentType);
    const problem = checkConversion(kind, target);
    if (problem) {
      await interaction.editReply(problem);
      return;
    }
    const inputPath = join(dir, `input.${extensionOf(file.name) || 'bin'}`);
    const outputPath = join(dir, `output.${target}`);
    await download(file, inputPath);
    await run(buildConvertArgs(inputPath, outputPath, kind, target));

    let note = `**${file.name}** → **${target.toUpperCase()}**`;
    if (target === 'gif' && kind === 'video') note += ` (first ${GIF_MAX_SECONDS} seconds)`;
    if (['png', 'jpg', 'webp', 'bmp', 'tiff', 'ico'].includes(target) && kind === 'video') note += ' (first frame)';
    await sendResult(interaction, outputPath, outputName(file.name, target), note);
  }

  async function makeGif(interaction, dir) {
    const images = [];
    for (let i = 1; i <= MAX_GIF_IMAGES; i += 1) {
      const image = interaction.options.getAttachment(`image${i}`);
      if (image) images.push(image);
    }
    const wrong = images.filter(image => !['image', 'animated'].includes(detectKind(image.name, image.contentType)));
    if (wrong.length) {
      await interaction.editReply(`These aren't images: ${wrong.map(image => image.name).join(', ')}`);
      return;
    }
    const delay = normalizeDelay(interaction.options.getNumber('seconds') ?? 0.5);
    const { width, height } = fitSize(images[0].width, images[0].height, interaction.options.getInteger('size') ?? 480);

    const inputs = [];
    for (const [i, image] of images.entries()) {
      const path = join(dir, `frame${i}.${extensionOf(image.name) || 'png'}`);
      await download(image, path);
      inputs.push({ path, animated: detectKind(image.name, image.contentType) === 'animated' });
    }
    const outputPath = join(dir, 'output.gif');
    await run(buildSlideshowArgs(inputs, outputPath, { delay, width, height }));
    await sendResult(interaction, outputPath, 'animation.gif', `${images.length} image${images.length === 1 ? '' : 's'}, ${delay}s each`);
  }

  async function handle(interaction) {
    const subcommand = interaction.options.getSubcommand();
    const attachments = subcommand === 'file'
      ? [interaction.options.getAttachment('file', true)]
      : Array.from({ length: MAX_GIF_IMAGES }, (_, i) => interaction.options.getAttachment(`image${i + 1}`)).filter(Boolean);
    const total = attachments.reduce((sum, file) => sum + (file.size || 0), 0);
    if (total > MAX_INPUT_BYTES) {
      await interaction.reply({ content: `Files can be at most ${formatBytes(MAX_INPUT_BYTES)} in total.`, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply();
    const job = queue.then(async () => {
      const dir = await mkdtemp(join(tmpdir(), 'convert-'));
      try {
        if (subcommand === 'file') await convertFile(interaction, dir);
        else await makeGif(interaction, dir);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
    queue = job.catch(() => {});
    try {
      await job;
    } catch (error) {
      console.error('Conversion failed:', error, error.stderr || '');
      const reason = /does not contain any stream|matches no streams/.test(error.stderr || '')
        ? 'That file has no audio or video track to convert.'
        : error.message;
      await interaction.editReply(`Sorry, the conversion failed: ${reason}`);
    }
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== convertCommand.name) return;
    console.log(`Received /convert ${interaction.options.getSubcommand()}.`);
    void handle(interaction).catch(error => {
      console.error('Failed to handle /convert:', error);
    });
  }

  return { initialize: registerCommands, handleInteraction };
}
