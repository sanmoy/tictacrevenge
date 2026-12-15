// Tic Tac Revenge — AI Web Worker.
// Loads the champion engine and its opening book from engines/ (registry.js), or the version
// named by ?engine=vN (testing). See docs/ENGINE.md and docs/ENGINE_VERSIONING.md.
// Message in:  { id, board, lastMove, turn, lifelineSpent, lifelineEnabled }
// Message out: { id, move, lifelineUsed, value, source, ms, engine }
//   value: 1 win / 0 draw / -1 loss / null unknown, from the mover's view.
// The page passes its asset version (?v=...) in the worker URL; reuse it so files never mix.
const params = new URLSearchParams(self.location.search);
const V = params.has('v') ? '?v=' + params.get('v') : '';
importScripts('rules.js' + V, 'engines/registry.js' + V);
const ENGINE_VERSION = REVENGE_ENGINES.versions[params.get('engine')] ? params.get('engine') : REVENGE_ENGINES.CHAMPION;
const ENGINE_INFO = REVENGE_ENGINES.versions[ENGINE_VERSION];
importScripts('engines/' + ENGINE_INFO.engine + V, 'engines/' + ENGINE_INFO.book + V);

const TIME_MS = 2000;                     // per-move search budget (phones are the target)
// Chance that the computer as X opens on a random losing cell instead of a winning one, so the
// winning opening can't be read off its play. The book covers those openings too (decoys).
const DECOY_RATE = 0.5;     // winning opening 50% (12.5% per winning cell), decoy 50% (~2.4% per other cell)
const engine = RevengeEngine.createEngine({ ttBits: 21 }); // ~2M TT slots, ~20 MB

self.onmessage = function (e) {
    const { id, board, lastMove, turn, lifelineSpent, lifelineEnabled } = e.data;
    const r = engine.chooseMove({ board, lastMove, turn, lifelineSpent, lifelineEnabled },
        { timeMs: TIME_MS, book: self.REVENGE_BOOK, decoyRate: DECOY_RATE });
    console.log(`AI ${ENGINE_VERSION} ${turn}: move ${r.move} via ${r.source} in ${r.ms} ms, value ${r.value}`);
    self.postMessage({ id, move: r.move, lifelineUsed: r.lifelineUsed, value: r.value, source: r.source, ms: r.ms, engine: ENGINE_VERSION });
};
