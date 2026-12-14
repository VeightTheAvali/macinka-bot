# Discord bot

A Node.js Discord bot with scheduled weather updates, a daily city spotlight, Wordle statistics, and process memory reporting. Its channel IDs and role name are configured in `lib/config.js`; update them to match the Discord server where the bot will run. The project currently uses one shared set of channel IDs, rather than separate per-server settings.

## Features

- **Weather:** Posts a daily forecast as an embed and updates that message hourly with current conditions. Locations are listed in `features/weather/cities.json`; each forecast includes temperature, feels-like temperature, humidity, wind, today's high and low, conditions, precipitation chance, UV index, sunrise, and sunset.
- **City of the Day:** Selects a populated place from a GeoNames-backed dataset and posts a Wikipedia summary with source attribution.
- **Wordle stats:** Reads daily result summaries, maintains a pinned statistics board, and provides `/mystats` and `/devstats`.
- **Goon counter:** `/goon use` increments your persistent personal count and records a UTC timestamp for each use. Members with **Manage Messages** can use `/goon reset`, `/goon decrease`, `/goon increase`, and `/goon set` to change another member's count; these adjustments do not add usage timestamps. `/leaderboard` displays the top ten counts, and the current #1 receives the configured top-gooner role.
- **Help:** `/help` shows the available bot commands in a private reply.
- **Furdle:** Wordle with fursuiter names. Every day has one name, the same for everyone, picked from `features/furdle/names.json` and never the same as the day before. The date, the name and every player's guesses are saved in `.furdle-daily.json`, so a restart changes nothing. `/furdle start` opens (or continues) today's game, `/furdle guess` checks a guess (6 tries, same length as the name) and `/furdle giveup` reveals it; each player gets one game per day. The board and a QWERTY keyboard showing which letters are left are private to each player; the finished result grid is posted publicly without the name. Anyone can add names with `/furdle add names:Rexy, Nova`, or run `/furdle add` with no names and reply to the bot's message with a `.txt` file (one name per line). Duplicates are skipped, ignoring case, spaces and symbols. Every add records the previous list, who added names, when, and which names were added; the latest 20 snapshots are kept in `.furdle-name-history.json`. Moderators with **Manage Messages** can use `/furdle snapshot save`, `/furdle snapshot list`, and `/furdle snapshot restore id:<id>`; restoring also saves the current list for rollback. Direct edits to `names.json` are not recorded in this history. Names may contain spaces and `_ / . ' -`, which are ignored when guessing (`Nyx_Bikerfox` is guessed as `NYXBIKERFOX`); each needs 2-16 letters or digits. New names apply to the next game without a restart.
- **X posts:** Polls FxEmbed's no-key profile timeline API for accounts in `features/twitter/accounts.json` and posts new links with `fixupx.com` previews. This third-party service may be rate-limited or unavailable.
- **File converter:** `/convert file` converts an attachment to another format: video (mp4, webm, mov, mkv, avi), audio (mp3, wav, ogg, flac, m4a, opus; audio can also be pulled out of a video), images (png, jpg, webp, bmp, tiff, ico) and GIF (from a video's first 15 seconds, or from an image). Converting a video or GIF to an image uses its first frame; GIFs can also become videos or animated WebP. `/convert gif` turns up to 10 images into an animated GIF, with optional `seconds` per image and maximum `size`. Files up to 50 MB are accepted; the result must fit the server's upload limit (10 MB without boosts). Conversions run one at a time using ffmpeg from the `ffmpeg-static` package (installed by `npm install`); set `FFMPEG_PATH` in `.env` to use another ffmpeg.
- **Fortune cookie:** `/cookie` opens a fortune cookie: a random fortune from `features/cookie/fortunes.json` plus six lucky numbers. The same fortune doesn't come back until 30 others were drawn. Add or edit fortunes in the JSON array; changes apply without a restart.
- **Currency exchange:** `/currency amount:100 from:EUR to:CZK` converts money between about 30 currencies using the European Central Bank reference rates from the free [Frankfurter](https://frankfurter.dev) API (no key needed; rates update once per working day and are cached for an hour). Both currency fields suggest matches as you type and also accept symbols and names such as `€`, `Kč` or `dollar`.
- **Reminders:** `/remind me` sends you a DM (or pings you in the channel if your DMs are closed) and `/remind channel` posts in a channel (the current one by default) about a task, event or deadline. `when` accepts `10m`, `in 2 hours 30 min`, `18:30`, `6pm`, `tomorrow 9:00`, `friday 17:00`, `24.12. 18:00`, `24.12.2026` or `2027-01-05 8:00` (times in `WEATHER_TIMEZONE`, date without a time means 9:00), up to a year ahead, and `repeat` can be every day or every week. `/remind list` shows your reminders and `/remind cancel` removes one (members with Manage Messages can cancel anyone's). Each member can have 25. Reminders are saved in `.reminders.json`, so they survive restarts; ones that came due while the bot was offline are sent on startup and marked late.
- **Moderation:** `/ban` (optionally deleting the last hour, day or week of messages), `/unban` (by user ID), `/kick`, `/timeout` (e.g. `10m`, `2h30m`, `1d`, up to 28 days) and `/untimeout`, `/warn`, `/warnings` and `/unwarn` (warnings are saved in `.moderation-warnings.json` and sent to the member by DM), `/purge` (bulk delete up to 100 recent messages, optionally only from one member; pinned messages and messages older than 14 days are kept), `/slowmode` and `/lock` / `/unlock` (stop `@everyone` from sending messages in a channel). Each command is only visible to members with the matching Discord permission (Ban Members, Kick Members, Timeout Members, Manage Messages or Manage Channels; server admins can change this under Server Settings > Integrations). Moderators can't act on members whose highest role is as high as theirs, and the bot's own role must be above the member's. Banned, kicked, timed-out and warned members get a DM with the reason. Every action is posted to the mod log channel (`CHANNELS.modLog`, or the first channel named like `mod-log`), and the reason also goes to Discord's audit log. Replies are private to the moderator.
- **Server stats:** Counts every message people send in the server (not bots), by member, hour, weekday and channel, plus a daily total for the last 30 days. `/stats server` shows who talks most, the busiest hours as a chart, the busiest weekdays, the last 7 days and the top channels; `/stats user` shows one member's count, rank and most active hours. Counting starts when the feature is first run; older messages are not read. Hours use `WEATHER_TIMEZONE`.
- **Quote board:** React with 🔥 at least three times to a plain text message and the bot saves it to the quotes channel (`CHANNELS.quotes`, or the first channel named `citaty`). The author's own reactions and bot reactions don't count. `QUOTE_STAR_COUNT` (default `3`, minimum `3`) sets the threshold. Messages in category `1552611277946495117` and messages with attachments, embeds, stickers, polls or media links are ignored. Later reactions (and removed ones) update the count on the saved quote; each message is saved once.
- **Counting:** In the counting channel (`CHANNELS.counting`, or the first channel named `counting` or `pocitani`) members count up together: each message that starts with a number must be the next one, and nobody may count twice in a row. Correct counts get ✅ (💯 every hundred, 🏆 for a new record every tenth number); a wrong number or a double turn gets ❌, a random roast from `features/counting/roasts.json` (or `roasts-double.json`) and resets the count to 0. Messages without a number at the start are ignored. `/counting` shows the current number, the record, the top counters and the hall of shame. Roasts can be edited without a restart.
- **Welcome cards:** When someone joins, the bot posts a picture card with their avatar, name and member number (`VÍTEJ / WELCOME`, `Member #N of <server>`) and pings them. It posts in `CHANNELS.welcome`, or the server's system channel (Server Settings > Overview), or the first channel named like `welcome` or `vitejte`. The card is drawn with `@napi-rs/canvas` (installed by `npm install`); without it the bot posts a plain embed instead. Members with Manage Server can try it with `/welcome preview`.
- **Hangman:** `/hangman start` picks a random Czech (default) or English word from `features/hangman/words-cs.json` / `words-en.json` and starts a game in that channel; one game per channel. Anyone can `/hangman guess` a letter or the whole word, and six wrong guesses lose. Accents are ignored, so guessing `c` also reveals `č`. `/hangman stop` gives up and shows the word. Games live in memory and end on restart; word lists can be edited without a restart.
- **Daily trivia:** Every day at `TRIVIA_POST_TIME` (default `12:00`, in `WEATHER_TIMEZONE`) the bot posts a multiple-choice question with four answer buttons in the trivia channel (`CHANNELS.trivia`, or the first channel named `trivia` or `kviz`, else the Wordle stats channel). Questions come from the free [Open Trivia DB](https://opentdb.com) (English, no key needed); if it can't be reached, one from `features/trivia/questions.json` is used. Everyone gets one try; a right answer earns 1, 2 or 3 points by difficulty, plus 1 for the first right answer, and right answers on consecutive days build a streak. Replies are private, and the next day's post reveals the answer and who got it first. `/trivia today` shows the question privately, `/trivia leaderboard` the top ten, and members with Manage Messages can post a fresh question right away with `/trivia new`.
- **Duels:** `/duel opponent:@someone` challenges a member to rock paper scissors (default) or a coin flip, with an optional `bet` of goon points. Both players need enough points. The opponent accepts or declines with buttons; in rock paper scissors both pick secretly with buttons and the moves are revealed together (a tie moves nothing). The loser pays the bet to the winner from their goon count, and the top-gooner role follows the new leader. Challenges and picks expire after 2 minutes.
- **GitHub updates:** Posts GitHub pushes to the bot-updates channel: who pushed, the branch, and each new commit (with its author when someone else wrote it). The bot remembers the latest commit of every branch in `.github-updates-state.json`. It checks once at startup, then checks only when a signed GitHub `push` webhook arrives; there is no scheduled polling fallback. Force pushes are marked, new branches show their own commits and deleted branches are ignored. Requires `GITHUB_TOKEN` and `GITHUB_WEBHOOK_SECRET` in `.env`. Configure a webhook in the repository's **Settings > Webhooks** with content type `application/json`, the `push` event, the same secret, and a publicly reachable HTTPS payload URL ending in `/github-webhook` (the bot listens on `PORT`, default `3000`). On first run it only records the current branches, so old pushes are not reposted.
- **Admin alerts:** Sends bot errors and RAM usage reports to `CHANNELS.adminAlerts`; normal logs and other bot messages are not sent there. RAM is reported at startup, then only when RSS or heap changes by at least 25 MB (`MEMORY_ALERT_MB`), checked every five minutes.
- **Bot status:** Keeps a status message at the bottom of the configured status channel, reposting it after new messages. It updates when the bot starts and when it shuts down using `stop.bat`; on the next startup it reports the duration of a graceful or unexpected outage.
- **Health endpoint:** Serves a health response at `/` on port `3000` by default.

## Setup

1. Install Node.js 18 or newer.
2. Set `DISCORD_TOKEN` in a local `.env` file.
3. Set the channel IDs and developer role name in `lib/config.js` for your deployment.
4. Invite the bot to the server with the permissions and intent described below.
5. Run `npm install`, then `npm start`.

Run `stop.bat` from the project folder to post the offline status and shut down the running bot cleanly. If the bot crashes or the machine loses power, the status message cannot be updated while the bot is offline; the next startup reports an estimated outage based on the last heartbeat.

Add X usernames without `@` to `features/twitter/accounts.json`, for example `["NASA", "xdevelopers"]`. On first run the bot records the latest post for each account without backfilling older posts; later posts are checked every three minutes. This no-key FxEmbed API is operated by a third party and may stop working or change its limits.

The weather and City of the Day posts run at 08:00 in the `Europe/Prague` timezone by default. Set `WEATHER_POST_TIME` (`HH:MM`) and `WEATHER_TIMEZONE` in `.env` to change the schedule. If the bot starts after the scheduled time, it posts that day's messages on startup.

Optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `WEATHER_POST_TIME` | `08:00` | Daily post time in 24-hour `HH:MM` format |
| `WEATHER_TIMEZONE` | `Europe/Prague` | Timezone used for daily schedules and Wordle dates |
| `TRIVIA_POST_TIME` | `12:00` | Daily trivia question time in 24-hour `HH:MM` format |
| `PORT` | `3000` | Port for the health endpoint |
| `MEMORY_ALERT_MB` | `25` | How many MB memory must change before it is posted to Discord again |
| `QUOTE_STAR_COUNT` | `3` | Minimum number of 🔥 reactions required to save a message |
| `GITHUB_TOKEN` | - | GitHub token that can read the repo; enables the GitHub updates feature |
| `GITHUB_REPO` | `VeightTheAvali/macinka-bot` | Repo whose pushes are posted |
| `GITHUB_WEBHOOK_SECRET` | - | Required to authenticate `POST /github-webhook` push events |

## Discord configuration

`CHANNELS` in `lib/config.js` maps each feature to a channel. The IDs currently in the file are for this deployment; replace them with channels from your server.

| Config key | Used for |
| --- | --- |
| `weather` | Daily forecast and hourly updates |
| `cityOfDay` | Daily city spotlight |
| `wordleSource` | Wordle result messages |
| `wordleOutput` | Pinned Wordle stats board |
| `twitterOutput` | New X posts converted to `fixupx.com` links |
| `adminAlerts` | Bot errors and RAM usage reports only |
| `botStatus` | Pinned online/offline status and outage reports |
| `botUpdates` | Pushed commits from GitHub (empty = channel named like `bot-updates`) |
| `modLog` | Moderation actions (empty = channel named like `mod-log`; none = no log) |
| `quotes` | Quote board (empty = channel named `citaty`) |
| `counting` | Counting game (empty = channel named `counting` or `pocitani`) |
| `welcome` | Welcome cards (empty = system channel, then a channel named like `welcome`) |
| `trivia` | Daily trivia question |

Enable the **Message Content Intent** so the bot can read Wordle result messages, and the **Server Members Intent** so it can keep the top-gooner role exclusive. The role ID is configured as `ROLE_IDS.topGooner` in `lib/config.js`. Grant the bot **Manage Roles**, and keep its highest role above the top-gooner role in the server hierarchy. Also grant the bot:

- **Source channel:** View Channel and Read Message History.
- **X posts channel:** View Channel and Send Messages.
- **Weather channel:** View Channel, Read Message History, Send Messages, and Embed Links.
- **City of the Day channel:** View Channel, Send Messages, and Embed Links.
- **Admin alerts channel:** View Channel and Send Messages.
- **Bot status channel:** View Channel, Read Message History, and Send Messages.
- **Moderation:** Ban Members, Kick Members, Moderate Members, Manage Messages and Manage Channels (server-wide), View Channel, Send Messages and Embed Links in the mod log channel, and a role above the members it should moderate.
- **Quotes channel (citaty):** View Channel, Send Messages and Embed Links; the bot also needs Read Message History in the channels people quote from.
- **Counting channel:** View Channel, Send Messages, Add Reactions and Read Message History.
- **Welcome channel:** View Channel, Send Messages and Attach Files. Welcome cards need the **Server Members Intent**.
- **Trivia channel:** View Channel, Send Messages, Embed Links and Read Message History (to reveal the answer on yesterday's question).
- **Wordle stats channel:** View Channel, Read Message History, Send Messages, Embed Links, and Manage Messages (to edit and pin the board).

## Data and persistence

The weather message ID is stored in `.weather-message.json` so hourly updates can resume after a restart. The last City of the Day is stored in `.city-of-day-state.json` to avoid duplicate daily posts. Wordle results are cached in `.wordle-stats-cache.json`, so after the initial scan only newer messages are read. Edits and deletions made while the bot is offline are not detected; delete the cache file to trigger a full rescan. The pinned stats board message ID is stored in `.wordle-stats-state.json`. Reminders are stored in `.reminders.json`. Moderation warnings are stored in `.moderation-warnings.json`. Trivia points and today's question are stored in `.trivia-state.json`. The counting score is stored in `.counting-state.json`. Messages already on the quote board are stored in `.quote-board.json`. Server activity counts are stored in `.server-stats.json` (saved once a minute and on shutdown).

Anyone can use `/mystats` to view their own stats and guess chart in a private reply. `/devstats` is limited to members with the configured developer role and shows the saved stats and cache file. The pinned board hides players whose last game was more than seven days ago, while `/mystats` remains available to them. Result lines must include a score (`1/6` through `6/6` or `X/6`) followed by Discord user mentions.

## Project layout

- `app.js`: Discord client, event wiring, and login.
- `features/`: feature implementations (`weather`, `city-of-day`, `wordle`, `twitter`, `goon`, and `help`).
- `lib/`: shared configuration, time, persistence, channel, health-server, and memory-logging helpers.
