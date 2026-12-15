# Engine log

Process: [ENGINE_VERSIONING.md](ENGINE_VERSIONING.md). Newest first.

## Where things stand
- **Champion: v2** (promoted 2026-12-15). v1 retired, frozen (git tag `engine-v1`).
- Bench: `node --max-old-space-size=6000 tools/bench.js --a vN --b v2 --games 24 --workers 12` (~1 h on 12 cores).

## v2 — longest defence when lost (2026-12-15) — PROMOTED

**Why.** Player feedback: after X's winning opening the computer "gives up". v1 picked, in a lost position, the move leaving the fewest winning replies, ignoring how soon the game ends: e.g. after X6 O17 X7 it played 16, after which X wins in 2 more moves, while 9 holds out for 6. Every v1 game from the winning opening ended at ply 7.

**Change (engines/v2.js, copy of v1).**
- `winsWithin(p, d)`: depth-limited proof search, "can the side to move force a win within d of its own moves" (bitboards, memo per call, deadline).
- `longestDefence`: iterative deepening over the candidate moves, dropping the ones the opponent wins within d, until one is left, all would drop, or time runs out.
- Stage C (every move proven lost): never hand over an immediate win if avoidable → longest defence → fewest winning replies (v1's rule) → heuristic. `opts.defenceMs` caps the depth search (book building: 5 min).
- `softResist` (decoy book, value unknown): same longest-defence filter on half the remaining budget, then v1's counting.
- Win/draw search (Stages A/B) unchanged.

**Book.** Built by v2: `ENGINE=v2 BOOK_SEED=v1 node tools/build-book.js 8 6` (60 min, dominated by O's first reply after the winning opening, as in v1), then `DECOYS=0,1,2,7,12 ... 8 12` (10 min). Proven wins/draws reached by the build were reused from v1 (`BOOK_SEED`, identical Stages A/B); every lost-position move was recomputed. 22,279 entries (175 resist, 610 soft), `v2-book.js` 421 KB / 117 KB gzipped (v1: 432 / 120).

**Bench** (24 games per row, 700 ms/move, seed 1; computer = engine under test).

lost-o — human X opens on a winning cell, computer O:

| human slip rate | engine | comp W | comp L | avg plies when comp loses | hard turns/game | human slips | comp slips | max ms |
|---|---|---|---|---|---|---|---|---|
| 0 | v2 | 0 | 24 | 17.3 | 5.88 | 0 | 0 | 16 |
| 0 | v1 | 0 | 24 | 7.0 | 2.00 | 0 | 0 | 1 |
| 0.1 | v2 | **8** | 16 | 17.0 | 5.08 | 13 | 0 | 5 |
| 0.1 | v1 | 2 | 22 | 7.0 | 1.92 | 2 | 0 | 2 |
| 0.2 | v2 | **11** | 13 | 16.2 | 4.54 | 20 | 0 | 4 |
| 0.2 | v1 | 5 | 19 | 7.0 | 1.83 | 5 | 0 | 0 |
| 0.3 | v2 | **20** | 4 | 15.5 | 2.71 | 28 | 0 | 5 |
| 0.3 | v1 | 12 | 12 | 7.0 | 1.67 | 13 | 0 | 0 |

decoy-x — computer X opens on a decoy (losing) cell, human O (D = draws):

| human slip rate | engine | comp W | comp L | D | avg plies when comp loses | hard turns/game | comp slips | max ms |
|---|---|---|---|---|---|---|---|---|
| 0 | v2 | 9 | 15 | 0 | 17.5 | 2.67 | 0 | 10 |
| 0 | v1 | 9 | 15 | 0 | 11.9 | 1.67 | 0 | 180 |
| 0.1 | v2 | 12 | 11 | 1 | 16.9 | 2.38 | 0 | 12 |
| 0.1 | v1 | 12 | 12 | 0 | 11.7 | 1.29 | 0 | 51 |
| 0.2 | v2 | **16** | 7 | 1 | 17.4 | 2.42 | 0 | 228 |
| 0.2 | v1 | 12 | 12 | 0 | 11.2 | 1.38 | 0 | 65 |
| 0.3 | v2 | 19 | 3 | 2 | 14.7 | 1.42 | 0 | 165 |
| 0.3 | v1 | 18 | 6 | 0 | 10.7 | 1.04 | 0 | 14 |

Head-to-head (24 openings × both colours, lifeline on): v2 as X won 4/24, v1 as X won 4/24; same result per opening with colours swapped (follows theory).

Notes: "hard turns" = human turns where it was winning, had no immediate win and at most 2 winning moves. In decoy-x the "perfect" O can't solve the earliest plies within its node cap and falls back to the heuristic (~19 fallbacks per row for both engines), so slip 0 there is a strong, not perfect, O. Same opponents and seeds for both engines.

**Decision: promote.** 0 computer slips; head-to-head follows theory; more computer wins in total (lost-o 39 vs 19, decoy-x 56 vs 51, plus 4 draws vs 0); games from the winning opening last 15–17 plies instead of 7 with ~3× the hard decisions for the human; moves well within budget.

## v1 — baseline (2026-12-14)
Exact solver + opening book (first 8 plies, both sides, both lifeline settings) + decoy openings; in lost positions, the move leaving the fewest winning replies. Details: [ENGINE.md](ENGINE.md). Baseline bench (same settings, run alone): lost-o computer wins 0/2/5/13 at slip 0/0.1/0.2/0.3, every lost game 7 plies; decoy-x 9/12/13/18.
