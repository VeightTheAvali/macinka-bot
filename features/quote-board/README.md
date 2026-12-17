# Quote board

- A message is quoted to #citaty (or `CHANNELS.quotes`) once at least `QUOTE_STAR_COUNT` people other than its author react with 🔥 or an emoji listed in `QUOTE_EMOJI`. People are counted once across all quote emoji.
- Only plain text from people is quoted: no attachments, embeds, stickers, polls or media links, no bot or system messages, nothing from the excluded category or the quotes channel itself.
- The quote embed shows the author's server nickname and avatar, the message it replied to, the source channel and a jump link. The header and color grow with the count: 🔥 below 5, ❤️‍🔥 from 5, 🌋 from 10.
- The bot reacts 📌 on the original message when it is quoted.
- Quotes stay on the board if reactions drop later; only the count updates. Deleting the quote from #citaty lets it be quoted again.
