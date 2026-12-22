import { ActionRowBuilder, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { FUR_POINTS_MAX_BET } from '../../lib/config.js';

const FIELD = 'bet';

// A popup that asks how many points to bet, for games people join with a button.
export function betModal(customId, title) {
  return new ModalBuilder().setCustomId(customId).setTitle(title).addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId(FIELD)
      .setLabel(`Fur Points to bet (1 to ${FUR_POINTS_MAX_BET})`)
      .setStyle(TextInputStyle.Short)
      .setMaxLength(10)
      .setRequired(true)),
  );
}

// The bet typed into the popup, or null after telling the member it isn't one.
export async function readBetModal(interaction) {
  const text = interaction.fields.getTextInputValue(FIELD).trim();
  const bet = /^\d+$/.test(text) ? Number(text) : 0;
  if (bet >= 1 && bet <= FUR_POINTS_MAX_BET) return bet;
  await interaction.reply({
    content: `The bet has to be a whole number from 1 to ${FUR_POINTS_MAX_BET}.`,
    flags: MessageFlags.Ephemeral,
  });
  return null;
}
