// How expensive is an exact solve at ply k? Samples plausible positions (heuristic play with noise)
// and solves them with a node cap. Usage: node tools/depth-profile.js <lifeline 1|0> <samples> <cap>
const E = require('./engines').load().E; // ENGINE=vN, default champion
const lifeline = process.argv[2] !== '0', S = +(process.argv[3] || 20), CAP = +(process.argv[4] || 5e7);
let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const eng = E.createEngine({ ttBits: 22 });
function samplePos(k) {
  for (;;) {
    let p = eng.norm({ board: Array(25).fill(null), lastMove: -1, turn: 'X', lifelineSpent: false, lifelineEnabled: lifeline });
    let ok = true;
    for (let i = 0; i < k; i++) {
      const ms = eng.legalMoves(p);
      if (!ms.length || ms.some(m => eng.wins(p, m))) { ok = false; break; }
      // plausible move: centre-ish/threat-ish with noise
      const empty = 0x1FFFFFF & ~(p.xb | p.ob);
      const sc = ms.map(m => { const mine = p.turn === 1 ? p.xb : p.ob, opp = p.turn === 1 ? p.ob : p.xb;
        return E.threats(mine | (1 << m), empty & ~(1 << m)) ? 3 : 0 + (E.threats(opp, empty) >> m & 1) * 4 + rnd() * 3; });
      let bi = 0; sc.forEach((s, j) => { if (s > sc[bi]) bi = j; });
      p = eng.child(p, ms[bi]);
    }
    if (ok && eng.legalMoves(p).length && !eng.legalMoves(p).some(m => eng.wins(p, m))) return p;
  }
}
for (let k = 4; k <= 16; k += 2) {
  const ns = []; let capped = 0;
  for (let s = 0; s < S; s++) {
    const p = samplePos(k); eng.clear();
    const v = eng.solvePos(p, CAP);
    if (v === null) capped++; else ns.push(eng.nodes());
  }
  ns.sort((a, b) => a - b);
  const q = f => ns.length ? ns[Math.min(ns.length - 1, Math.floor(f * ns.length))].toLocaleString() : '-';
  console.log(`ply ${k}: solved ${ns.length}/${S}  median=${q(0.5)} p90=${q(0.9)} max=${q(1)}  capped(>${CAP.toLocaleString()})=${capped}`);
}
