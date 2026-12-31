import { unlinkSync, writeFileSync } from 'node:fs';
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import { createCookieFeature } from './features/cookie/index.js';
import { createCommandUsageFeature } from './features/command-usage/index.js';
import { createConvertFeature } from './features/convert/index.js';
import { createCurrencyFeature } from './features/currency/index.js';
import { createFurdleFeature } from './features/furdle/index.js';
import { createGithubUpdatesFeature } from './features/github-updates/index.js';
import { createGoonFeature } from './features/goon/index.js';
import { createHelpFeature } from './features/help/index.js';
import { createModerationFeature } from './features/moderation/index.js';
import { createRemindersFeature } from './features/reminders/index.js';
import { createTwitterFeature } from './features/twitter/index.js';
import { createWeatherFeature } from './features/weather/index.js';
import { createWordleFeature } from './features/wordle/index.js';
import { createBotStatusFeature } from './features/bot-status/index.js';
import { createDevStatusFeature } from './features/dev-status/index.js';
import { createSelfUpdateFeature } from './features/self-update/index.js';
import { createQuoteBoardFeature } from './features/quote-board/index.js';
import { createStatsFeature } from './features/stats/index.js';
import { createCountingFeature } from './features/counting/index.js';
import { createWelcomeFeature } from './features/welcome/index.js';
import { createMemberLeavesFeature } from './features/member-leaves/index.js';
import { createHangmanFeature } from './features/hangman/index.js';
import { createTriviaFeature } from './features/trivia/index.js';
import { createDuelFeature } from './features/duel/index.js';
import { createBirthdayFeature } from './features/birthday/index.js';
import { createRestrictedAccessFeature } from './features/restricted-access/index.js';
import { createStickyFeature } from './features/sticky/index.js';
import { createE621Feature } from './features/e621/index.js';
import { createEventFeature } from './features/event/index.js';
import { createNsfwInactivityFeature } from './features/nsfw-inactivity/index.js';
import { createVoiceChannelsFeature } from './features/voice-channels/index.js';
import { createFurPointsFeature } from './features/fur-points/index.js';
import { createCasinoFeature } from './features/casino/index.js';
import { createSlotsFeature } from './features/slots/index.js';
import { createRouletteFeature } from './features/roulette/index.js';
import { createBlackjackFeature } from './features/blackjack/index.js';
import { createCrashFeature } from './features/crash/index.js';
import { createMinesFeature } from './features/mines/index.js';
import { createHigherLowerFeature } from './features/higherlower/index.js';
import { createRaceFeature } from './features/race/index.js';
import { createPawlympusFeature } from './features/pawlympus/index.js';
import { createZeusWildPawFeature } from './features/zeus-wild-paw/index.js';
import { createPotFeature } from './features/pot/index.js';
import { createCoinflipFeature } from './features/coinflip/index.js';
import { createRobFeature } from './features/rob/index.js';
import { createDailyFeature } from './features/daily/index.js';
import { createShopFeature } from './features/shop/index.js';
import { createMemesFeature } from './features/memes/index.js';
import { createReactionRolesFeature } from './features/reaction-roles/index.js';
import { createAutoReactFeature } from './features/auto-react/index.js';
import { createWrappedFeature } from './features/wrapped/index.js';
import { CHANNELS, MEMORY_ALERT_MB, PORT } from './lib/config.js';
import { createBulkCommandRegistrar } from './lib/bulk-commands.js';
import { getTextChannel } from './lib/discord-channels.js';
import { flushJsonState, initializeJsonStateStore } from './lib/json-state.js';
import { createAdminAlerts } from './lib/admin-alerts.js';
import { createHealthServer } from './lib/health-server.js';
import { restartExitCode } from './lib/restart.js';
import {
  formatMemoryChangeMessage,
  formatMemoryUsageMessage,
  logMemoryUsage,
  shouldReportMemory,
} from './lib/memory-log.js';

const BOT_PROCESS_ID_PATH = '.bot-process-id';
const SHUTDOWN_REQUEST_PATH = '.bot-shutdown-request';

await initializeJsonStateStore();

function unlinkIfPresent(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
  ],
  // Needed to hear about edits, deletions and reactions on messages sent before this run,
  // and about members leaving who were not cached.
  partials: [Partials.Message, Partials.Reaction, Partials.User, Partials.GuildMember],
});

const originalConsoleError = console.error.bind(console);
const adminAlerts = createAdminAlerts(client, {
  channelId: CHANNELS.adminAlerts,
  logError: (...args) => originalConsoleError(...args),
});
console.error = (...args) => {
  originalConsoleError(...args);
  adminAlerts.reportError(args);
};

const furPoints = await createFurPointsFeature(client);
const weather = await createWeatherFeature(client);
const goon = await createGoonFeature(client);
const help = createHelpFeature(client);
const commandUsage = await createCommandUsageFeature(client);
const twitter = await createTwitterFeature(client);
const wordle = await createWordleFeature(client, { furPoints });
const furdle = await createFurdleFeature(client, { furPoints });
const convert = createConvertFeature(client);
const cookie = createCookieFeature(client);
const currency = createCurrencyFeature(client);
const reminders = await createRemindersFeature(client);
const moderation = await createModerationFeature(client);
const githubUpdates = await createGithubUpdatesFeature(client);
const botStatus = createBotStatusFeature(client);
const devStatus = createDevStatusFeature(client, {
  notify: content => adminAlerts.send(content),
});
const selfUpdate = createSelfUpdateFeature(client, {
  notify: content => adminAlerts.send(content),
  requestRestart: options => restartBot(options),
});
const stats = await createStatsFeature(client);
const quoteBoard = await createQuoteBoardFeature(client);
const counting = await createCountingFeature(client);
const welcome = createWelcomeFeature(client);
const memberLeaves = createMemberLeavesFeature(client);
const hangman = createHangmanFeature(client);
const trivia = await createTriviaFeature(client, { furPoints });
const duel = createDuelFeature(client, { goon });
const casino = await createCasinoFeature(client, { furPoints });
const slots = createSlotsFeature(client, { furPoints, casino });
const roulette = createRouletteFeature(client, { furPoints });
const blackjack = createBlackjackFeature(client, { furPoints });
const crash = createCrashFeature(client, { furPoints });
const mines = createMinesFeature(client, { furPoints });
const higherLower = createHigherLowerFeature(client, { furPoints });
const race = createRaceFeature(client, { furPoints });
const pawlympus = createPawlympusFeature(client, { furPoints });
const zeusWildPaw = await createZeusWildPawFeature(client, { furPoints });
const pot = createPotFeature(client, { furPoints });
const coinflip = createCoinflipFeature(client, { furPoints });
const rob = await createRobFeature(client, { furPoints });
const daily = await createDailyFeature(client, { furPoints });
const shop = await createShopFeature(client, { furPoints });
const birthday = await createBirthdayFeature(client);
const restrictedAccess = await createRestrictedAccessFeature(client);
const sticky = await createStickyFeature(client);
const e621 = createE621Feature(client);
const event = await createEventFeature(client);
const nsfwInactivity = await createNsfwInactivityFeature(client);
const voiceChannels = await createVoiceChannelsFeature(client);
const memes = await createMemesFeature(client);
const reactionRoles = await createReactionRolesFeature(client);
const autoReact = await createAutoReactFeature(client);
const wrapped = await createWrappedFeature(client);
const server = createHealthServer({ onGithubWebhook: githubUpdates.handleWebhook });
const interactionHandlers = [
  commandUsage.handleInteraction,
  wordle.handleInteraction,
  interaction => {
    void goon.handleInteraction(interaction).catch(error => {
      console.error('Failed to handle goon command:', error);
    });
  },
  help.handleInteraction,
  devStatus.handleInteraction,
  selfUpdate.handleInteraction,
  furdle.handleInteraction,
  convert.handleInteraction,
  cookie.handleInteraction,
  currency.handleInteraction,
  reminders.handleInteraction,
  moderation.handleInteraction,
  stats.handleInteraction,
  counting.handleInteraction,
  welcome.handleInteraction,
  hangman.handleInteraction,
  trivia.handleInteraction,
  interaction => {
    void duel.handleInteraction(interaction);
  },
  birthday.handleInteraction,
  restrictedAccess.handleInteraction,
  sticky.handleInteraction,
  furPoints.handleInteraction,
  slots.handleInteraction,
  roulette.handleInteraction,
  blackjack.handleInteraction,
  casino.handleInteraction,
  crash.handleInteraction,
  mines.handleInteraction,
  higherLower.handleInteraction,
  race.handleInteraction,
  pawlympus.handleInteraction,
  zeusWildPaw.handleInteraction,
  pot.handleInteraction,
  coinflip.handleInteraction,
  rob.handleInteraction,
  daily.handleInteraction,
  shop.handleInteraction,
  e621.handleInteraction,
  memes.handleInteraction,
  reactionRoles.handleInteraction,
  autoReact.handleInteraction,
  wrapped.handleInteraction,
];
let shutdownMonitor;
let shutdownPromise;
let lastPostedMemory = null;

async function sendMemoryUsage() {
  const current = process.memoryUsage();
  if (!shouldReportMemory(lastPostedMemory, current, MEMORY_ALERT_MB * 1024 * 1024)) return;
  await adminAlerts.sendMemoryUsage(lastPostedMemory
    ? formatMemoryChangeMessage(lastPostedMemory, current)
    : formatMemoryUsageMessage(current));
  lastPostedMemory = current;
}

async function runDailyPosts() {
  await goon.checkSchedule().catch(error => {
    console.error('Failed to check goon seasonal reset:', error);
  });
  await wrapped.checkSchedule().catch(error => {
    console.error('Failed to check Yearly Wrapped snapshot lock:', error);
  });
  await weather.checkSchedule().catch(error => {
    console.error('Failed to check weather schedule:', error);
  });
  await trivia.checkSchedule().catch(error => {
    console.error('Failed to check trivia schedule:', error);
  });
  await birthday.checkSchedule().catch(error => {
    console.error('Failed to check birthday schedule:', error);
  });
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  void (async () => {
    await adminAlerts.markReady();
    await botStatus.initialize().catch(error => {
      console.error('Failed to initialize bot status message:', error);
    });
    const commandChannel = await getTextChannel(client, CHANNELS.wordleOutput, 'Slash command registration').catch(error => {
      console.error('Failed to fetch guild for bulk command registration:', error);
      return null;
    });
    const bulkCommands = commandChannel ? createBulkCommandRegistrar(commandChannel.guild) : null;
    const wordleInit = wordle.initialize();
    devStatus.start();
    const commandInits = [
      goon.initialize().catch(error => console.error('Failed to initialize goon feature:', error)),
      help.initialize().catch(error => console.error('Failed to initialize help command:', error)),
      commandUsage.initialize().catch(error => console.error('Failed to initialize usage command:', error)),
      devStatus.initialize().catch(error => console.error('Failed to initialize status command:', error)),
      selfUpdate.initialize().catch(error => console.error('Failed to initialize update command:', error)),
      furdle.initialize().catch(error => console.error('Failed to initialize furdle command:', error)),
      convert.initialize().catch(error => console.error('Failed to initialize convert command:', error)),
      cookie.initialize().catch(error => console.error('Failed to initialize cookie command:', error)),
      currency.initialize().catch(error => console.error('Failed to initialize currency command:', error)),
      reminders.initialize().catch(error => console.error('Failed to initialize remind command:', error)),
      moderation.initialize().catch(error => console.error('Failed to initialize moderation commands:', error)),
      stats.initialize().catch(error => console.error('Failed to initialize stats command:', error)),
      counting.initialize().catch(error => console.error('Failed to initialize counting command:', error)),
      welcome.initialize().catch(error => console.error('Failed to initialize welcome command:', error)),
      hangman.initialize().catch(error => console.error('Failed to initialize hangman command:', error)),
      trivia.initialize().catch(error => console.error('Failed to initialize trivia command:', error)),
      duel.initialize().catch(error => console.error('Failed to initialize duel command:', error)),
      birthday.initialize().catch(error => console.error('Failed to initialize birthday command:', error)),
      restrictedAccess.initialize().catch(error => console.error('Failed to initialize restricted access:', error)),
      sticky.initialize().catch(error => console.error('Failed to initialize sticky messages:', error)),
      e621.initialize().catch(error => console.error('Failed to initialize e621 command:', error)),
      event.initialize().catch(error => console.error('Failed to initialize event command:', error)),
      nsfwInactivity.initialize().catch(error => console.error('Failed to initialize NSFW inactivity:', error)),
      voiceChannels.initialize().catch(error => console.error('Failed to initialize voice channels:', error)),
      furPoints.initialize().catch(error => console.error('Failed to initialize Fur Points command:', error)),
      slots.initialize().catch(error => console.error('Failed to initialize slots command:', error)),
      roulette.initialize().catch(error => console.error('Failed to initialize roulette command:', error)),
      blackjack.initialize().catch(error => console.error('Failed to initialize blackjack command:', error)),
      casino.initialize().catch(error => console.error('Failed to initialize casino command:', error)),
      crash.initialize().catch(error => console.error('Failed to initialize crash command:', error)),
      mines.initialize().catch(error => console.error('Failed to initialize mines command:', error)),
      higherLower.initialize().catch(error => console.error('Failed to initialize higher or lower command:', error)),
      race.initialize().catch(error => console.error('Failed to initialize race command:', error)),
      pawlympus.initialize().catch(error => console.error('Failed to initialize Pawlympus command:', error)),
      zeusWildPaw.initialize().catch(error => console.error('Failed to initialize Zeus Wild Paw command:', error)),
      pot.initialize().catch(error => console.error('Failed to initialize pot command:', error)),
      coinflip.initialize().catch(error => console.error('Failed to initialize coinflip command:', error)),
      rob.initialize().catch(error => console.error('Failed to initialize rob command:', error)),
      daily.initialize().catch(error => console.error('Failed to initialize daily bonus command:', error)),
      shop.initialize().catch(error => console.error('Failed to initialize shop command:', error)),
      memes.initialize().catch(error => console.error('Failed to initialize meme command:', error)),
      reactionRoles.initialize().catch(error => console.error('Failed to initialize role menu command:', error)),
      autoReact.initialize().catch(error => console.error('Failed to initialize auto-react command:', error)),
      wrapped.initialize().catch(error => console.error('Failed to initialize wrapped command:', error)),
    ];
    await Promise.allSettled(commandInits);
    // Give wordle.initialize() a moment to finish its registerCommands() step before bulk-flushing,
    // without blocking on a full message history scan.
    await Promise.race([wordleInit, new Promise(resolve => setTimeout(resolve, 2_000))]);
    if (bulkCommands) {
      await bulkCommands.flush().catch(error => {
        console.error('Failed to register slash commands in bulk:', error);
      });
    }
    void wordleInit;
    twitter.initialize();
    githubUpdates.initialize();
    await weather.restore().catch(error => {
      console.error('Failed to restore the weather message:', error);
    });
    await weather.refresh().catch(error => {
      console.error('Failed to refresh the weather message:', error);
    });
    await runDailyPosts();

    setInterval(() => {
      void runDailyPosts();
    }, 30_000).unref();

    setInterval(() => {
      void weather.refresh().catch(error => {
        console.error('Failed to refresh the weather message:', error);
      });
    }, 60 * 60 * 1000).unref();
  })().catch(error => {
    console.error('Failed to initialize bot features:', error);
  });
});

client.on(Events.MessageCreate, wordle.handleMessageCreate);
client.on(Events.MessageCreate, furdle.handleMessageCreate);
client.on(Events.MessageCreate, message => {
  void sticky.handleMessageCreate(message).catch(error => {
    console.error('Failed to refresh a sticky message:', error);
  });
});
client.on(Events.MessageCreate, message => {
  void autoReact.handleMessageCreate(message).catch(error => {
    console.error('Failed to auto-react to a message:', error);
  });
});
client.on(Events.MessageCreate, message => {
  void botStatus.handleMessageCreate(message).catch(error => {
    console.error('Failed to keep the bot status at the bottom of its channel:', error);
  });
});
client.on(Events.MessageUpdate, wordle.handleMessageUpdate);
client.on(Events.MessageDelete, wordle.handleMessageDelete);
client.on(Events.MessageBulkDelete, messages => messages.forEach(wordle.handleMessageDelete));
client.on(Events.MessageCreate, stats.handleMessageCreate);
client.on(Events.MessageReactionAdd, quoteBoard.handleReactionAdd);
client.on(Events.MessageReactionRemove, quoteBoard.handleReactionRemove);
client.on(Events.MessageReactionAdd, reactionRoles.handleReactionAdd);
client.on(Events.MessageReactionRemove, reactionRoles.handleReactionRemove);
client.on(Events.MessageDelete, reactionRoles.handleMessageDelete);
client.on(Events.MessageCreate, counting.handleMessageCreate);
client.on(Events.GuildMemberAdd, welcome.handleMemberAdd);
client.on(Events.GuildMemberRemove, memberLeaves.handleMemberRemove);
client.on(Events.GuildMemberRemove, shop.handleMemberRemove);
client.on(Events.MessageCreate, nsfwInactivity.handleMessageCreate);
client.on(Events.MessageReactionAdd, nsfwInactivity.handleReactionAdd);
client.on(Events.VoiceStateUpdate, nsfwInactivity.handleVoiceStateUpdate);
client.on(Events.VoiceStateUpdate, voiceChannels.handleVoiceStateUpdate);
client.on(Events.InteractionCreate, interaction => {
  for (const handleInteraction of interactionHandlers) handleInteraction(interaction);
});

client.on(Events.Error, error => {
  console.error('Discord client error:', error);
});

async function start() {
  if (!process.env.DISCORD_TOKEN) {
    throw new Error('DISCORD_TOKEN is required to connect the bot to Discord.');
  }

  unlinkIfPresent(SHUTDOWN_REQUEST_PATH);
  writeFileSync(BOT_PROCESS_ID_PATH, `${process.pid}\n`);
  await client.login(process.env.DISCORD_TOKEN);
  shutdownMonitor = setInterval(() => {
    if (botStatus.shutdownRequested()) void stopBot();
  }, 1_000);
  shutdownMonitor.unref();
  void logMemoryUsage().catch(error => {
    console.error('Failed to log memory usage:', error);
  });
  const botStatusHeartbeat = setInterval(() => {
    void botStatus.heartbeat().catch(error => {
      console.error('Failed to save bot status heartbeat:', error);
    });
  }, 60_000);
  botStatusHeartbeat.unref();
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

async function stopBot() {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async () => {
    if (shutdownMonitor) clearInterval(shutdownMonitor);
    try {
      await stats.flush();
    } catch (error) {
      console.error('Failed to save server stats before shutdown:', error);
    }
    try {
      await furPoints.flush();
    } catch (error) {
      console.error('Failed to save Fur Points before shutdown:', error);
    }
    try {
      await commandUsage.flush();
    } catch (error) {
      console.error('Failed to save command usage before shutdown:', error);
    }
    try {
      await nsfwInactivity.flush();
    } catch (error) {
      console.error('Failed to save NSFW activity before shutdown:', error);
    }
    try {
      await devStatus.stop();
    } catch (error) {
      console.error('Failed to remove this instance from the online list:', error);
    }
    try {
      await botStatus.stop();
    } catch (error) {
      console.error('Failed to update bot status before shutdown:', error);
      process.exitCode = 1;
    }

    await zeusWildPaw.flush();
    await memes.flush();
    await flushJsonState();

    client.destroy();
    if (server.listening) {
      await new Promise(resolve => server.close(resolve));
    }
    unlinkIfPresent(BOT_PROCESS_ID_PATH);
  })();

  return shutdownPromise;
}

// Used by /update: exit with the code that makes the npm start supervisor (or pm2) start
// the bot again with the code that was just pulled, restarting ngrok too when asked.
async function restartBot({ withNgrok = false } = {}) {
  await stopBot();
  process.exit(restartExitCode({ withNgrok }));
}

process.once('SIGINT', () => {
  void stopBot();
});
process.once('SIGTERM', () => {
  void stopBot();
});

start().catch(error => {
  console.error('Failed to start Discord bot:', error);
  unlinkIfPresent(BOT_PROCESS_ID_PATH);
  process.exitCode = 1;
});

server.on('error', error => {
  console.error('HTTP server error:', error);
  process.exitCode = 1;
  void stopBot();
});
