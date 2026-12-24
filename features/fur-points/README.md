# Fur Points

| Puzzle | Reward | Env variable |
| --- | --- | --- |
| Solving the daily Furdle | 10 | `FUR_POINTS_FURDLE` |
| A solved Wordle result in the Wordle source channel (X/6 earns nothing) | 5 | `FUR_POINTS_WORDLE` |
| A correct daily Trivia answer | 5 | `FUR_POINTS_TRIVIA` |
| `/daily`, once a day until midnight Prague time | 10, plus 2 for each day in a row, up to 22 from day 7 | `FUR_POINTS_DAILY` |

- Each member is rewarded once per puzzle: per Furdle day, per Wordle day, per Trivia question day. Set a reward to `0` to turn it off.
- Wordle results are rewarded when the results post appears or is edited while the bot is running. Old posts read during the startup history scan are not rewarded.
- `/furpoints balance` and `/furpoints leaderboard` show the points. Other features can give points with `furPoints.award(source, puzzleId, userId)` after adding the source to `FUR_POINT_REWARDS` in `lib/config.js`.
- `/furpoints add` lets the server owner and anyone in `FUR_POINTS_MANAGER_IDS` (role or user IDs in `lib/config.js`) give a member 1 to 10,000 points. The message is public, so everyone sees who gave what.

## Betting against the bot

These games bet Fur Points against the bot, from 1 up to `FUR_POINTS_MAX_BET` (1000 by default), and never more than the member has.

A game calls `furPoints.hold(userId, stake)` when it starts and `furPoints.settle(userId, stake, payout)` when it ends. Pass the game's name as the fourth argument of `settle` so the bet counts for the jackpot and `/casino`. Held stakes live only in memory, so if the bot restarts during a game the member keeps their points.

- **Slots:** three of a kind pays ×100 🐾, ×25 🦊, ×10 🦴, ×8 🍋 or ×5 🍒. A pair pays ×5 🐾, ×2 🦊 or ×1 🍒 (bet back). About 96% of bets are paid back over time. Symbols, odds and payouts are in `features/slots/machine.js`.
- **Slots jackpot:** 5% (`FUR_POINTS_JACKPOT_PERCENT`) of every bet lost against the bot goes into one shared jackpot, which starts at 100 points. 🐾🐾🐾 wins it on top of the normal ×100: all of it from a bet of 100, or a share for a smaller bet (a bet of 10 wins 10% of it). It is kept in `.casino.json`.
- **Roulette:** a European wheel with one zero. Colors, even or odd and halves pay ×2, dozens ×3, a single number ×36. About 97% is paid back over time.
- **Blackjack:** the dealer stands on 17, blackjack pays 3:2 rounded down, and doubling is allowed on the first two cards. There is no splitting. Each member has one hand at a time, and a hand left alone for two minutes stands by itself.
- **Crash:** the multiplier climbs from ×1 to at most ×100 and crashes at a random point. The chance to reach a multiplier is 97% divided by it (×2 is reached 48.5% of the time), so about 97% is paid back wherever the player stops.
- **Mines:** 20 tiles with 1 to 10 bombs (3 by default). Each safe tile raises the multiplier to 97% divided by the chance of getting that far. At ×500 or with every safe tile open it cashes out by itself. A game left alone for two minutes cashes out, or returns the bet if no tile was opened.
- **Higher or lower:** each right guess multiplies the payout by 97% of its fair odds, shown on the button, so safe guesses pay little. Aces are high and the same card loses. It ends by itself at ×500, and a game left alone for two minutes walks away with what it has.
- **Race:** one race per channel, with 30 seconds to bet. 🦊 wins 30% of races and pays ×3.2, 🐺 25% ×3.8, 🐰 20% ×4.8, 🦝 15% ×6.4 and 🐲 10% ×9.5, so about 95 to 96% is paid back. Everyone bets against the bot, one bet each per race.
- **Pawlympus:** a 6 by 5 slot where 8 or more of a symbol anywhere pay ×0.25 to ×50. Winning symbols vanish and new ones fall in until nothing pays, then all ⚡ orbs on the grid are added up and multiply the win. 4 or more 🐺 pay ×3, ×5 or ×100 and start 15 free spins, where the orbs of winning spins add up to a total multiplier that never resets; 3 or more 🐺 add 5 spins. A round pays at most ×5000. About 96.5% of the cost is paid back over time in every mode:
  - `normal` costs the bet.
  - `ante` costs 25% more for about double the chance of free spins. The bet has to be a multiple of 4, so the cost is a whole number. The cost can go over `FUR_POINTS_MAX_BET`.
  - `buy` costs 100 times the bet and always starts free spins. The cost has to fit in `FUR_POINTS_MAX_BET`, so by default the bet can be at most 10.

  Wins are worked out from the bet, not the cost, and a leftover fraction of a point is paid as a whole point with that chance. The whole round is settled before the first spin is shown. Symbols, odds and payouts are in `features/pawlympus/machine.js`.

### Changing the win chance

`/furpoints chance set percent:<0-100> [member]` sets how often a round is won in `/slots`, `/roulette` and `/blackjack`, for one member or for everyone. A member's own chance beats the one for everyone. `reset` goes back to normal and `show` lists the changes. The server owner, members with the Administrator permission and anyone in `WIN_CHANCE_MANAGER_IDS` (`lib/config.js`) can use it.

- The other games always use their normal odds, because the player picks when to stop or shares the round with others. `/pawlympus` does too, because its wins come from many tumbles and free spins.
- A win is a round that pays more than the bet. Rounds that aren't won lose the bet or give it back.
- Payouts stay the same, so the chance applies to a ×36 roulette number just as it does to red. High chances create a lot of points.
- In blackjack the result is decided at the deal. A member meant to win can't go over 21 (unless every card left would do it), and the dealer's hidden cards make the result come true.

## Betting against each other

The points move between members, so the bot takes and adds nothing.

- **Pot:** one pot per channel, open for a minute. Members can add points as often as they like, and each point is one ticket. With only one member in it, the points go back.
- **Coinflip:** the challenger's bet is held until someone accepts, declines or two minutes pass. `/duel` has a coin flip too, but that one is for Goon points.
- **Rob:** works 40% of the time. The loot, or the fine when caught, is 5 to 20% of what the target has, up to 500. A robber needs enough points for the biggest fine and has to wait 2 hours between tries, and a robbed member is safe for an hour. Points in unfinished games can't be stolen. Robberies don't count for `/casino`.

`/casino` shows the biggest win, the biggest loss and the longest losing streak (the unluckiest player) of this week or last week. Weeks start on Monday.

## Shop

| Item | Price | Env variable |
| --- | --- | --- |
| `/shop color`: a role in any color, right below the bot's own role | 500 | `FUR_SHOP_COLOR` |
| `/shop nickname`: change a friend's nickname | 300 | `FUR_SHOP_NICKNAME` |
| `/shop title`: up to 30 characters next to the name on `/furpoints leaderboard` and `/casino` | 200 | `FUR_SHOP_TITLE` |

Colors need the Manage Roles permission and nicknames need Manage Nicknames. A color only shows on members whose other colored roles are below the bot's role, and the bot can't rename the owner or members above it. If a purchase fails, the member keeps the points. Color roles are deleted when their member leaves.
