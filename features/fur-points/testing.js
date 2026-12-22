// Shared by the game tests: Fur Points in a temporary file and fake Discord interactions.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFurPointsFeature } from './index.js';

export const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

export async function createTestPoints(balances) {
  const dir = mkdtempSync(join(tmpdir(), 'game-'));
  const furPoints = await createFurPointsFeature({}, { statePath: join(dir, 'fur.json') });
  for (const [userId, amount] of Object.entries(balances)) await furPoints.add(userId, amount);
  return { furPoints, dir };
}

// `sent` collects every payload the bot shows, in order.
export function createTestPlayer(feature) {
  const sent = [];
  const record = async payload => { sent.push(payload); return { id: 'message' }; };
  const base = userId => ({
    user: { id: userId }, channelId: 'c',
    reply: record, update: record, editReply: record, followUp: record, deferUpdate: async () => {}, deferReply: async () => {},
  });
  const option = options => name => options[name] ?? null;
  return {
    sent,
    async command(commandName, options = {}, userId = 'a', extra = {}) {
      const get = option(options);
      await feature.handleInteraction({
        ...base(userId), isChatInputCommand: () => true, commandName,
        options: { getInteger: get, getNumber: get, getString: get, getUser: get, getMember: get, getSubcommand: () => options.subcommand },
        ...extra,
      });
      return sent.at(-1);
    },
    async press(customId, userId = 'a') {
      await feature.handleInteraction({
        ...base(userId), isButton: () => true, customId,
        showModal: async modal => { sent.push(modal.toJSON()); },
      });
      return sent.at(-1);
    },
    async submit(customId, value, userId = 'a') {
      await feature.handleInteraction({
        ...base(userId), isModalSubmit: () => true, customId, fields: { getTextInputValue: () => value },
      });
      return sent.at(-1);
    },
  };
}

export const description = payload => payload.embeds[0].data.description;

// Every button of a message as plain data.
export const buttons = payload => (payload.components ?? []).flatMap(row => row.components.map(button => button.data));
