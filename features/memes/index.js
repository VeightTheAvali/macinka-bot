import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, PermissionFlagsBits,
  SlashCommandBuilder, TextDisplayBuilder,
} from 'discord.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CHANNELS, MEME_LIBRARY_MAX_MB, MEME_LINK_FIXERS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';
import {
  MAX_NAME_LENGTH, MemeError, cleanName, countVotes, mediaExtension, nameKey, openLibrary,
} from './library.js';
import { cleanLink, discordFileName, embedLink, parseFixers } from './links.js';

const MEMES_DIRECTORY = fileURLToPath(new URL('../../memes/', import.meta.url));
// Discord's upload limit for servers without boosts; boosted servers report a higher one.
const DEFAULT_UPLOAD_LIMIT = 10 * 1024 * 1024;
const BUTTON_PREFIX = 'meme:';
const COLOR = 0xf0b232;
const TOP_SIZE = 10;
// The same random meme won't come back until this many others were shown (or the library is that small).
const RECENT_LIMIT = 20;

export const memeCommand = new SlashCommandBuilder()
  .setName('meme')
  .setDescription('The server\'s meme library')
  .addSubcommand(subcommand => subcommand
    .setName('random')
    .setDescription('Show a random meme'))
  .addSubcommand(subcommand => subcommand
    .setName('show')
    .setDescription('Show a meme by name')
    .addStringOption(option => option
      .setName('name')
      .setDescription('Name of the meme')
      .setRequired(true)
      .setAutocomplete(true)))
  .addSubcommand(subcommand => subcommand
    .setName('add')
    .setDescription('Add a file or a link (YouTube, Instagram...) to the meme library')
    .addStringOption(option => option
      .setName('name')
      .setDescription('Name to call the meme by, e.g. free_pomdo')
      .setRequired(true)
      .setMaxLength(MAX_NAME_LENGTH))
    .addAttachmentOption(option => option
      .setName('file')
      .setDescription('Picture, GIF or video'))
    .addStringOption(option => option
      .setName('link')
      .setDescription('Or a link that Discord shows a preview for, e.g. a YouTube video or an Instagram reel')))
  .addSubcommand(subcommand => subcommand
    .setName('top')
    .setDescription('Show the best rated memes'))
  .addSubcommand(subcommand => subcommand
    .setName('remove')
    .setDescription('Remove a meme you added (moderators can remove any)')
    .addStringOption(option => option
      .setName('name')
      .setDescription('Name of the meme')
      .setRequired(true)
      .setAutocomplete(true)));

function displayName(meme) {
  return meme.name.replaceAll('_', '\\_');
}

function formatMegabytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatRating(rating) {
  return rating > 0 ? `+${rating}` : String(rating);
}

function byRating(a, b) {
  return countVotes(b).rating - countVotes(a).rating
    || countVotes(b).up - countVotes(a).up
    || a.addedAt - b.addedAt;
}

function buildVoteRow(meme) {
  const { up, down } = countVotes(meme);
  const button = (action, emoji, count) => new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}${action}:${meme.id}`)
    .setEmoji(emoji)
    .setLabel(String(count))
    .setStyle(ButtonStyle.Secondary);
  return new ActionRowBuilder().addComponents(button('up', '⬆️', up), button('down', '⬇️', down));
}

function buildCaption(meme) {
  return [
    `### 🖼️ ${displayName(meme)}`,
    `-# by <@${meme.addedBy}> · <t:${Math.floor(meme.addedAt / 1000)}:d>`,
  ].join('\n');
}

// Discord only shows link previews on ordinary messages, so a link can't be inside a card.
// A vote replaces just the buttons, which leaves the preview (and a playing video) alone, so the
// rating is on a button here instead of in the text.
export function buildLinkMessage(meme, fixers) {
  const row = buildVoteRow(meme);
  row.addComponents(new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}rating:${meme.id}`)
    .setLabel(`rating ${formatRating(countVotes(meme).rating)}`)
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(true));
  return { content: `${buildCaption(meme)}\n${embedLink(meme.link, fixers)}`, components: [row] };
}

export function buildMemeCard(meme) {
  return new ContainerBuilder()
    .setAccentColor(COLOR)
    .addMediaGalleryComponents(new MediaGalleryBuilder()
      .addItems(new MediaGalleryItemBuilder().setURL(`attachment://${meme.file}`)))
    .addTextDisplayComponents(new TextDisplayBuilder()
      .setContent(`${buildCaption(meme)} · rating ${formatRating(countVotes(meme).rating)}`))
    .addActionRowComponents(buildVoteRow(meme));
}

export async function createMemesFeature(client, {
  directory = MEMES_DIRECTORY,
  maxBytes = MEME_LIBRARY_MAX_MB * 1024 * 1024,
  linkFixers = MEME_LINK_FIXERS,
  fetchImpl = fetch,
  random = Math.random,
} = {}) {
  // A damaged library only turns off /meme, not the whole bot, and is left as it is for repair.
  const library = await openLibrary(directory, { maxBytes }).catch(error => {
    console.error('Failed to open the meme library:', error);
    return null;
  });
  const fixers = parseFixers(linkFixers);
  const recent = [];

  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Meme command registration');
    await channel.guild.commands.create(memeCommand.toJSON());
  }

  function replyPrivately(interaction, content) {
    return interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  }

  function uploadLimit(interaction) {
    return interaction.attachmentSizeLimit || DEFAULT_UPLOAD_LIMIT;
  }

  function cardPayload(meme) {
    return {
      components: [buildMemeCard(meme)],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    };
  }

  // Posts a meme as the reply. A link goes out at once; a file has to be uploaded first.
  async function sendMeme(interaction, meme) {
    if (meme.link) {
      const message = { ...buildLinkMessage(meme, fixers), allowedMentions: { parse: [] } };
      if (interaction.deferred) await interaction.editReply(message);
      else await interaction.reply(message);
      return;
    }
    if (!interaction.deferred) await interaction.deferReply();
    let data;
    try {
      data = await readFile(library.filePath(meme));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await interaction.editReply(`The file of **${displayName(meme)}** is missing on the bot's computer.`);
      return;
    }
    if (data.length > uploadLimit(interaction)) {
      await interaction.editReply(`**${displayName(meme)}** is ${formatMegabytes(data.length)}, over this server's ${formatMegabytes(uploadLimit(interaction))} upload limit.`);
      return;
    }
    await interaction.editReply({ ...cardPayload(meme), files: [new AttachmentBuilder(data, { name: meme.file })] });
  }

  function pickRandom() {
    const memes = library.list();
    const fresh = memes.filter(meme => !recent.includes(meme.id));
    const pool = fresh.length ? fresh : memes;
    const meme = pool[Math.floor(random() * pool.length)];
    recent.push(meme.id);
    while (recent.length > Math.min(RECENT_LIMIT, memes.length - 1)) recent.shift();
    return meme;
  }

  async function handleAdd(interaction) {
    const name = cleanName(interaction.options.getString('name', true));
    if (!name) {
      await replyPrivately(interaction, `A meme name can have up to ${MAX_NAME_LENGTH} letters, numbers, spaces, _ and -.`);
      return;
    }
    const upload = interaction.options.getAttachment('file');
    const typedLink = interaction.options.getString('link');
    if (Boolean(upload) === Boolean(typedLink)) {
      await replyPrivately(interaction, 'Add either a `file` or a `link` to the meme.');
      return;
    }
    const link = typedLink ? cleanLink(typedLink) : null;
    if (typedLink && !link) {
      await replyPrivately(interaction, 'That is not a web link. It should start with https://.');
      return;
    }
    const linkedFile = link && discordFileName(link);
    if (link && !linkedFile) {
      await addLink(interaction, name, link);
      return;
    }
    await addFile(interaction, name, upload ?? { name: linkedFile, url: link, size: 0 });
  }

  async function addLink(interaction, name, link) {
    // Otherwise the bot would be a way around a channel that doesn't allow link previews.
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.EmbedLinks)) {
      await replyPrivately(interaction, 'You need the Embed Links permission in this channel to add a link.');
      return;
    }
    let meme;
    try {
      meme = await library.add({ name, link, userId: interaction.user.id });
    } catch (error) {
      if (!(error instanceof MemeError)) throw error;
      await replyPrivately(interaction, error.message);
      return;
    }
    await sendMeme(interaction, meme);
  }

  function tooBigMessage(interaction, size) {
    return `That file is ${formatMegabytes(size)}, but I can only post files up to ${formatMegabytes(uploadLimit(interaction))} here. Try a smaller one.`;
  }

  async function addFile(interaction, name, file) {
    const extension = mediaExtension(file.name);
    if (!extension) {
      await replyPrivately(interaction, 'Memes can be png, jpg, gif, webp, mp4, webm or mov files.');
      return;
    }
    if (file.size > uploadLimit(interaction)) {
      await replyPrivately(interaction, tooBigMessage(interaction, file.size));
      return;
    }
    const problem = library.addProblem(name, file.size);
    if (problem) {
      await replyPrivately(interaction, problem);
      return;
    }

    await interaction.deferReply();
    let meme;
    try {
      const response = await fetchImpl(file.url);
      if (!response.ok) throw new Error(`Downloading the meme failed (HTTP ${response.status}).`);
      // The size of a linked file is only known now.
      const announcedSize = Number(response.headers?.get('content-length') ?? 0);
      if (announcedSize > uploadLimit(interaction)) throw new MemeError(tooBigMessage(interaction, announcedSize));
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length > uploadLimit(interaction)) throw new MemeError(tooBigMessage(interaction, data.length));
      meme = await library.add({ name, extension, data, userId: interaction.user.id });
    } catch (error) {
      if (!(error instanceof MemeError)) console.error('Failed to save a meme:', error);
      await interaction.editReply(error instanceof MemeError ? error.message : 'The meme could not be saved. Try again in a moment.');
      return;
    }
    await sendMeme(interaction, meme);
  }

  async function handleShow(interaction) {
    const meme = library.find(interaction.options.getString('name', true));
    if (!meme) {
      await replyPrivately(interaction, 'There is no meme with that name. Pick one from the suggestions.');
      return;
    }
    await sendMeme(interaction, meme);
  }

  async function handleRandom(interaction) {
    if (!library.list().length) {
      await replyPrivately(interaction, 'The meme library is empty. Add the first one with `/meme add`.');
      return;
    }
    await sendMeme(interaction, pickRandom());
  }

  async function handleTop(interaction) {
    const memes = library.list();
    if (!memes.length) {
      await replyPrivately(interaction, 'The meme library is empty. Add the first one with `/meme add`.');
      return;
    }
    const lines = memes.sort(byRating).slice(0, TOP_SIZE).map((meme, index) => {
      const { up, down, rating } = countVotes(meme);
      return `${index + 1}. **${displayName(meme)}** · ${formatRating(rating)} (⬆️ ${up} ⬇️ ${down}) · by <@${meme.addedBy}>`;
    });
    await interaction.reply({
      embeds: [new EmbedBuilder()
        .setColor(COLOR)
        .setTitle('🖼️ Best memes')
        .setDescription(lines.join('\n'))
        .setFooter({ text: `${memes.length} ${memes.length === 1 ? 'meme' : 'memes'} in the library` })],
      allowedMentions: { parse: [] },
    });
  }

  async function handleRemove(interaction) {
    const meme = library.find(interaction.options.getString('name', true));
    if (!meme) {
      await replyPrivately(interaction, 'There is no meme with that name. Pick one from the suggestions.');
      return;
    }
    const isModerator = interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages) === true;
    if (meme.addedBy !== interaction.user.id && !isModerator) {
      await replyPrivately(interaction, 'Only the member who added a meme, or a moderator with Manage Messages, can remove it.');
      return;
    }
    await library.remove(meme.id);
    console.log(`Memes: ${interaction.user.id} removed ${meme.name}, added by ${meme.addedBy}.`);
    await replyPrivately(interaction, `Removed **${displayName(meme)}** from the library.`);
  }

  async function handleVote(interaction) {
    const [action, id] = interaction.customId.slice(BUTTON_PREFIX.length).split(':');
    const value = { up: 1, down: -1 }[action];
    if (!value) return;
    if (!library.get(id)) {
      await replyPrivately(interaction, 'This meme is no longer in the library.');
      return;
    }
    await interaction.deferUpdate();
    const meme = await library.vote(id, interaction.user.id, value);
    if (!meme) return;
    if (meme.link) {
      await interaction.editReply({ components: buildLinkMessage(meme, fixers).components });
      return;
    }
    try {
      // The message keeps its uploaded file, so the card can point at it again.
      await interaction.editReply(cardPayload(meme));
    } catch (error) {
      console.error('Failed to update a meme card, uploading its file again:', error);
      const data = await readFile(library.filePath(meme));
      await interaction.editReply({
        ...cardPayload(meme), attachments: [], files: [new AttachmentBuilder(data, { name: meme.file })],
      });
    }
  }

  async function suggestNames(interaction) {
    const typed = nameKey(interaction.options.getFocused());
    // For /meme remove, members only see what they can remove.
    const ownOnly = interaction.options.getSubcommand() === 'remove'
      && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages);
    const names = (library?.list() ?? [])
      .filter(meme => nameKey(meme.name).includes(typed) && (!ownOnly || meme.addedBy === interaction.user.id))
      .sort((a, b) => (
        nameKey(b.name).startsWith(typed) - nameKey(a.name).startsWith(typed) || a.name.localeCompare(b.name)
      ))
      .slice(0, 25)
      .map(meme => ({ name: meme.name, value: meme.name }));
    await interaction.respond(names);
  }

  const subcommands = {
    add: handleAdd, show: handleShow, random: handleRandom, top: handleTop, remove: handleRemove,
  };

  async function handle(interaction) {
    if (interaction.isAutocomplete?.()) {
      if (interaction.commandName === memeCommand.name) await suggestNames(interaction);
      return;
    }
    const isVote = interaction.isButton?.() && interaction.customId.startsWith(BUTTON_PREFIX);
    const isCommand = interaction.isChatInputCommand?.() && interaction.commandName === memeCommand.name;
    if (!isVote && !isCommand) return;
    if (!library) {
      await replyPrivately(interaction, 'The meme library could not be opened. Ask a developer to check the bot\'s log.');
      return;
    }
    if (isVote) {
      await handleVote(interaction);
      return;
    }
    const subcommand = interaction.options.getSubcommand();
    console.log(`Received /meme ${subcommand}.`);
    await subcommands[subcommand]?.(interaction);
  }

  async function handleInteraction(interaction) {
    try {
      await handle(interaction);
    } catch (error) {
      console.error('Failed to handle a meme interaction:', error);
      if (interaction.isAutocomplete?.()) return;
      const content = 'Something went wrong with that meme. Try again in a moment.';
      const answer = interaction.deferred || interaction.replied
        ? interaction.followUp({ content, flags: MessageFlags.Ephemeral })
        : replyPrivately(interaction, content);
      await answer.catch(() => {});
    }
  }

  return {
    initialize: registerCommands,
    handleInteraction,
    flush: async () => { await library?.flush(); },
  };
}
