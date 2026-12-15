// Cost of choosing a perfect move at each ply along perfect-play lines.
// Usage: node tools/line-profile.js <lifeline 1|0> <seed> <capPerMove>
// From a random X opening + random O reply, each ply: exact value of every legal move (node cap per
// move), then a random move among the best proven ones. Prints total nodes per ply.
const E = require('./engines').load().E; // ENGINE=vN, default champion
const lifeline = process.argv[2] !== '0', CAP = +(process.argv[4] || 5e7);
let seed = +process.argv[3] || 1; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const eng = E.createEngine({ ttBits: 22 });
let p = eng.norm({ board: Array(25).fill(null), lastMove: -1, turn: 'X', lifelineSpent: false, lifelineEnabled: lifeline });
const pick = a => a[Math.floor(rnd() * a.length)];
const path = [];
for (let ply = 0; ply < 2; ply++) { const m = pick(eng.legalMoves(p)); path.push(m); p = eng.child(p, m); }
const out = [];
for (let ply = 2; ; ply++) {
  const ms = eng.legalMoves(p);
  if (!ms.length) { out.push(`ply ${ply}: stalemate`); break; }
  const w = ms.find(m => eng.wins(p, m)); if (w !== undefined) { out.push(`ply ${ply}: immediate win`); break; }
  let total = 0, unknown = 0; const vals = [];
  const t = Date.now();
  for (const m of ms) { const v = eng.solvePos(eng.child(p, m), CAP); total += eng.nodes(); if (v === null) unknown++; vals.push(v === null ? null : -v); }
  const best = Math.max(...vals.filter(v => v !== null), -2);
  const cands = ms.filter((m, i) => vals[i] === best);
  const m = cands.length ? pick(cands) : pick(ms);
  out.push(`ply ${ply}: moves=${ms.length} nodes=${total.toLocaleString()} ms=${Date.now() - t} unknown=${unknown} value=${best}`);
  path.push(m); p = eng.child(p, m);
}
console.log(`seed ${process.argv[3]} lifeline=${lifeline ? 'on' : 'off'} line=${path.join(',')}\n` + out.join('\n'));
