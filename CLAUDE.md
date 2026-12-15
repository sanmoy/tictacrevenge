# Tic Tac Revenge — project guide for Claude

5×5 tic-tac-toe, 4 in a row, with the adjacency twist and a one-time lifeline for Player 2 (always on). Ported from Tic Tac Twist (4×4, `../tictactwist`). Static site: plain HTML/CSS/JS, no build.

Positioning: "you can win". With perfect play X can force a win, but only with the right opening. The computer is very strong; X can beat it by playing really well. **Never reveal the winning opening** in the UI, rules or docs that ship.

## Run
- `python3 -m http.server 8791` from repo root, open http://localhost:8791 (8790 = tictactwist; 8000/8765 used by other local projects).
- `.claude/launch.json` defines the `tictacrevenge` preview config.
- Must be served over HTTP: the computer player runs in a Web Worker. There is no main-thread fallback; under `file://` the page shows a "serve over HTTP" notice (vs Human still works).

## Publish
- GitHub Pages serves `main` (repo root) at https://nascentsoftware.com/tictacrevenge/ — merging to main redeploys (~1 min). Every file in the repo is public there.
- **Bump the `?v=` asset version in index.html on every deploy** (all local css/js includes; game.js passes it on to the worker URL, and the worker to its importScripts).

## Files
- `index.html` / `style.css` — UI shell and styling. Themes = `[data-theme]` variable blocks at the top of style.css (paper default, midnight, sage, mono); 🎨 cycles them, saved in localStorage `ttr-theme`, `?theme=` forces one. Layout: one column on phones/tablet portrait; landscape ≥768×500 puts the board left and options + rules right.
- `rules.js` — **single source of truth** for board rules (`RevengeRules`: N, K, CELLS, WINNING_LINES, isAdjacent, getValidMoves, usesLifeline, findWin). Loaded by game.js, the worker and Node tools.
- `game.js` — state, UI rendering, controls, win highlight, draw/stalemate detection, result dialog, themes. All rule logic goes through `RevengeRules`.
- Landing page: Mode (vs Computer / vs Human), Play As (X First / O Second, default X; vs Computer only), Use Lifeline button, New Game. No lifeline On/Off option: without the lifeline X wins from most openings, which breaks the "you can win" challenge. `lifelineEnabled` stays as a constant `true` (the engine and rules still accept it). One AI level (no difficulty).
- Worker protocol: post `{ id, board, lastMove, turn, lifelineSpent, lifelineEnabled }`, receive `{ id, move, lifelineUsed, value }`. game.js drops replies whose id is stale (game reset) and rejects illegal moves. The engine may take several seconds; the "AI is thinking…" overlay shows after 700 ms.
- `docs/ANALYTICS.md` — Google Analytics 4 (own "Tic Tac Revenge" property 569678892, G-N9WEY9LX4G), anonymous per-browser Player ID (localStorage `ttr-player`), events and custom definitions. **Update it when changing events in game.js, and register new parameters in GA before publishing them.** gtag only loads on nascentsoftware.com; test locally with `?analytics=debug` and read `window.dataLayer`.
- No feedback link yet (unlike tictactwist).

## Engine
`engines/` (versioned engines + books, `registry.js` names the champion), `engine-worker.js` and `tools/` are documented in `docs/ENGINE.md`. **Engine changes follow `docs/ENGINE_VERSIONING.md`**: new `engines/vN.js` copied from the champion, frozen versions (sha256 in the registry) are never edited, promotion only through `tools/bench.js`, results in `docs/ENGINE_LOG.md`.

## Rules (as implemented)
- Cells 0–24, row-major. Win = 4 in a row/column/diagonal (28 lines).
- X always moves first. A player may not play in any cell adjacent (8-neighbourhood) to the opponent's last move.
- Lifeline: O may once play a move that ignores the twist. Playing an adjacent cell as O auto-spends it.
- Board full with no winner → Draw. Side to move has no legal move → Draw ("Stalemate").

## Working conventions
- Investigate and confirm with the user before fixing; reproduce in the browser preview when behaviour is in question.
- Don't commit unless asked.
