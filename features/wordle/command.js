import { SlashCommandBuilder } from 'discord.js';

export const myStatsCommand = new SlashCommandBuilder()
  .setName('mystats')
  .setDescription('Show your own Wordle stats');
