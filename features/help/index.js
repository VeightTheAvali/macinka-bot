import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { getTextChannel } from '../../lib/discord-channels.js';

export const helpCommand = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show available bot commands');

export function createHelpFeature(client) {
  async function registerCommands() {
    const channel = await getTextChannel(client, CHANNELS.wordleOutput, 'Help command registration');
    await channel.guild.commands.create(helpCommand.toJSON());
  }

  function handleInteraction(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== helpCommand.name) return;
    console.log('Received /help.');

    const embed = new EmbedBuilder()
      .setTitle('Bot commands')
      .addFields(
        { name: '/help', value: 'Show this command list.' },
        { name: '/mystats, /stats server|user, /wrapped', value: 'Your personal Wordle stats, server activity (busiest hours/days, top channels, members), or your Spotify-style Yearly Wrapped (available Jan 1–15 with stats locked on Jan 1).' },
        { name: 'Developers', value: '/devstats: saved Wordle stats and the cache file. /usage: which commands people use and which nobody touches. /status: uptime, memory, running commit and how many bot instances are online. /update: pull the latest code from GitHub and restart, with or without ngrok.' },
        { name: '/goon use|stats|leaderboard|reset|decrease|increase|set', value: 'Add one to your goon count, view the top ten leaderboard with ranks, or check personal stats, consistency rank (LoL tiers), ELO, and yearly history. Counts reset every Jan 1. Managing another member\'s count requires Manage Messages.' },
        { name: '/furdle start|guess|giveup|stats|leaderboard|add|remove|names|snapshot', value: "Today's Furdle: the same fursuiter name for everyone, guess with /furdle guess (faster solves earn bonus Fur Points). Check your stats or the leaderboard, add names, or reply with a .txt file. Moderators and developers can list or remove names; moderators with Manage Messages can manage snapshots." },
        { name: '/convert file|gif', value: 'Convert video, audio and images, e.g. mp4 to mp3, jpg to png, video to gif, or turn up to 10 images into an animated GIF.' },
        { name: '/cookie, /currency', value: 'Open a fortune cookie, or convert an amount between currencies, e.g. 100 EUR to CZK, at today\'s rate.' },
        { name: '/remind me|channel|list|cancel', value: 'Get a reminder by DM or in a channel, e.g. when: 2h, tomorrow 9:00, 24.12. 18:00, optionally repeating daily or weekly. List or cancel your upcoming reminders.' },
        { name: '🔥 Quote board', value: 'React with 🔥 at least three times to save a text-only message to #citaty.' },
        { name: '/counting', value: 'Counting channel score, record and hall of shame. Count up by one in #counting, never twice in a row.' },
        { name: '/welcome preview', value: 'Admins: preview the welcome card posted when someone joins.' },
        { name: '/hangman start|guess|stop', value: 'Hangman in this channel with Czech or English words. Anyone can guess a letter or the whole word; accents do not matter.' },
        { name: '/trivia today|leaderboard', value: 'Answer the daily trivia question (one try a day) or see the top players.' },
        { name: '/furpoints balance|leaderboard|add|chance', value: 'Fur Points 🐾 for solving the Furdle, a Wordle or the daily Trivia question. Each puzzle pays once. Moderators can give points with add, and admins can change win chances with chance.' },
        { name: '🎰 /slots, /roulette, /blackjack, /crash, /mines, /higherlower, /race, /pawlympus, /zeuswildpaw', value: 'Bet Fur Points 🐾 against the bot. Slots: matching symbols pay, three paws win the jackpot, which grows with every lost bet. Roulette: bet on a color, even or odd, a range or a single number. Blackjack: hit, stand or double against the dealer. Crash: cash out before the climbing multiplier crashes. Mines: open tiles, avoid the bombs. Higher or lower: guess the next card. Race: everyone bets on an animal and watches it run. Pawlympus: 8 matching symbols anywhere pay, tumble and can start free spins. Zeus Wild Paw: 5×4 40-line slot with 10-spin Wrath of Zeus wild frames and Free Spins.' },
        { name: '🐾 /pot, /coinflip, /rob', value: 'Bet Fur Points against each other. Pot: everyone throws points in and one member wins it all. Coinflip: heads or tails against another member. Rob: steal points, or pay a fine if you get caught.' },
        { name: '/meme random|show|add|top|remove', value: 'The server\'s meme library. Add a picture, GIF, video or link (YouTube, Instagram...) under a name, call it up by name or get a random one, and vote with the arrows.' },
        { name: '/daily, /shop list|color|nickname|title|remove', value: "Claim free Fur Points once a day; days in a row pay more. Spend Fur Points on a name color, a friend's nickname or a title for the leaderboards." },
        { name: '/casino', value: "The week's biggest win, biggest loss and unluckiest player, and how big the slots jackpot is." },
        { name: '/duel', value: 'Challenge someone to rock paper scissors or a coin flip, optionally betting goon points.' },
        { name: '/event create|list|edit|kick|cancel', value: 'Plan a hangout with limited spots. People join, leave or say maybe with buttons; a waitlist fills free spots and everyone going is pinged an hour before.' },
        { name: '/voice name|limit|transfer|claim', value: 'Join the "Join to create" voice channel to get your own temporary channel, then rename it, set a user limit or hand it over. It disappears when empty.' },
        { name: '/e621', value: 'Post a random e621 image, optionally by tags. Only works in the e621 channels.' },
        { name: 'Moderators', value: '/ban, /unban, /kick, /timeout, /untimeout, /warn, /warnings, /unwarn, /purge, /slowmode, /lock, /unlock, /nsfw-activity, /rolemenu (reaction role menus), /autoreact (auto-react to messages in a channel). Only shown to members with the matching permission.' },
      );

    void interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    }).catch(error => {
      console.error('Failed to reply to /help:', error);
    });
  }

  return { initialize: registerCommands, handleInteraction };
}
