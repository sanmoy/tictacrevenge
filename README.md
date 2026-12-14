# Tic Tac Toe Revenge

5×5 tic-tac-toe, 4 in a row wins, with a twist: you can't play next to (even diagonally) your opponent's last move. Player 2 (O) has a one-time lifeline that waives the twist.

**Yes.. You can win.** The computer is very strong, but with perfect play the first player (X) can force a win. Find it.

Play: https://nascentsoftware.com/tictactoerevenge/

## Run locally

Static site, no build. It must be served over HTTP (the computer player runs in a Web Worker):

```sh
python3 -m http.server 8791
```

Open http://localhost:8791.

## Files

- `index.html`, `style.css` — UI and themes.
- `game.js` — game state, rendering, controls; talks to the engine worker.
- `rules.js` — board rules (single source of truth): 28 winning lines, twist, lifeline.
- `engine.js`, `engine-worker.js` — the computer player (see `docs/ENGINE.md`).
- `tools/` — engine/solver tools (Node).

© 2026 AB & SR · All rights reserved
