import { AuditLogEvent, EmbedBuilder } from 'discord.js';
import { CHANNELS } from '../../lib/config.js';
import { findFeatureChannel } from '../../lib/find-channel.js';

// Audit log entries can show up a moment after the member is gone, so look a few times.
const AUDIT_LOOKUP_DELAYS_MS = [1_500, 3_000, 5_000];
// A kick or ban entry must be this recent to belong to this leave.
const AUDIT_MATCH_WINDOW_MS = 30_000;
const WELCOME_CHANNEL_NAME = /^(welcome|v[ií]tej(te)?|uv[ií]t[aá]n[ií])/i;
const COLORS = { left: 0x95a5a6, kicked: 0xf5a623, banned: 0xd0021b };

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function displayName(member) {
  const user = member.user ?? {};
  return member.displayName ?? user.globalName ?? user.username ?? member.id;
}

function userName(member) {
  const user = member.user ?? {};
  if (user.tag && !user.tag.endsWith('#0')) return user.tag;
  return user.username ? `@${user.username}` : member.id;
}

// Finds a recent kick or ban of userId in the audit log. Returns { type, executor, reason } or null.
export async function findRemoval(guild, userId, { now = () => Date.now() } = {}) {
  const lookups = [
    { type: 'banned', event: AuditLogEvent.MemberBanAdd },
    { type: 'kicked', event: AuditLogEvent.MemberKick },
  ];
  for (const { type, event } of lookups) {
    const logs = await guild.fetchAuditLogs({ type: event, limit: 5 });
    const entry = [...logs.entries.values()].find(item => (
      item.targetId === userId && now() - item.createdTimestamp < AUDIT_MATCH_WINDOW_MS
    ));
    if (entry) return { type, executor: entry.executor ?? null, executorId: entry.executorId ?? entry.executor?.id ?? null, reason: entry.reason ?? null };
  }
  return null;
}

export function buildLeaveMessage(member, removal, { now = Date.now() } = {}) {
  const type = removal?.type ?? 'left';
  const name = displayName(member);
  const title = {
    left: `👋 ${name} left the server`,
    kicked: `👢 ${name} was kicked`,
    banned: `🔨 ${name} was banned`,
  }[type];
  const lines = [`<@${member.id}> · ${userName(member)} · \`${member.id}\``];
  if (removal) {
    lines.push(`**By:** ${removal.executorId ? `<@${removal.executorId}>` : 'unknown'}`);
    // The bot's own /kick and /ban put "moderator: reason" in the audit log.
    lines.push(`**Reason:** ${removal.reason || 'no reason given'}`);
  }
  if (member.joinedTimestamp) {
    const days = Math.floor((now - member.joinedTimestamp) / 86_400_000);
    lines.push(`Joined <t:${Math.floor(member.joinedTimestamp / 1000)}:D> (${days === 1 ? '1 day' : `${days} days`} ago)`);
  }
  const embed = new EmbedBuilder()
    .setColor(COLORS[type])
    .setTitle(title)
    .setDescription(lines.join('\n'))
    .setThumbnail(member.user?.displayAvatarURL?.() ?? null)
    .setFooter({ text: `Members now: ${member.guild.memberCount}` })
    .setTimestamp(now);
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

export function createMemberLeavesFeature(client, {
  // Empty posts where welcome cards go.
  channelId = CHANNELS.memberLeaves || CHANNELS.welcome,
  lookupDelaysMs = AUDIT_LOOKUP_DELAYS_MS,
  now = () => Date.now(),
} = {}) {
  let auditWarningShown = false;

  async function leaveChannel(guild) {
    if (channelId) return findFeatureChannel(guild, channelId, WELCOME_CHANNEL_NAME);
    return guild.systemChannel ?? findFeatureChannel(guild, '', WELCOME_CHANNEL_NAME);
  }

  async function lookUpRemoval(guild, userId) {
    for (const delay of lookupDelaysMs) {
      await sleep(delay);
      try {
        const removal = await findRemoval(guild, userId, { now });
        if (removal) return removal;
      } catch (error) {
        if (!auditWarningShown) {
          auditWarningShown = true;
          console.error('Member leaves: could not read the audit log, so kicks and bans show as leaves. Give the bot the View Audit Log permission.', error.message);
        }
        return null;
      }
    }
    return null;
  }

  async function handleMemberRemove(member) {
    if (member.user?.bot) return;
    try {
      const removal = await lookUpRemoval(member.guild, member.id);
      const channel = await leaveChannel(member.guild);
      if (!channel) {
        console.error('Member leaves: no CHANNELS.memberLeaves, CHANNELS.welcome, system channel or channel named welcome.');
        return;
      }
      await channel.send(buildLeaveMessage(member, removal, { now: now() }));
      console.log(`${userName(member)} [${member.id}] ${removal?.type ?? 'left'}.`);
    } catch (error) {
      console.error('Failed to post a member leave message:', error);
    }
  }

  return {
    handleMemberRemove: member => void handleMemberRemove(member),
  };
}
