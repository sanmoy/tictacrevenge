# Engine — how the computer plays

5×5, 4 in a row, twist + one-time O lifeline (always on in the game; the engine also supports lifeline off). The game is too big to solve completely in a browser (about 10¹¹ positions; the openings took up to 30 minutes each on a desktop), so the computer combines three layers:

1. **Opening book** (`engines/vN-book.js`, generated): the computer's move for every position it can face in the first plies, assuming it plays its book moves and the human plays anything. Positions are stored once per symmetry class (the 8 symmetries of the square). Built offline with exact solving.
2. **Exact search** (`engines/vN.js`, in a Web Worker) with a time budget (`TIME_MS` in `engine-worker.js`, 2 s). By the mid-game a full solve is cheap (≤ 0.1 s), so from there the computer plays perfectly.
3. **Heuristic fallback**: if the budget runs out before the position is solved, the best-looking move that does not hand the opponent an immediate win.

## Game-theoretic facts (proved with this engine and an earlier independent solver)

- With the lifeline: X wins only with the right opening; every other opening is an O win. Without the lifeline: X wins from 5 of the 6 opening classes.
- **Never ship the winning opening in UI text or docs**; the book necessarily contains it (as data).

## Current book and measured strength (2026-12-14)

- Book: all positions the computer can face in the first 8 plies, both lifeline settings, both sides, plus the decoy openings (below) — 22,849 entries, `engines/v1-book.js` 432 KB (119 KB gzipped). The main book took ~1 h (dominated by one losing position where the computer computes its most stubborn defence) on 12 cores; the decoys ~12 min.
- **Decoy openings.** As X, the computer opens on a random *losing* cell with probability `DECOY_RATE` (0.5, `engine-worker.js`: winning opening 50%, 12.5% per winning cell; each other cell ~2.4%), otherwise on a winning cell (random among the 4 mirror images), so the winning opening can't be read off its play. The book covers the computer's next 3 moves after each of the 5 losing opening classes (lifeline on only), built in budgeted soft mode (`choosePos` with `winMs`/`softCap`): look for a forced win first (punishes a weak O), else rank moves by how many replies are proven to win for O within a node cap, under a per-move time cap (5 min / 1 min / 15 s at 2 / 4 / 6 pieces). Test at 700 ms: vs an O playing 30% random moves the computer won 9/12; vs the exact-solver opponent (which falls back to a heuristic at early plies it can't solve) it won 4/12; 0 slips, slowest move 103 ms.
- Strength test at a 700 ms budget on an M-series Mac (≈ the 2 s budget on a mid-range phone), exact-solver opponent: computer as X won 12/12; computer as O won 11/12 against random openings (the loss was from X's winning opening) and lost to a perfect X as theory requires; **0 slips** (no won position ever thrown away). Slowest non-book move: 20 ms.
- Difficulty for a human (lifeline on): after the winning opening, X must find the only winning move out of 15, then the only one out of 14, then one of 2 out of 12. Without the lifeline X has more room (7/18, then 1–3 per turn).

## Move choice (`choosePos`)

1. Immediate win → play it.
2. Book hit (any symmetry) → play it. If several symmetries match (a symmetric position, e.g. the empty board), pick one of the mirror-image moves at random, so the opening as X varies over the 4 winning cells.
3. Stage A: for each move (heuristic order, mirror-image moves skipped), null-window search "does this move win?", with growing node caps (2·10⁴ → 3·10⁵ → 4·10⁶ → ∞) until the deadline. First proven win is played.
4. Stage B: no winning move → look for a draw.
5. Stage C: every move loses → **resist**. v1: the move that leaves the opponent the fewest winning replies. **v2 (champion)**: never hand over an immediate win if avoidable, then the **longest defence** (the move after which the opponent needs the most moves to force the win, by iterative deepening of a depth-limited proof search), then fewest winning replies. The decoy book's soft mode applies the same filter. Bench results: [ENGINE_LOG.md](ENGINE_LOG.md).
6. Out of time → heuristic.

## Search (`search`)

Bitboards (25-bit ints for X and O), negamax alpha-beta over win/draw/loss, typed-array two-way transposition table with EXACT/LOWER/UPPER bounds (kept across moves), history heuristic, threat-based ordering. Exact pruning: if the side to move has a legal completing cell it wins; a move after which the opponent has a legal completing cell is skipped (loses).

## Tools

Engines are versioned (`engines/vN.js` + book; `engines/registry.js` names the champion): see [ENGINE_VERSIONING.md](ENGINE_VERSIONING.md) and [ENGINE_LOG.md](ENGINE_LOG.md). This page describes v1; later versions list their changes in the log. All tools take `ENGINE=vN` (default: champion).

- `tools/build-book.js <plies> <workers>` — builds/extends `engines/vN-book-data.json` (resumable; entries keep value, source and solve time; refuses frozen versions; `BOOK_SEED=vM` reuses proven wins/draws). Then `node tools/export-book.js` writes `engines/vN-book.js`.
- `tools/bench.js --a vN --b vM` — promotion gate: both engines vs the same simulated humans from lost positions, plus a head-to-head sanity check (see ENGINE_VERSIONING.md).
- `tools/strength.js <lifeline 1|0> <ai X|O> <games> <timeMs> [seed]` — engine (book + time budget) vs an exact-solver opponent; audits every non-book engine move with the exact solver ("slip" = threw away a win). `OPEN=random` makes the opponent's first move random.
- `tools/solve-opening.js <cell> <lifeline>` — exact value of an opening.
- `tools/depth-profile.js`, `tools/line-profile.js` — solve cost by ply.
