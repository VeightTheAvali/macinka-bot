# Fur Points

| Puzzle | Reward | Env variable |
| --- | --- | --- |
| Solving the daily Furdle | 10 | `FUR_POINTS_FURDLE` |
| A solved Wordle result in the Wordle source channel (X/6 earns nothing) | 5 | `FUR_POINTS_WORDLE` |
| A correct daily Trivia answer | 5 | `FUR_POINTS_TRIVIA` |

- Each member is rewarded once per puzzle: per Furdle day, per Wordle day, per Trivia question day. Set a reward to `0` to turn it off.
- Wordle results are rewarded when the results post appears or is edited while the bot is running. Old posts read during the startup history scan are not rewarded.
- `/furpoints balance` and `/furpoints leaderboard` show the points. Other features can give points with `furPoints.award(source, puzzleId, userId)` after adding the source to `FUR_POINT_REWARDS` in `lib/config.js`.
