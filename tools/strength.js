// Strength test: the browser engine (book + time-limited search) vs an exact-solver opponent.
// Usage: node --max-old-space-size=6000 tools/strength.js <lifeline 1|0> <ai X|O> <games> <timeMs> [seed] [oppCap]
// Opponent: picks a random move among its best exactly-valued moves (node cap per move; if a
// move can't be solved it falls back to the engine's heuristic). Every non-book AI move is audited
// with the exact solver: a "slip" is a move that throws away a win (or a draw).
// Env: OPEN=random — opponent's first move random. DECOY=1 — AI as X always opens on a decoy
// (losing) cell. OPP_RANDOM=0.3 — opponent plays a random move with that probability (weak human).
const fs = require('fs'), path = require('path');
const E = require('../engine.js');
const lifeline = process.argv[2] !== '0', aiSide = process.argv[3] === 'O' ? 2 : 1;
const G = +(process.argv[4] || 10), TIME = +(process.argv[5] || 700);
let seed = +(process.argv[6] || 1); const OPPCAP = +(process.argv[7] || 3e7);
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = a => a[Math.floor(rnd() * a.length)];
const bookFile = path.join(__dirname, 'book-data.json');
const book = {}; if (fs.existsSync(bookFile)) for (const [k, e] of Object.entries(JSON.parse(fs.readFileSync(bookFile)))) book[k] = e.m;
const ai = E.createEngine({ ttBits: 21 }), oracle = E.createEngine({ ttBits: 24 });

// exact value (mover's view) of playing m in p, or null
function moveVal(p, m, cap) {
  if (oracle.wins(p, m)) return 1;
  const v = oracle.solvePos(oracle.child(p, m), cap); return v === null ? null : (-v || 0);
}
// Known opening values (X's view) from the full proofs, to avoid re-solving ply 0.
const OPEN = { true: { 12: -1, 7: -1, 2: -1, 6: 1, 1: -1, 0: -1 }, false: { 12: 1, 7: 1, 2: -1, 6: 1, 1: 1, 0: 1 } };
const CLASS = c => { const r = Math.min(Math.floor(c / 5), 4 - Math.floor(c / 5)), k = Math.min(c % 5, 4 - c % 5); return Math.min(r, k) * 5 + Math.max(r, k); };

const stats = { aiWin: 0, aiLoss: 0, draw: 0, slips: 0, unknownAudits: 0, src: {}, maxMs: 0, oppFallback: 0, plies: 0 };
for (let g = 0; g < G; g++) {
  ai.clear();
  let p = { xb: 0, ob: 0, last: E.NONE, turn: 1, ll: !lifeline };
  const moves = []; let result = null;
  for (let ply = 0; ; ply++) {
    const ms = ai.legalMoves(p);
    if (!ms.length) { result = 0; break; }
    let m;
    if (p.turn === aiSide) {
      const r = ai.choosePos(p, { timeMs: TIME, book, decoyRate: process.env.DECOY ? 1 : 0 });
      m = r.move; stats.src[r.source] = (stats.src[r.source] || 0) + 1; stats.maxMs = Math.max(stats.maxMs, r.ms);
      if (r.source !== 'book' && r.source !== 'win' && ply >= 4) { // audit
        const before = oracle.solvePos(p, 2e8);
        const after = moveVal(p, m, 2e8);
        if (before === null || after === null) stats.unknownAudits++;
        else if (after < before) { stats.slips++; console.log(`  slip g${g} ply ${ply} ${r.source}: ${before} -> ${after}  line ${moves.join(',')} +${m}`); }
      }
    } else {
      if (process.env.OPP_RANDOM && rnd() < +process.env.OPP_RANDOM) m = pick(ms);
      else if (ply === 0 && process.env.OPEN === "random") m = pick(ms);
      else if (ply === 0) { const best = Math.max(...ms.map(c => OPEN[lifeline][CLASS(c)])); m = pick(ms.filter(c => OPEN[lifeline][CLASS(c)] === best)); }
      else {
        const vals = ms.map(c => moveVal(p, c, OPPCAP));
        const known = vals.filter(v => v !== null);
        const best = known.length ? Math.max(...known) : null;
        const cands = ms.filter((c, i) => vals[i] === best);
        if (best === 1 || (best !== null && known.length === ms.length)) m = pick(cands);
        else { stats.oppFallback++; const unk = ms.filter((c, i) => vals[i] === null || vals[i] === best); m = unk.sort((a, b) => ai.heuristic(p, b) - ai.heuristic(p, a))[0]; }
      }
    }
    const won = ai.wins(p, m); moves.push(m);
    if (won) { result = p.turn; break; }
    p = ai.child(p, m);
  }
  stats.plies += moves.length;
  if (result === 0) stats.draw++; else if (result === aiSide) stats.aiWin++; else stats.aiLoss++;
  console.log(`game ${g}: ${result === 0 ? 'draw' : result === aiSide ? 'AI wins' : 'AI loses'} in ${moves.length} plies: ${moves.join(',')}`);
}
console.log(`lifeline=${lifeline ? 'on' : 'off'} ai=${aiSide === 1 ? 'X' : 'O'} time=${TIME}ms: ` + JSON.stringify(stats));
