import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { createCityOfDayFeature } from './features/city-of-day/index.js';
import { createConvertFeature } from './features/convert/index.js';
import { createFurdleFeature } from './features/furdle/index.js';
import { createGithubUpdatesFeature } from './features/github-updates/index.js';
import { createGoonFeature } from './features/goon/index.js';
import { createHelpFeature } from './features/help/index.js';
import { createTwitterFeature } from './features/twitter/index.js';
import { createWeatherFeature } from './features/weather/index.js';
import { createWordleFeature } from './features/wordle/index.js';
import { CHANNELS, PORT } from './lib/config.js';
import { createHealthServer } from './lib/health-server.js';
import { getTextChannel } from './lib/discord-channels.js';
import { getMemoryUsageMessage, logMemoryUsage } from './lib/memory-log.js';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  // Needed to hear about edits and deletions of messages sent before this run.
  partials: [Partials.Message],
});

const weather = createWeatherFeature(client);
const cityOfDay = createCityOfDayFeature(client);
const goon = createGoonFeature(client);
const help = createHelpFeature(client);
const twitter = createTwitterFeature(client);
const wordle = createWordleFeature(client);
const furdle = createFurdleFeature(client);
const convert = createConvertFeature(client);
const githubUpdates = createGithubUpdatesFeature(client);
const server = createHealthServer();

async function sendMemoryUsage() {
  const channel = await getTextChannel(client, CHANNELS.memoryUsage, 'Memory usage');
  await channel.send(await getMemoryUsageMessage());
}

async function runDailyPosts() {
  await weather.checkSchedule();
  await cityOfDay.checkSchedule();
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void (async () => {
    void wordle.initialize();
    void goon.initialize().catch(error => {
      console.error('Failed to initialize goon feature:', error);
    });
    void help.initialize().catch(error => {
      console.error('Failed to initialize help command:', error);
    });
    void furdle.initialize().catch(error => {
      console.error('Failed to initialize furdle command:', error);
    });
    void convert.initialize().catch(error => {
      console.error('Failed to initialize convert command:', error);
    });
    twitter.initialize();
    githubUpdates.initialize();
    await weather.restore();
    await weather.refresh();
    await runDailyPosts();

    setInterval(() => {
      void runDailyPosts();
    }, 30_000).unref();

    setInterval(() => {
      void weather.refresh();
    }, 60 * 60 * 1000).unref();
  })();
});

client.on(Events.MessageCreate, wordle.handleMessageCreate);
client.on(Events.MessageCreate, furdle.handleMessageCreate);
client.on(Events.MessageUpdate, wordle.handleMessageUpdate);
client.on(Events.MessageDelete, wordle.handleMessageDelete);
client.on(Events.MessageBulkDelete, messages => messages.forEach(wordle.handleMessageDelete));
client.on(Events.InteractionCreate, wordle.handleInteraction);
client.on(Events.InteractionCreate, interaction => {
  void goon.handleInteraction(interaction).catch(error => {
    console.error('Failed to handle goon command:', error);
  });
});
client.on(Events.InteractionCreate, help.handleInteraction);
client.on(Events.InteractionCreate, furdle.handleInteraction);
client.on(Events.InteractionCreate, convert.handleInteraction);

client.on(Events.Error, error => {
  console.error('Discord client error:', error);
});

async function start() {
  if (!process.env.DISCORD_TOKEN) {
    throw new Error('DISCORD_TOKEN is required to connect the bot to Discord.');
  }

  await client.login(process.env.DISCORD_TOKEN);
  void logMemoryUsage().catch(error => {
    console.error('Failed to log memory usage:', error);
  });
  const memoryLogInterval = setInterval(() => {
    void logMemoryUsage().catch(error => {
      console.error('Failed to log memory usage:', error);
    });
  }, 60_000);
  memoryLogInterval.unref();
  const memoryMessageInterval = setInterval(() => {
    void sendMemoryUsage().catch(error => {
      console.error('Failed to send memory usage:', error);
    });
  }, 5 * 60_000);
  memoryMessageInterval.unref();
  void sendMemoryUsage().catch(error => {
    console.error('Failed to send memory usage:', error);
  });
  server.listen(PORT, () => {
    console.log('Listening on port', PORT);
  });
}

start().catch(error => {
  console.error('Failed to start Discord bot:', error);
  process.exitCode = 1;
});

server.on('error', error => {
  console.error('HTTP server error:', error);
  client.destroy();
  process.exitCode = 1;
});
