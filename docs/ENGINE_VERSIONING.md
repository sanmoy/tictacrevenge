# Engine versioning — mandatory process

Same rule as the Chinese checkers project: every change to how the computer plays ships as a **new engine version**, and a version replaces the champion only if the benchmark says it is better. A regression then always traces back to one version.

## Rules
1. **One version = an engine file + its book**: `engines/vN.js`, `engines/vN-book.js` (loaded by the worker), `engines/vN-book-data.json` (the book's source: move, exact value, how it was found, time). Versions never share engine code. `rules.js` is the shared referee for the UI; engines carry their own bitboard rules.
2. **Frozen versions are never edited**, not even for bug fixes. A version is frozen once `engines/registry.js` lists its SHA-256 hashes; `tools/engines.js` refuses to load a frozen version whose files changed, and the book tools refuse to write to one. Fixes go into the next version. Each frozen version also gets a git tag `engine-vN`.
3. **A new version starts as a copy of the champion**; the change is made in the copy only, one idea per version.
4. **Books are built by their own engine**: `ENGINE=vN node tools/build-book.js 8 <workers>`, then the decoys (`DECOYS=...`), then `ENGINE=vN node tools/export-book.js`. `BOOK_SEED=vM` may reuse another version's proven wins/draws (`source: solve`) when the new version's win/draw search is unchanged; this is noted in the log.
5. **Promotion gate** (`tools/bench.js --a vN --b <champion>`). Two near-perfect engines can't be compared head-to-head: the opening decides every game. The bench therefore plays each engine against the same simulated human opponents from positions where the computer is lost (human X after a winning opening; computer X after a decoy opening), at slip rates 0–0.3, same seeds for both. A candidate is promoted only if:
   - **no computer slips** (it never throws away a won position) and the head-to-head results follow theory with colours swapped;
   - **more computer wins** in total over the lost-position scenarios, or equal wins and clearly longer defence (average plies when the computer loses);
   - **move time** stays within budget (max ms per move at the bench time limit).

   Otherwise it is **rejected**: it stays in the repo, frozen, marked `rejected`.
6. **Log every bench run** in [ENGINE_LOG.md](ENGINE_LOG.md): what changed, the result tables, the decision. A promoted version becomes `CHAMPION` in `engines/registry.js`; the game always plays the champion. `?engine=vN` on the page URL loads any registered version for testing.
7. After a promotion goes live, check real games in GA: `game_end` with the human playing X, `first_move` on a winning cell, result `loss` vs `win` and `moves` (docs/ANALYTICS.md).
