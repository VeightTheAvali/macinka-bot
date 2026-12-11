import { SlashCommandBuilder } from 'discord.js';

export const myStatsCommand = new SlashCommandBuilder()
  .setName('mystats')
  .setDescription('Show your own Wordle stats');

export const devStatsCommand = new SlashCommandBuilder()
  .setName('devstats')
  .setDescription('Developers only: latest saved Wordle stats and the cache file');
