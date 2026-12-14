// Tic Tac Toe Revenge — AI Web Worker.
// Opening book (book.js) for the first plies, then exact search with a time budget, then a
// heuristic fallback. See docs/ENGINE.md.
// Message in:  { id, board, lastMove, turn, lifelineSpent, lifelineEnabled }
// Message out: { id, move, lifelineUsed, value, source, ms }
//   value: 1 win / 0 draw / -1 loss / null unknown, from the mover's view.
// The page passes its asset version (?v=...) in the worker URL; reuse it so files never mix.
importScripts('rules.js' + self.location.search, 'engine.js' + self.location.search, 'book.js' + self.location.search);

const TIME_MS = 2000;                     // per-move search budget (phones are the target)
// Chance that the computer as X opens on a random losing cell instead of a winning one, so the
// winning opening can't be read off its play. The book covers those openings too (decoys).
const DECOY_RATE = 0.7;     // winning opening 30% (7.5% per winning cell), decoy 70% (~3.3% per other cell)
const engine = RevengeEngine.createEngine({ ttBits: 21 }); // ~2M TT slots, ~20 MB

self.onmessage = function (e) {
    const { id, board, lastMove, turn, lifelineSpent, lifelineEnabled } = e.data;
    const r = engine.chooseMove({ board, lastMove, turn, lifelineSpent, lifelineEnabled },
        { timeMs: TIME_MS, book: self.REVENGE_BOOK, decoyRate: DECOY_RATE });
    console.log(`AI ${turn}: move ${r.move} via ${r.source} in ${r.ms} ms, value ${r.value}`);
    self.postMessage({ id, move: r.move, lifelineUsed: r.lifelineUsed, value: r.value, source: r.source, ms: r.ms });
};
