# Analytics (Google Analytics 4)

Status (2026-12-14): live on nascentsoftware.com; own GA4 property with custom definitions registered; dashboard built (below). Template: `../tictactwist/docs/ANALYTICS.md`.

## Setup
- Property: **"Tic Tac Revenge"** (GA account nascentsoftware 362063361, property **569678892**). Web stream "Tic Tac Revenge Web" (stream 16546787122, `https://nascentsoftware.com`), measurement ID **G-N9WEY9LX4G**. Settings: US, Los Angeles time, USD, Games, Small.
- One property per game: never reuse another game's measurement ID. Plain gtag.js snippet with the G- ID (GA's offers to reuse the Zen Triangle tag or a GTM container were declined).
- `index.html` loads gtag.js **only on `nascentsoftware.com`**. Elsewhere `gtag()` just appends to `window.dataLayer` (nothing is sent), so local testing never pollutes the reports.
- `?analytics=debug`: logs each event to the console on any host; on the live site it also sets `debug_mode` (GA Admin → DebugView).
- Code: the GA snippet in `index.html` (player ID + config) and the ANALYTICS section at the end of `game.js` (`track`, `trackGameStart`, `trackGameEnd`, `trackAbandoned`). Keep this file in sync with them.

## Player ID (per-player dashboard)
- `index.html` creates a random anonymous ID like `PW2SHP2AM` (P + 8 characters) on first visit, keeps it in localStorage `ttr-player`, and sends it as the GA **user property** `player_id` (and as an event parameter on every game event).
- It identifies a **browser**, not a person: the same person on phone and laptop counts as two players; clearing site data or private browsing gives a new ID. No personal data is collected.
- Registered as the user-scoped custom dimension **Player ID**, so Data Studio can break any metric down per player.

## Collected automatically by GA (no code)
Country/city (from IP; GA does not store the IP), device category, OS, browser, screen size, language, new vs returning user, sessions, engagement time, page views, traffic source.

## Game events (all carry `game_name: "Tic Tac Revenge"` and `player_id`)
A game "starts" on its first move, so page loads and setting changes are not counted as games.

| Event | When | Parameters |
|---|---|---|
| `game_start` | first move of a game | mode, player_side, theme, first_move, ai_opening, games_played, games_started (=1) |
| `game_end` | a win, full board or stalemate | mode, player_side, theme, result, end_reason, moves, player_moves, duration_sec, lifeline, first_move, ai_opening, games_played, wins, losses, draws |
| `game_abandoned` | New Game / settings change mid-game, or leaving the page mid-game | mode, player_side, theme, how, moves, player_moves, duration_sec, lifeline, first_move, ai_opening, games_played, abandons (=1) |
| `theme_change` | 🎨 pressed | theme (the new one) |
| `rules_view` | ★ or "Rules below" tapped | source (`star` / `link`) |

Parameter values:
- `mode`: `vs_computer` / `vs_human`. `player_side`: `X` / `O` / `both` (vs Human).
- `result`: vs Computer `win` / `loss` / `draw` (from the player's side); vs Human `x_win` / `o_win` / `draw`.
- `wins` / `losses` / `draws`: 1 or 0 per finished game, vs Computer only (0 in vs Human). Summed per player they give the win/loss table.
- `end_reason`: `four_in_row` / `board_full` / `stalemate`. `how`: `new_game` / `page_closed` (sent with a beacon).
- `moves`: total moves; `player_moves`: the human's moves (vs Computer), = moves (vs Human). `duration_sec`: first move to end.
- `lifeline`: `none` / `player` / `ai` / `o_player` (vs Human). `first_move`: opening cell 1–25, whoever played it.
- `ai_opening`: computer playing X: `winning` (one of the 4 winning cells) or `decoy` (see docs/ENGINE.md); otherwise `none`.
- `games_played`: games started in this browser so far (localStorage `ttr-games`).
- Settings are frozen at `game_start`, so an abandon caused by a settings change reports the old settings.

## Registered in GA (Tic Tac Revenge property → Admin → Custom definitions), 2026-12-14
Custom definitions only apply to data received **after** they are registered, so register any new parameter before publishing it.
- User-scoped dimension: **Player ID** → user property `player_id`.
- Event-scoped dimensions: Game Mode → `mode`, Player Side → `player_side`, Game Result → `result`, End Reason → `end_reason`, Lifeline Use → `lifeline`, Theme → `theme`, Abandon How → `how`, First Move → `first_move`, AI Opening → `ai_opening`.
- Custom metrics (standard unless noted): Games Started → `games_started`, Wins → `wins`, Losses → `losses`, Draws → `draws`, Abandons → `abandons`, Game Moves → `moves`, Player Moves → `player_moves`, Games Played → `games_played` (use Max, not Sum), Game Duration → `duration_sec` (seconds).
- `game_name` is sent but not registered (the property only holds this game).

## Dashboard
Data Studio report **"Tic Tac Revenge - Player Dashboard"** (nascentsoftware Google account): https://datastudio.google.com/reporting/e795b95c-a0b5-4b2c-b12b-240ff0859c1f — data source: GA4 property 569678892. Reports lag a few hours behind GA Realtime.
- **Overview** page: copy of the Tic Tac Twist overview (active users, games started, time per player, game length, moves per game, users over time, country, events, new vs returning, games by player side).
- **Players** page: players table — Player ID (`player_id`), Games Started, Wins, Losses, Draws, Abandons, Game Duration, User engagement — sorted by Games Started descending, 100 rows per page. Cross-filtering is on: clicking a player filters the page's other charts (Games Started / Wins / Losses by date, and Wins / Losses / Draws by player side) to that player.
Cost: Data Studio and the GA4 connector are free. Per-player rows are fine for hundreds to low thousands of players; with many thousands GA may group the long tail into an "(other)" row, which doesn't matter for a table sorted by most games.
