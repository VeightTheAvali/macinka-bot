# Macinka Bot

Macinka is a multi-purpose Discord bot for community servers, with games, moderation, reminders, and automatic server updates.

## Commands

| Command | What it does | Who can use it |
| --- | --- | --- |
| `/help` | Lists available commands. | Everyone |
| `/mystats` | Shows your Wordle history and chart. | Everyone |
| `/devstats` | Shows saved Wordle stats and the cache file. | Members with the configured Developer role |
| `/usage` | Shows how often each command and subcommand was used, and by how many people, over the last 7 or 30 days or all time, plus the registered commands nobody used. | Members with the configured Developer role |
| `/status` | Shows uptime, memory, Discord ping, the running git commit and every bot instance online, so a second copy of the bot running by mistake shows up. | Members with the configured Developer role |
| `/update` | Pulls the latest commits for the checked-out branch from GitHub, runs `npm install` when dependencies changed, checks the changed files parse, and restarts the bot. The `restart` option ("Restart with ngrok" or "Restart without ngrok") restarts even with nothing new; with ngrok, the webhook tunnel is restarted too and its new URL is posted. Needs the bot to run through `npm start` (or pm2). | Members with the configured Developer role |
| `/goon use` | Adds one to your Goon count. | Everyone |
| `/goon reset` | Resets a member's count. | Manage Messages |
| `/goon decrease` | Subtracts points from a member. | Manage Messages |
| `/goon increase` | Adds points to a member. | Manage Messages |
| `/goon set` | Sets a member's count. | Manage Messages |
| `/leaderboard` | Shows the Goon leaderboard. | Everyone |
| `/furdle start` | Starts or resumes today's shared-name game. | Everyone |
| `/furdle guess` | Submits a guess. | Everyone |
| `/furdle giveup` | Ends your game and reveals the answer. | Everyone |
| `/furdle add` | Adds names directly or from a replied-to `.txt` file. | Everyone |
| `/furdle snapshot save` | Saves the current Furdle name list. | Manage Messages |
| `/furdle snapshot list` | Shows recent list changes and snapshot IDs. | Manage Messages |
| `/furdle snapshot restore` | Restores a snapshot; the current list is saved first. | Manage Messages |
| `/convert file` | Converts an attached file to another supported format. | Everyone |
| `/convert gif` | Makes an animated GIF from images. | Everyone |
| `/cookie` | Opens a fortune cookie. | Everyone |
| `/currency` | Converts between currencies. | Everyone |
| `/remind me` | Sends you a reminder by DM. | Everyone |
| `/remind channel` | Posts a reminder in a channel. | Everyone |
| `/remind list` | Lists your upcoming reminders. | Everyone |
| `/remind cancel` | Cancels your reminder; Manage Messages can cancel anyone's. | Everyone |
| `/ban` | Bans a member, optionally deleting recent messages. | Ban Members |
| `/unban` | Lifts a member's ban. | Ban Members |
| `/kick` | Kicks a member. | Kick Members |
| `/timeout` | Times out a member. | Moderate Members |
| `/untimeout` | Ends a member's timeout. | Moderate Members |
| `/warn` | Warns a member and records the warning. | Moderate Members |
| `/warnings` | Shows a member's warnings. | Moderate Members |
| `/unwarn` | Removes one or all of a member's warnings. | Moderate Members |
| `/purge` | Deletes recent messages in a channel. | Manage Messages |
| `/slowmode` | Sets or disables channel slowmode. | Manage Channels |
| `/lock` | Stops members without an allowed role from sending messages. | Manage Channels |
| `/unlock` | Reopens a locked channel. | Manage Channels |
| `/stats server` | Shows server activity summaries. | Everyone |
| `/stats user` | Shows one member's activity summary. | Everyone |
| `/counting` | Shows the current count, record, and rankings. | Everyone |
| `/welcome preview` | Previews a welcome card. | Manage Server |
| `/hangman start` | Starts a Hangman game in the channel. | Everyone |
| `/hangman guess` | Guesses a letter or the whole word. | Everyone |
| `/hangman stop` | Ends your channel's game and reveals the word. | Everyone |
| `/trivia today` | Shows today's question and lets you answer. | Everyone |
| `/trivia leaderboard` | Shows Trivia rankings. | Everyone |
| `/trivia new` | Closes today's question and posts another. | Manage Messages |
| `/furpoints balance` | Shows your or another member's Fur Points. | Everyone |
| `/furpoints leaderboard` | Shows the top Fur Point earners. | Everyone |
| `/furpoints add` | Gives a member Fur Points, with an optional reason. | Owner and `FUR_POINTS_MANAGER_IDS` |
| `/furpoints chance set` | Sets the chance to win `/slots`, `/roulette` and `/blackjack`, for one member or everyone. | Admins and `WIN_CHANCE_MANAGER_IDS` |
| `/furpoints chance reset` | Goes back to the normal chance. | Admins and `WIN_CHANCE_MANAGER_IDS` |
| `/furpoints chance show` | Shows the changed chances. | Admins and `WIN_CHANCE_MANAGER_IDS` |
| `/slots` | Bets Fur Points on a slot machine spin. Three paws also win the jackpot, which grows with every bet lost against the bot. | Everyone |
| `/roulette` | Bets Fur Points on red or black, even or odd, a range, or a single number. | Everyone |
| `/blackjack` | Plays a hand of blackjack for Fur Points with Hit, Stand and Double buttons. | Everyone |
| `/crash` | Bets Fur Points on a climbing multiplier: cash out before it crashes, by button or automatically at the `auto` multiplier. | Everyone |
| `/mines` | Bets Fur Points on a board of 20 tiles with 1 to 10 bombs. Every safe tile raises the payout; cash out before a bomb. | Everyone |
| `/higherlower` | Bets Fur Points on whether the next card is higher or lower; go on for more or walk away. | Everyone |
| `/race` | Starts a race between five animals in the channel. Everyone has 30 seconds to bet, by command or button, then the race plays out in chat. | Everyone |
| `/pawlympus` | Bets Fur Points on a tumbling slot where 8 matching symbols anywhere pay, with multiplier orbs and free spins. The `ante` mode doubles the chance of free spins, `buy` starts them right away. | Everyone |
| `/pot` | Throws Fur Points into a shared pot, open for a minute. One member wins it all, with better odds for more points. | Everyone |
| `/coinflip` | Challenges a member, or anyone, to a coinflip for Fur Points. The winner takes both bets. | Everyone |
| `/rob` | Tries to steal some of a member's Fur Points. Getting caught costs a fine, paid to them. | Everyone |
| `/daily` | Claims free Fur Points once a day, with a bonus for days in a row. | Everyone |
| `/shop list` | Shows what Fur Points can buy. | Everyone |
| `/shop color` | Buys your own name color role; buying again changes the color. | Everyone |
| `/shop nickname` | Pays to change a friend's nickname. | Everyone |
| `/shop title` | Buys a title shown on the Fur Points and casino leaderboards. | Everyone |
| `/shop remove` | Removes your color or title. | Everyone; for other members, owner and `FUR_POINTS_MANAGER_IDS` |
| `/casino` | Shows the week's biggest win, biggest loss and unluckiest player, plus the slots jackpot. | Everyone |
| `/meme random` | Shows a random meme from the library. | Everyone |
| `/meme show` | Shows a meme by name, with suggestions while typing. | Everyone |
| `/meme add` | Saves a picture, GIF, video or link (e.g. a YouTube video or an Instagram reel) under a name. | Everyone |
| `/meme top` | Shows the ten best rated memes. | Everyone |
| `/meme remove` | Removes a meme from the library. | Whoever added it, or Manage Messages |
| `/duel` | Challenges a member to a game, optionally for Goon points. | Everyone |
| `/birthday set` | Saves your month, day, and optional IANA timezone; no birth year is stored. | Everyone |
| `/birthday remove` | Removes your saved birthday. | Everyone |
| `/birthday list` | Shows the next 20 community birthdays. | Everyone |
| `/nsfw-irl request` | Requests restricted-channel access; the owner or a configured moderator must approve it. | Everyone |
| `/event create` | Plans a hangout with a time, number of spots, place and details; the host takes the first spot. | Everyone |
| `/event list` | Shows upcoming events. | Everyone |
| `/event edit` | Changes an event's title, time, spots, place or details. | Host or Manage Events |
| `/event kick` | Removes someone from an event. | Host or Manage Events |
| `/event cancel` | Cancels an event and DMs everyone signed up. | Host or Manage Events |
| `/voice name` | Renames your temporary voice channel. | Channel owner |
| `/voice limit` | Sets your channel's user limit (0 = none). | Channel owner |
| `/voice transfer` | Gives your channel to someone in it. | Channel owner |
| `/voice claim` | Takes over a channel whose owner has left. | Members in the channel |
| `/e621` | Posts a random e621 image, optionally by tags. Only works in the channels listed in `E621_CHANNEL_IDS`. | Everyone |
| `/nsfw-activity exempt` / `unexempt` | Exempts a member from NSFW-role inactivity removal, or removes the exemption. | Manage Roles |
| `/nsfw-activity check` / `exemptions` | Shows a member's last activity, or lists exempt members. | Manage Roles |
| `/nsfw-activity history` | Shows the last 15 members who lost NSFW roles for inactivity, optionally for one member. | Manage Roles |
| `/sticky set` | Creates or replaces a Markdown sticky message for a channel and duration. | Manage Messages or server owner |
| `/sticky remove` | Removes a channel's sticky message. | Manage Messages or server owner |
| `/rolemenu create` | Posts a "Role Menu: <title>" message that members react to. | Manage Roles or server owner |
| `/rolemenu add` / `remove` | Adds or removes an emoji and its role on a menu (message ID or link). The role must be below the bot's and your highest role. | Manage Roles or server owner |
| `/rolemenu list` | Lists the server's role menus with links. | Manage Roles or server owner |

## Automatic features

- **Weather and City of the Day:** Post daily at the configured time; the weather message is refreshed hourly with current conditions.
- **Wordle stats:** Track result messages in the configured source channel and update a pinned statistics board.
- **GitHub updates:** Check branches at startup and after verified `push` webhooks; there is no scheduled polling fallback.
- **X posts:** Check the configured X accounts every three minutes using FxEmbed and post new links.
- **Quote board:** Text messages with at least three 🔥 reactions from others go to #citaty with the author, reply context and a count that grows 🔥 → ❤️‍🔥 → 🌋. Bots, the configured category and the quotes channel are ignored ([details](./features/quote-board/README.md)).
- **Counting:** Validate each count, react to correct or incorrect turns, and maintain the record and rankings.
- **Welcome cards:** Greet new members with a generated card or an embed fallback.
- **Leave messages:** When a member leaves, say whether they left by themselves, were kicked or were banned, and by whom and why (read from the audit log, so the bot needs View Audit Log).
- **Trivia:** Post a daily multiple-choice question and track answers, points, and streaks.
- **Birthdays:** Announce each saved birthday once per member-local year, with an optional role for the day.
- **Restricted access:** Members request the IRL NSFW role with the configured command, and the owner or a moderator approves or denies it from the private request channel.
- **NSFW role inactivity:** The NSFW and IRL NSFW roles are removed after `NSFW_INACTIVE_DAYS` without messages, reactions or voice, with a DM warning first. Each removal is posted to the dev channel (`CHANNELS.adminAlerts`) and written to `logs/nsfw-inactivity.log` ([details](./features/nsfw-inactivity/README.md)).
- **Reaction role menus:** Members react to a role menu to get its role and remove the reaction to lose it. Deleting the menu message removes the menu.
- **Sticky messages:** Moderators or the owner can set a Markdown message for a channel; it is reposted after each human message and removed when its configured duration expires.
- **Events:** `/event` posts have Join, Maybe and Leave buttons with a waitlist once full, and everyone going is pinged an hour before.
- **Temporary voice channels:** Joining the create channel gives a member their own voice channel, which only they can change with `/voice` and which is deleted when empty.
- **Fur Points:** Solving the Furdle, a Wordle or the daily Trivia question pays Fur Points once per member and puzzle ([details](./features/fur-points/README.md)).
- **Meme votes:** Every posted meme has upvote and downvote buttons. Each member has one vote per meme; pressing the same arrow again takes it back.
- **Reminders:** Deliver scheduled one-off or repeating reminders, including reminders that came due while the bot was offline.
- **Server activity:** Count messages by member, hour, weekday, and channel.
- **Status and alerts:** Keep the bot status at the bottom of its channel; send errors and RAM reports to the admin-alert channel.
- **Instance check:** Each running copy of the bot writes a heartbeat every minute; when two copies are online at once, the admin-alert channel gets a warning.
- **Health endpoint:** Return a health response at `GET /` on the configured port.

## Setup

1. Install Node.js 22 or newer and Git.
2. Clone the repository and enter the project folder:

   ```sh
   git clone https://github.com/VeightTheAvali/macinka-bot.git
   cd macinka-bot
   ```

3. Install dependencies:

   ```sh
   npm install
   ```

4. Create a Firebase project and enable Firestore. Create a service-account key with access to that project's Firestore database. Put its complete JSON contents in `FIREBASE_SERVICE_ACCOUNT_JSON` in the `.env` file, along with your Discord bot token:

   ```dotenv
   DISCORD_TOKEN=paste-your-bot-token-here
   FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"your-project-id","private_key_id":"...","private_key":"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n","client_email":"..."}

   # Optional overrides; see Configuration below.
   # WEATHER_POST_TIME=08:00
   # WEATHER_TIMEZONE=Europe/Prague
   # TRIVIA_POST_TIME=12:00
   # PORT=3000
   # MEMORY_ALERT_MB=25
   # QUOTE_STAR_COUNT=3
   # QUOTE_EMOJI=
   # NSFW_INACTIVE_DAYS=14
   # NSFW_WARN_DAYS=2
   # VOICE_DEFAULT_LIMIT=0
   # FUR_POINTS_FURDLE=10
   # FUR_POINTS_WORDLE=5
   # FUR_POINTS_TRIVIA=5
   # FUR_POINTS_DAILY=10
   # FUR_POINTS_MAX_BET=1000
   # FUR_SHOP_COLOR=500
   # FUR_SHOP_NICKNAME=300
   # FUR_SHOP_TITLE=200
   # FUR_POINTS_JACKPOT_PERCENT=5
   # MEME_LIBRARY_MAX_MB=2048
   # MEME_LINK_FIXERS=
   # E621_BLACKLIST=
   # GITHUB_TOKEN=
   # GITHUB_REPO=VeightTheAvali/macinka-bot
   # GITHUB_WEBHOOK_SECRET=
   # FFMPEG_PATH=
   ```

   Keep `.env` private; it is excluded from Git. The bot stores mutable state in the Firestore `bot_state` collection and will not start without valid Firebase credentials.

5. In the Developer Portal, enable **Message Content Intent** and **Server Members Intent**. Invite the bot with the `bot` and `applications.commands` scopes and the permissions listed below.
6. Replace deployment-specific channel and role IDs in [`lib/config.js`](./lib/config.js).
7. Start the bot:

   ```sh
   npm start
   ```

   `npm start` runs the bot through `scripts/supervisor.js`, which starts it again when `/update` restarts it; any other exit stops it as before. `npm run start:direct` runs `node app.js` without the supervisor, and then `/update` can pull but not restart. "Restart with ngrok" makes the supervisor stop every running ngrok (also one started by a script) and start `ngrok http <PORT>` again before the bot comes back.

Before the bot's first startup against this Firestore project, migrate the existing local JSON state from the machine that has the current state files:

```sh
npm run state:migrate
```

By default, the migration skips Firestore documents that already exist. Use `npm run state:migrate -- --overwrite` only when intentionally replacing cloud state. Keep the local files until you have verified the bot is using the imported data.

To import a BirthdayBot CSV export, run this after configuring Firebase:

```sh
npm run birthdays:import -- "C:\path\to\birthdaybot-export.csv"
```

The importer merges records by Discord user ID, preserving existing announcement history and saved timezones when the CSV timezone is blank. It ignores usernames and display names. Birthday data is written to Firestore.

For GitHub push notifications, set `GITHUB_TOKEN` and `GITHUB_WEBHOOK_SECRET`, then configure a GitHub `push` webhook using `application/json`, the same secret, and a publicly reachable HTTPS payload URL ending in `/github-webhook`. If using the local batch scripts, `stop.bat` posts the offline status before stopping the bot.

## Configuration

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DISCORD_TOKEN` | Required | Discord bot token. |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Required | Complete Firebase service-account JSON used to access Firestore. Keep it private and out of Git. |
| `WEATHER_POST_TIME` | `08:00` | Daily weather and city post time (`HH:MM`). |
| `WEATHER_TIMEZONE` | `Europe/Prague` | Timezone for scheduled posts, dates, and activity reports. |
| `TRIVIA_POST_TIME` | `12:00` | Daily Trivia post time (`HH:MM`). |
| `PORT` | `3000` | Health and GitHub webhook server port. |
| `MEMORY_ALERT_MB` | `25` | Minimum RSS or heap change before another RAM alert is sent. |
| `QUOTE_STAR_COUNT` | `3` | 🔥 threshold for the quote board; values below 3 are rejected. |
| `QUOTE_EMOJI` | Unset | Extra quote-board reactions besides 🔥, comma-separated (unicode emoji, or a custom emoji's name or ID). |
| `E621_BLACKLIST` | Unset | Extra e621 tags to always hide, comma or space separated. Tags for minors are always hidden. |
| `NSFW_INACTIVE_DAYS` | `14` | Days without activity before NSFW roles are removed. |
| `NSFW_WARN_DAYS` | `2` | Days before removal that the member is warned by DM; `0` turns the warning off. |
| `VOICE_DEFAULT_LIMIT` | `0` | User limit for new temporary voice channels (0 = no limit). |
| `FUR_POINTS_FURDLE` | `10` | Fur Points for solving the daily Furdle. |
| `FUR_POINTS_WORDLE` | `5` | Fur Points for a solved Wordle result. |
| `FUR_POINTS_TRIVIA` | `5` | Fur Points for a correct daily Trivia answer. |
| `FUR_POINTS_DAILY` | `10` | Fur Points for `/daily` on the first day of a streak; `0` turns it off. |
| `FUR_POINTS_MAX_BET` | `1000` | Most Fur Points one bet can be (doubling in blackjack and the ante in `/pawlympus` can go over it). |
| `FUR_SHOP_COLOR` | `500` | Price of a name color in `/shop`. |
| `FUR_SHOP_NICKNAME` | `300` | Price of changing a friend's nickname. |
| `FUR_SHOP_TITLE` | `200` | Price of a leaderboard title. |
| `FUR_POINTS_JACKPOT_PERCENT` | `5` | Percent of every bet lost against the bot that goes into the slots jackpot. |
| `MEME_LIBRARY_MAX_MB` | `2048` | Most disk space the `/meme` library can take; adding stops when it is full. |
| `MEME_LINK_FIXERS` | See `lib/config.js` | Sites whose meme links are shown through another service so Discord can preview them, e.g. `instagram.com=kkinstagram.com,tiktok.com=tnktok.com`. Replaces the whole default list. The original links are what is saved, so a change also applies to old memes. |
| `GITHUB_TOKEN` | Unset | Enables GitHub update checks; needs repository read access. `/update` also uses it to pull when git on the host has no saved GitHub login. |
| `GITHUB_REPO` | `VeightTheAvali/macinka-bot` | Repository whose pushes are announced. |
| `GITHUB_WEBHOOK_SECRET` | Unset | Secret used to verify GitHub webhook signatures; required with `GITHUB_TOKEN`. |
| `NGROK_PATH` | `ngrok.exe` in the bot folder on Windows, else `ngrok` | ngrok executable used by `/update` → "Restart with ngrok". |
| `NGROK_DOMAIN` | Unset | Reserved ngrok domain for the tunnel, so the GitHub webhook URL stays the same. |
| `NGROK_ARGS` | `http <PORT>` (plus `--domain` when set) | Full ngrok arguments, if the tunnel needs other options. |
| `FFMPEG_PATH` | Bundled `ffmpeg-static` binary | Optional path to a custom FFmpeg executable. |

### Channel and role settings

Edit these in `lib/config.js`. Channel IDs in the checked-out config are deployment-specific; replace them for your server. Where noted, an empty channel ID enables name-based discovery.

| Setting | Purpose and fallback |
| --- | --- |
| `CHANNELS.weather` | Daily forecasts and hourly updates. |
| `CHANNELS.cityOfDay` | City of the Day posts. |
| `CHANNELS.wordleSource` | Channel scanned for Wordle results. |
| `CHANNELS.wordleOutput` | Wordle statistics board and Furdle command registration. |
| `CHANNELS.twitterOutput` | New X post announcements. |
| `CHANNELS.adminAlerts` | Dev channel: bot errors, RAM reports and NSFW inactivity removals. |
| `CHANNELS.restrictedAccessRequests` | Private channel where restricted-access requests are reviewed. |
| `CHANNELS.restrictedAccess` | Channel restricted to the approved access role. |
| `CHANNELS.botStatus` | Sticky online/offline status. |
| `CHANNELS.botUpdates` | GitHub updates; empty discovers a channel named like `bot-updates`. |
| `CHANNELS.modLog` | Moderation log; empty discovers `mod-log`, or disables logging if none exists. |
| `CHANNELS.quotes` | Quote board; empty discovers `citaty` or `quotes`. |
| `CHANNELS.counting` | Counting game; empty discovers `counting` or `pocitani`. |
| `CHANNELS.welcome` | Welcome cards; empty uses the system channel, then `welcome` or `vitejte`. |
| `CHANNELS.memberLeaves` | Leave, kick and ban messages; empty uses the welcome channel. |
| `CHANNELS.trivia` | Daily Trivia; empty discovers `trivia` or `kviz`, then uses the Wordle output channel. |
| `CHANNELS.birthday` | Birthday announcements; empty discovers a text channel named `birthday` or `birthdays`. |
| `CHANNELS.voiceCreate` | Voice channel members join to get a temporary channel; empty discovers one named like `Join to create` or `Vytvořit`. |
| `E621_CHANNEL_IDS` | Channels (and their threads) where `/e621` works; anywhere else it refuses. |
| `ROLE_IDS.topGooner` | Role assigned to the current Goon leaderboard leader; keep it below the bot's highest role. |
| `ROLE_IDS.birthday` | Optional role assigned on a member's birthday and removed the following local day; keep it below the bot's highest role. |
| `ROLE_IDS.restrictedAccess` | Existing role granted only after owner/moderator approval; keep it below the bot's highest role. |
| `ROLE_IDS.nsfw` | Self-assigned NSFW role removed after inactivity; empty finds the role named `gooner`. |
| `ROLE_IDS.restrictedAccessModerators` | Role allowed to approve or deny restricted-access requests. |
| `FUR_POINTS_MANAGER_IDS` | Role or user IDs that can give points with `/furpoints add`; the server owner always can. |
| `WIN_CHANCE_MANAGER_IDS` | Role or user IDs that can use `/furpoints chance`; the server owner and members with the Administrator permission always can. |
| `COMMANDS.restrictedAccess` | Slash-command name for requesting restricted access (default: `nsfw-irl`). |
| `DEVELOPER_ROLE_NAME` | Role allowed to use the developer commands `/devstats`, `/usage`, `/status` and `/update` (default: `Developer`). |

## Bot permissions

Invite the bot with the `bot` and `applications.commands` scopes. Grant the permissions required by the features you enable:

- View Channels
- Send Messages
- Read Message History
- Embed Links
- Attach Files
- Add Reactions
- Manage Messages
- Manage Channels
- Manage Roles
- Manage Nicknames (for nicknames bought in `/shop`)
- Ban Members
- Kick Members
- Moderate Members
- Move Members
- View Audit Log (to tell kicks and bans apart from leaves)

Moderation permissions enable the corresponding commands. `Manage Roles` is used for the top-Gooner role and, if configured, the birthday role; keep both roles below the bot's highest role. Users also need their own matching permissions to run restricted commands. The bot uses the Message Content, Server Members and Voice States gateway intents (Voice States needs no Developer Portal toggle); enable them in the Developer Portal.

## Data storage

Mutable runtime state is stored in Firestore's `bot_state` collection, using each former JSON filename as its document ID. Furdle's editable name list is also stored there, so a fresh machine does not need the local state files or `features/furdle/names.json`. The one-time migration imports existing files without overwriting cloud documents by default.

| Firestore document | Stores |
| --- | --- |
| `.bot-instances.json` | Running bot instances (host, process ID, commit, start time) and their last heartbeat. |
| `.bot-status-state.json` | Status message ID, online state, and heartbeat. |
| `.bot-update-pending.json` | The `/update` reply to edit once the bot is back after a restart. |
| `.birthdays.json` | Member birthday month/day, optional timezone, and announcement/role history. |
| `.command-usage.json` | Slash-command use counts, people and last use per command, with daily counts for the last 120 days. |
| `.city-of-day-state.json` | Most recently posted city and date. |
| `.counting-state.json` | Current count, record, and member rankings. |
| `.events.json` | Planned events, who is going, maybe or waitlisted, and reminder status. |
| `.nsfw-activity.json` | Each member's last activity, inactivity warnings, exemptions, and the last 500 inactivity removals. |
| `.voice-channels.json` | Temporary voice channels and their owners. |
| `.casino.json` | The slots jackpot, and each member's biggest win, biggest loss and losing streak for this week and last week. |
| `.rob.json` | Until when members can't rob again or are safe from robbers. |
| `.daily-bonus.json` | Each member's last `/daily` claim and streak. |
| `.fur-shop.json` | Name color roles bought in `/shop`. |
| `.fur-points.json` | Fur Point balances, bought titles, changed win chances and which puzzles each member was already rewarded for (kept 60 days). |
| `.furdle-daily.json` | Today's Furdle answer and each player's game. |
| `names.json` | Mutable Furdle name list. |
| `.furdle-name-history.json` | The latest 20 Furdle name-list snapshots and add/restore audit details. |
| `.github-updates-state.json` | Git branch heads already processed. |
| `.goon-counter.json` | Goon counts and usage history. |
| `.moderation-warnings.json` | Saved member warnings. |
| `.restricted-access-requests.json` | Restricted-access request decisions and moderator audit details. |
| `.quote-board.json` | Messages saved to the quote board and their reaction counts. |
| `.reminders.json` | Scheduled reminders and repeat settings. |
| `.server-stats.json` | Per-member and per-channel activity totals. |
| `.sticky-messages.json` | Sticky message content, channel, and expiration time. |
| `.reaction-roles.json` | Role menus: message, channel, title, and emoji-to-role pairs. |
| `.trivia-state.json` | Trivia rounds, answers, scores, and streaks. |
| `.twitter-posts-state.json` | Last-seen post IDs for configured X accounts. |
| `.weather-message.json` | Weather message ID and date for hourly updates. |
| `.wordle-stats-cache.json` | Cached Wordle results and scan position. |
| `.wordle-stats-state.json` | Wordle statistics board channel and message IDs. |

Memes are the exception: `/meme` keeps the files, and `library.json` with their names, links, authors and votes, in the `memes/` folder on the bot's computer. Git ignores the folder, so `/update` leaves it alone. Copy it when moving the bot to another computer, or to back the memes up.

Static content and local settings remain in feature folders: for example, `features/weather/cities.json`, `features/twitter/accounts.json`, `features/trivia/questions.json`, and the cookie, counting, and Hangman data files. These are bundled with the code and are not mutable runtime state.

## Development

- `app.js` creates the Discord client and wires feature handlers, events, and startup tasks.
- `features/<name>/` contains feature code and its focused tests.
- `lib/` contains shared configuration, persistence, channel, time, and logging helpers.
- To add a feature, create its module and tests under `features/`, then register its startup, interaction, and event handlers in `app.js`. Add channel or role settings in `lib/config.js` when needed.
- Run the full test suite with `npm test`; run a focused suite with `node --test features/<name>/*.test.js`.
