import { EmbedBuilder } from 'discord.js';
import { readFile } from 'node:fs/promises';
import { readJsonState } from '../../lib/json-state.js';
import { getLocalDateTime } from '../../lib/time.js';
import { computeSeasonStats, rankFromElo } from '../goon/ranks.js';
import { busiestHour, hourChart, hourRange, topEntries } from '../stats/stats.js';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SLIDE_COLORS = [0x1DB954, 0xFF006E, 0xF1C40F, 0x5865F2, 0xE67E22, 0x9B59B6, 0x00D2D3];

// Wrapped is available Jan 1 through Jan 15 (inclusive) in the bot's local timezone.
export function isWrappedWindow(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr ?? ''));
  if (!match) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month === 1 && day >= 1 && day <= 15;
}

function rankPosition(sortedEntries, userId) {
  const index = sortedEntries.findIndex(([id]) => id === userId);
  return index === -1 ? null : index + 1;
}

function timeOfDayVibe(hour) {
  if (hour === null) return 'Ghost Mode 👻';
  if (hour >= 5 && hour < 12) return 'Early Bird 🌅';
  if (hour >= 12 && hour < 18) return 'Afternoon Regular ☀️';
  if (hour >= 18 && hour < 23) return 'Prime-Time Chatter 🌆';
  return 'Late-Night Owl 🦉';
}

function pickArchetype({
  messages, messageRank, peakHour, goon, furdle, wordle, trivia, furPoints, memesAdded, countingRuined,
}) {
  if (messageRank === 1 && messages >= 50) {
    return { title: '👑 The Server Main Character', blurb: 'You carried the chat all year long.' };
  }
  if (goon && ['Master', 'Grandmaster', 'Challenger', 'Diamond'].includes(goon.rank.tier)) {
    return { title: `${goon.rank.emoji} Certified Goon Grinder`, blurb: `Locked in ${goon.rank.label} with relentless consistency.` };
  }
  if ((furdle?.won ?? 0) + (wordle?.wins ?? 0) + (trivia?.correct ?? 0) >= 20) {
    return { title: '🧠 The Big Brain', blurb: 'Puzzles, words, and trivia stood no chance against you.' };
  }
  if (memesAdded >= 5) {
    return { title: '🎭 Certified Meme Dealer', blurb: 'Keeping the server meme economy well-stocked.' };
  }
  if (countingRuined >= 3) {
    return { title: '💀 Chaos Agent', blurb: `You personally ended ${countingRuined} counting streaks. Legend.` };
  }
  if ((furPoints?.balance ?? 0) >= 1000) {
    return { title: '🐾 Fur Point Tycoon', blurb: 'Swimming in Fur Points while everyone else hustles.' };
  }
  if (peakHour !== null && (peakHour >= 23 || peakHour < 5) && messages >= 20) {
    return { title: '🦉 Midnight Menace', blurb: `Peak activity at ${hourRange(peakHour)} — sleep is optional.` };
  }
  if (messages >= 100) {
    return { title: '💬 Pillar of the Community', blurb: 'Always around to keep the conversation alive.' };
  }
  return { title: '✨ Mysterious Lurker', blurb: 'Quality over quantity — every appearance counted.' };
}

async function readOptionalJsonFile(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

// Reads every bot state store and freezes an immutable snapshot for `year`.
export async function buildWrappedSnapshot({
  year,
  paths,
  now = () => new Date(),
}) {
  const [
    serverStats,
    goonState,
    furPointsState,
    furdleState,
    triviaState,
    countingState,
    quoteBoardState,
    casinoState,
    usageState,
    wordleCache,
    memesIndex,
  ] = await Promise.all([
    readJsonState(paths.serverStats).catch(() => null),
    readJsonState(paths.goon).catch(() => null),
    readJsonState(paths.furPoints).catch(() => null),
    readJsonState(paths.furdle).catch(() => null),
    readJsonState(paths.trivia).catch(() => null),
    readJsonState(paths.counting).catch(() => null),
    readJsonState(paths.quoteBoard).catch(() => null),
    readJsonState(paths.casino).catch(() => null),
    readJsonState(paths.commandUsage).catch(() => null),
    readJsonState(paths.wordleCache).catch(() => null),
    paths.memesIndex ? readOptionalJsonFile(paths.memesIndex) : null,
  ]);

  // 1. Server chat stats
  const chat = {
    total: serverStats?.total ?? 0,
    hours: Array.isArray(serverStats?.hours) && serverStats.hours.length === 24 ? serverStats.hours : Array(24).fill(0),
    weekdays: Array.isArray(serverStats?.weekdays) && serverStats.weekdays.length === 7 ? serverStats.weekdays : Array(7).fill(0),
    channels: serverStats?.channels && typeof serverStats.channels === 'object' ? serverStats.channels : {},
    users: serverStats?.users && typeof serverStats.users === 'object' ? serverStats.users : {},
  };

  // 2. Goon stats for `year` (prefers archived season if goon already reset on Jan 1)
  const goonUsers = {};
  const archivedGoon = goonState?.seasons?.[String(year)];
  const goonHistory = goonState?.history && typeof goonState.history === 'object' ? goonState.history : {};
  if (archivedGoon?.counts) {
    for (const [userId, count] of Object.entries(archivedGoon.counts)) {
      const archivedRank = archivedGoon.ranks?.[userId];
      const computed = computeSeasonStats({
        year,
        count,
        timestamps: goonHistory[userId] || [],
        referenceDate: `${year}-12-31`,
      });
      const elo = archivedRank?.elo ?? computed.elo;
      goonUsers[userId] = {
        count,
        elo,
        rank: rankFromElo(elo),
        activeDays: archivedRank?.activeDays ?? computed.activeDays,
        bestStreak: archivedRank?.bestStreak ?? computed.bestStreak,
        consistency: archivedRank?.consistency ?? computed.consistency,
      };
    }
  } else if (goonState?.counts) {
    const userIds = new Set([...Object.keys(goonState.counts), ...Object.keys(goonHistory)]);
    for (const userId of userIds) {
      const count = goonState.counts[userId] || 0;
      const computed = computeSeasonStats({
        year,
        count,
        timestamps: goonHistory[userId] || [],
        referenceDate: `${year}-12-31`,
      });
      if (count > 0 || computed.activeDays > 0) {
        goonUsers[userId] = {
          count,
          elo: computed.elo,
          rank: computed.rank,
          activeDays: computed.activeDays,
          bestStreak: computed.bestStreak,
          consistency: computed.consistency,
        };
      }
    }
  }

  // 3. Fur Points
  const balances = furPointsState?.balances && typeof furPointsState.balances === 'object' ? furPointsState.balances : {};
  const titles = furPointsState?.titles && typeof furPointsState.titles === 'object' ? furPointsState.titles : {};

  // 4. Furdle stats
  const furdleStats = furdleState?.stats && typeof furdleState.stats === 'object' ? furdleState.stats : {};

  // 5. Wordle stats
  const wordlePlayers = {};
  for (const player of wordleCache?.stats?.players ?? []) {
    if (player?.userId) {
      wordlePlayers[player.userId] = {
        games: player.games ?? 0,
        wins: player.wins ?? 0,
        winRate: Math.round((player.winRate ?? 0) * 100),
        averageGuesses: player.averageGuesses ?? null,
        bestStreak: player.bestStreak ?? 0,
      };
    }
  }

  // 6. Trivia stats
  const triviaScores = triviaState?.scores && typeof triviaState.scores === 'object' ? triviaState.scores : {};

  // 7. Counting stats
  const counting = {
    highScore: countingState?.highScore ?? 0,
    counted: countingState?.counted && typeof countingState.counted === 'object' ? countingState.counted : {},
    ruined: countingState?.ruined && typeof countingState.ruined === 'object' ? countingState.ruined : {},
  };

  // 8. Quote board count
  const quoteCount = quoteBoardState && typeof quoteBoardState === 'object'
    ? Object.keys(quoteBoardState).length
    : 0;

  // 9. Casino highlights (aggregated across saved weeks)
  const casinoUsers = {};
  for (const weekData of Object.values(casinoState?.weeks ?? {})) {
    if (!weekData || typeof weekData !== 'object') continue;
    for (const [userId, entry] of Object.entries(weekData)) {
      const target = casinoUsers[userId] ??= { win: null, loss: null, worstStreak: 0 };
      if (entry?.win && entry.win.points > (target.win?.points ?? 0)) target.win = entry.win;
      if (entry?.loss && entry.loss.points > (target.loss?.points ?? 0)) target.loss = entry.loss;
      if ((entry?.worstStreak ?? 0) > target.worstStreak) target.worstStreak = entry.worstStreak;
    }
  }

  // 10. Command usage
  const commands = {};
  let totalCommands = 0;
  for (const [key, entry] of Object.entries(usageState?.commands ?? {})) {
    const total = entry?.total ?? 0;
    if (total > 0) {
      commands[key] = { total, users: Array.isArray(entry.users) ? entry.users : [] };
      totalCommands += total;
    }
  }

  // 11. Memes (filter to memes added in `year` when `addedAt` is present, else include all)
  const allMemes = Array.isArray(memesIndex?.memes) ? memesIndex.memes : [];
  const yearMemes = allMemes.filter(meme => {
    if (!meme?.addedAt) return true;
    return getLocalDateTime(meme.addedAt).date.startsWith(`${year}-`);
  });
  const memesByUser = {};
  let topServerMeme = null;
  for (const meme of yearMemes) {
    const votes = Object.values(meme.votes ?? {});
    const up = votes.filter(v => v === 1).length;
    const rating = up - (votes.length - up);
    if (!topServerMeme || rating > topServerMeme.rating) {
      topServerMeme = { name: meme.name, addedBy: meme.addedBy, rating, up };
    }
    if (meme.addedBy) {
      const u = memesByUser[meme.addedBy] ??= { count: 0, upvotes: 0, rating: 0, topMeme: null };
      u.count += 1;
      u.upvotes += up;
      u.rating += rating;
      if (!u.topMeme || rating > u.topMeme.rating) {
        u.topMeme = { name: meme.name, rating };
      }
    }
  }

  return {
    year,
    lockedAt: now().toISOString(),
    chat,
    goon: goonUsers,
    furPoints: { balances, titles },
    furdle: furdleStats,
    wordle: wordlePlayers,
    trivia: triviaScores,
    counting,
    quotes: { total: quoteCount },
    casino: casinoUsers,
    commands: { total: totalCommands, byKey: commands },
    memes: { total: yearMemes.length, topMeme: topServerMeme, byUser: memesByUser },
  };
}

// Builds the Spotify-Wrapped-style personal slide deck for `user`.
export function buildPersonalSlides(snapshot, user) {
  const userId = user.id;
  const displayName = user.displayName ?? user.username ?? user.tag ?? userId;
  const year = snapshot.year;

  const sortedChatters = topEntries(snapshot.chat.users, Infinity, u => u.count ?? 0);
  const userChat = snapshot.chat.users[userId] ?? { count: 0, hours: Array(24).fill(0) };
  const messages = userChat.count ?? 0;
  const messageRank = rankPosition(sortedChatters, userId);
  const messageShare = snapshot.chat.total > 0 ? ((messages / snapshot.chat.total) * 100).toFixed(1) : '0.0';
  const peakHour = busiestHour(userChat.hours ?? Array(24).fill(0));

  const sortedGooners = topEntries(snapshot.goon, Infinity, g => g.count ?? 0);
  const goon = snapshot.goon[userId] ?? null;
  const goonRankPos = rankPosition(sortedGooners, userId);

  const sortedBalances = topEntries(snapshot.furPoints.balances, Infinity);
  const fpBalance = snapshot.furPoints.balances[userId] ?? 0;
  const fpRank = rankPosition(sortedBalances, userId);
  const title = snapshot.furPoints.titles[userId] ?? null;

  const furdle = snapshot.furdle[userId] ?? null;
  const wordle = snapshot.wordle[userId] ?? null;
  const trivia = snapshot.trivia[userId] ?? null;
  const counted = snapshot.counting.counted[userId] ?? 0;
  const ruined = snapshot.counting.ruined[userId] ?? 0;
  const casino = snapshot.casino[userId] ?? null;
  const memes = snapshot.memes.byUser[userId] ?? null;

  const usedCommands = Object.entries(snapshot.commands.byKey)
    .filter(([, entry]) => entry.users?.includes(userId))
    .sort(([, a], [, b]) => b.total - a.total)
    .slice(0, 5)
    .map(([key]) => `\`/${key}\``);

  const archetype = pickArchetype({
    messages,
    messageRank,
    peakHour,
    goon,
    furdle,
    wordle,
    trivia,
    furPoints: { balance: fpBalance },
    memesAdded: memes?.count ?? 0,
    countingRuined: ruined,
  });

  const slides = [];

  // Slide 1: Intro & Archetype
  slides.push(new EmbedBuilder()
    .setColor(SLIDE_COLORS[0])
    .setTitle(`🎁 ${displayName}'s ${year} Wrapped`)
    .setDescription([
      `Welcome to your **${year} Discord Wrapped**!`,
      '',
      `### ${archetype.title}`,
      `*${archetype.blurb}*`,
      '',
      `Here's a quick teaser before we dive in:`,
      `• **${messages.toLocaleString('en-US')}** messages sent${messageRank ? ` (**#${messageRank}** on the server)` : ''}`,
      `• **${fpBalance.toLocaleString('en-US')}** Fur Points 🐾${title ? ` · Title: *${title}*` : ''}`,
      goon ? `• **${goon.count}** goons · ${goon.rank.emoji} **${goon.rank.label}**` : '• **0** goons logged',
      '',
      'Click **Next ▶️** to flip through your year!',
    ].join('\n')));

  // Slide 2: Chatting Vibe
  slides.push(new EmbedBuilder()
    .setColor(SLIDE_COLORS[1])
    .setTitle(`💬 Your ${year} Chatting Vibe`)
    .setDescription([
      messages > 0
        ? `You dropped **${messages.toLocaleString('en-US')}** messages — **${messageShare}%** of the entire server's chatter!`
        : 'You kept it super quiet in chat this year.',
      messageRank ? `Server Chatter Rank: **#${messageRank}** out of **${sortedChatters.length}** active members.` : '',
      '',
      `Vibe: **${timeOfDayVibe(peakHour)}**`,
      peakHour !== null ? `Most active hour: **${hourRange(peakHour)}**` : '',
      messages > 0 ? hourChart(userChat.hours) : '',
    ].filter(Boolean).join('\n')));

  // Slide 3: Goon Season
  slides.push(new EmbedBuilder()
    .setColor(goon?.rank?.color ?? SLIDE_COLORS[2])
    .setTitle(`🏆 Your ${year} Goon Season`)
    .setDescription(goon
      ? [
        `Season Rank: **${goon.rank.fullLabel}**`,
        `Final ELO: **${goon.elo}**`,
        `Total Goons: **${goon.count}**${goonRankPos ? ` (**#${goonRankPos}** of ${sortedGooners.length})` : ''}`,
        `Consistency: **${goon.consistency}%** across **${goon.activeDays}** active day${goon.activeDays === 1 ? '' : 's'}`,
        `Longest Streak: **${goon.bestStreak} day${goon.bestStreak === 1 ? '' : 's'}** 🔥`,
      ].join('\n')
      : `You stayed **Unranked** in ${year} with **0** goons. Fresh season starts now!`));

  // Slide 4: Puzzles & Brains
  const puzzleLines = [];
  if (furdle?.played) {
    const winRate = Math.round((furdle.won / furdle.played) * 100);
    const avg = furdle.won > 0 ? (furdle.totalGuesses / furdle.won).toFixed(2) : '—';
    puzzleLines.push(`**🐾 Furdle:** ${furdle.won}/${furdle.played} wins (${winRate}%) · avg ${avg} guesses · best streak ${furdle.maxStreak}d`);
  }
  if (wordle?.games) {
    const avg = wordle.averageGuesses !== null ? wordle.averageGuesses.toFixed(2) : '—';
    puzzleLines.push(`**🟩 Wordle:** ${wordle.wins}/${wordle.games} wins (${wordle.winRate}%) · avg ${avg} guesses · best streak ${wordle.bestStreak}d`);
  }
  if (trivia?.answered) {
    const acc = Math.round((trivia.correct / trivia.answered) * 100);
    puzzleLines.push(`**🧠 Trivia:** ${trivia.correct}/${trivia.answered} right (${acc}%) · **${trivia.points}** pts · best streak ${trivia.bestStreak}`);
  }
  slides.push(new EmbedBuilder()
    .setColor(SLIDE_COLORS[3])
    .setTitle(`🧩 Puzzles & Brains (${year})`)
    .setDescription(puzzleLines.length
      ? puzzleLines.join('\n\n')
      : 'No Furdle, Wordle, or Trivia games recorded for you this year — plenty of puzzles waiting next year!'));

  // Slide 5: Economy, Counting & Casino
  const econLines = [
    `🐾 **Fur Points:** **${fpBalance.toLocaleString('en-US')}**${fpRank ? ` (**#${fpRank}** richest on the server)` : ''}`,
    title ? `🏷️ **Shop Title:** *${title}*` : null,
    counted > 0 || ruined > 0
      ? `🔢 **#counting:** **${counted}** valid count${counted === 1 ? '' : 's'} · ruined **${ruined}** streak${ruined === 1 ? '' : 's'}${ruined > 0 ? ' 💀' : ' ✨'}`
      : null,
    casino?.win ? `🎰 **Biggest Casino Win:** +**${casino.win.points}** pts (${casino.win.game})` : null,
    casino?.loss ? `💸 **Biggest Casino Loss:** -**${casino.loss.points}** pts (${casino.loss.game})` : null,
    casino?.worstStreak >= 3 ? `🥶 **Worst Losing Streak:** **${casino.worstStreak}** in a row` : null,
  ].filter(Boolean);
  slides.push(new EmbedBuilder()
    .setColor(SLIDE_COLORS[4])
    .setTitle(`🎰 Economy & Shenanigans (${year})`)
    .setDescription(econLines.join('\n')));

  // Slide 6: Memes & Commands
  const cultureLines = [];
  if (memes) {
    cultureLines.push(
      `🎭 **Memes Added:** **${memes.count}** (${memes.upvotes} upvotes, net rating **${memes.rating >= 0 ? `+${memes.rating}` : memes.rating}**)`,
      memes.topMeme ? `⭐ **Your Top Meme:** \`${memes.topMeme.name}\` (rating ${memes.topMeme.rating >= 0 ? `+${memes.topMeme.rating}` : memes.topMeme.rating})` : null,
    );
  } else {
    cultureLines.push('🎭 **Memes Added:** 0 this year.');
  }
  if (usedCommands.length) {
    cultureLines.push('', `⌨️ **Commands You Used:** ${usedCommands.join(', ')}`);
  }
  slides.push(new EmbedBuilder()
    .setColor(SLIDE_COLORS[5])
    .setTitle(`🔥 Memes & Commands (${year})`)
    .setDescription(cultureLines.filter(v => v !== null).join('\n')));

  // Slide 7: Shareable Summary Card
  const summaryEmbed = new EmbedBuilder()
    .setColor(SLIDE_COLORS[6])
    .setTitle(`✨ ${displayName}'s ${year} Wrapped Summary`)
    .setDescription(`**${archetype.title}** — *${archetype.blurb}*`)
    .addFields(
      { name: '💬 Messages', value: `**${messages.toLocaleString('en-US')}**${messageRank ? ` (#${messageRank})` : ''}\n${timeOfDayVibe(peakHour)}`, inline: true },
      { name: '🏆 Goon Rank', value: goon ? `${goon.rank.emoji} **${goon.rank.label}**\n${goon.count} goons · ${goon.elo} ELO` : '❔ Unranked\n0 goons', inline: true },
      { name: '🐾 Fur Points', value: `**${fpBalance.toLocaleString('en-US')}**${fpRank ? ` (#${fpRank})` : ''}${title ? `\n*${title}*` : ''}`, inline: true },
      { name: '🧩 Puzzles', value: `Furdle: **${furdle?.won ?? 0}** · Wordle: **${wordle?.wins ?? 0}** · Trivia: **${trivia?.correct ?? 0}**`, inline: true },
      { name: '🔢 Counting', value: `**${counted}** counted · **${ruined}** ruined`, inline: true },
      { name: '🎭 Memes', value: `**${memes?.count ?? 0}** added${memes?.topMeme ? ` (top: \`${memes.topMeme.name}\`)` : ''}`, inline: true },
    )
    .setFooter({ text: `Locked snapshot for ${year} · Use /wrapped to see yours!` });
  slides.push(summaryEmbed);

  slides.forEach((embed, index) => {
    if (index < slides.length - 1) {
      embed.setFooter({ text: `Slide ${index + 1} / ${slides.length} · ${year} Wrapped (locked snapshot)` });
    }
  });

  return { slides, summaryEmbed };
}

// Builds the Server-wide Spotify-Wrapped-style slide deck.
export function buildServerSlides(snapshot) {
  const year = snapshot.year;
  const sortedChatters = topEntries(snapshot.chat.users, 5, u => u.count ?? 0);
  const topChannels = topEntries(snapshot.chat.channels, 3);
  const peakHour = busiestHour(snapshot.chat.hours);
  const busiestDayIndex = snapshot.chat.weekdays.indexOf(Math.max(...snapshot.chat.weekdays));
  const busiestDay = Math.max(...snapshot.chat.weekdays) > 0 ? WEEKDAYS[busiestDayIndex] : null;

  const topGooners = topEntries(snapshot.goon, 5, g => g.count ?? 0);
  const totalGoons = Object.values(snapshot.goon).reduce((sum, g) => sum + (g.count ?? 0), 0);

  const topCommands = Object.entries(snapshot.commands.byKey)
    .sort(([, a], [, b]) => b.total - a.total)
    .slice(0, 5);

  const topRichest = topEntries(snapshot.furPoints.balances, 5);
  const topFurdle = topEntries(snapshot.furdle, 1, s => s.won ?? 0)[0];
  const topWordle = topEntries(snapshot.wordle, 1, s => s.wins ?? 0)[0];
  const topTrivia = topEntries(snapshot.trivia, 1, s => s.points ?? 0)[0];
  const topRuiner = topEntries(snapshot.counting.ruined, 1)[0];

  const slides = [
    // Slide 1: Server Overview
    new EmbedBuilder()
      .setColor(SLIDE_COLORS[0])
      .setTitle(`🎉 Server ${year} Wrapped`)
      .setDescription([
        `What a year! Here's how the server showed up in **${year}**:`,
        '',
        `💬 **${snapshot.chat.total.toLocaleString('en-US')}** messages from **${Object.keys(snapshot.chat.users).length}** chatters`,
        busiestDay ? `📅 Busiest day of the week: **${busiestDay}**` : null,
        peakHour !== null ? `⏰ Peak hour: **${hourRange(peakHour)}**` : null,
        topChannels.length ? `📌 Top channels: ${topChannels.map(([id, c]) => `<#${id}> (${c})`).join(', ')}` : null,
        snapshot.chat.total > 0 ? hourChart(snapshot.chat.hours) : null,
      ].filter(Boolean).join('\n')),

    // Slide 2: Top Chatters & Commands
    new EmbedBuilder()
      .setColor(SLIDE_COLORS[1])
      .setTitle(`💬 Top Chatters & Commands (${year})`)
      .addFields(
        {
          name: 'Top 5 Chatters',
          value: sortedChatters.length
            ? sortedChatters.map(([id, c], i) => `${i + 1}. <@${id}> — **${c.toLocaleString('en-US')}**`).join('\n')
            : 'No messages recorded.',
        },
        {
          name: `Top Slash Commands (${snapshot.commands.total.toLocaleString('en-US')} total)`,
          value: topCommands.length
            ? topCommands.map(([key, e], i) => `${i + 1}. \`/${key}\` — **${e.total}**`).join('\n')
            : 'No command usage recorded.',
        },
      ),

    // Slide 3: Goon Hall of Fame
    new EmbedBuilder()
      .setColor(SLIDE_COLORS[2])
      .setTitle(`🏆 ${year} Goon Hall of Fame`)
      .setDescription([
        `Total goons across the server: **${totalGoons.toLocaleString('en-US')}**`,
        '',
        topGooners.length
          ? topGooners.map(([id, count], i) => {
            const g = snapshot.goon[id];
            const medal = ['👑', '🥈', '🥉'][i] ?? `${i + 1}.`;
            return `${medal} <@${id}> — **${count}** · ${g.rank.emoji} ${g.rank.label}`;
          }).join('\n')
          : 'No goons recorded this year.',
      ].join('\n')),

    // Slide 4: Puzzles & Counting
    new EmbedBuilder()
      .setColor(SLIDE_COLORS[3])
      .setTitle(`🧩 Puzzle Masters & Counting (${year})`)
      .setDescription([
        topFurdle ? `🐾 **Top Furdle Solver:** <@${topFurdle[0]}> (**${topFurdle[1]}** wins)` : '🐾 **Furdle:** No solves recorded.',
        topWordle ? `🟩 **Top Wordle Player:** <@${topWordle[0]}> (**${topWordle[1]}** wins)` : '🟩 **Wordle:** No solves recorded.',
        topTrivia ? `🧠 **Trivia Champion:** <@${topTrivia[0]}> (**${topTrivia[1]}** pts)` : '🧠 **Trivia:** No points recorded.',
        `🔢 **#counting Record:** **${snapshot.counting.highScore}**${topRuiner ? ` · Top streak-ruiner: <@${topRuiner[0]}> (**${topRuiner[1]}** 💀)` : ''}`,
      ].join('\n')),

    // Slide 5: Economy, Memes & Quotes
    new EmbedBuilder()
      .setColor(SLIDE_COLORS[4])
      .setTitle(`🐾 Economy, Memes & Quotes (${year})`)
      .addFields(
        {
          name: '💰 Richest Fur Point Holders',
          value: topRichest.length
            ? topRichest.map(([id, pts], i) => `${i + 1}. <@${id}> — **${pts.toLocaleString('en-US')}** 🐾`).join('\n')
            : 'No Fur Points yet.',
        },
        {
          name: '🔥 Server Culture',
          value: [
            `🔥 **${snapshot.quotes.total}** quotes immortalized on the quote board`,
            `🎭 **${snapshot.memes.total}** memes added in ${year}`,
            snapshot.memes.topMeme
              ? `⭐ **Meme of the Year:** \`${snapshot.memes.topMeme.name}\` by <@${snapshot.memes.topMeme.addedBy}> (rating ${snapshot.memes.topMeme.rating >= 0 ? `+${snapshot.memes.topMeme.rating}` : snapshot.memes.topMeme.rating})`
              : null,
          ].filter(Boolean).join('\n'),
        },
      ),
  ];

  slides.forEach((embed, index) => {
    embed.setFooter({ text: `Slide ${index + 1} / ${slides.length} · Server ${year} Wrapped (locked snapshot)` });
  });

  return { slides, summaryEmbed: slides[0] };
}
