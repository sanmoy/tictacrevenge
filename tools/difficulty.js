// How hard is it for X to win? Follows X's winning lines against the engine's book/resist replies
// and prints, at each X turn, how many X moves keep the forced win (out of all legal moves).
// Usage: node --max-old-space-size=6000 tools/difficulty.js <lifeline 1|0> <openingCell> <lines> [seed]
const fs = require('fs'), path = require('path');
const E = require('../engine.js');
const lifeline = process.argv[2] !== '0', open = +process.argv[3], L = +(process.argv[4] || 3);
let seed = +(process.argv[5] || 1); const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const book = {}; for (const [k, e] of Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'book-data.json'))))) book[k] = e.m;
const ai = E.createEngine({ ttBits: 21 }), oracle = E.createEngine({ ttBits: 24 });
for (let l = 0; l < L; l++) {
  let p = ai.child({ xb: 0, ob: 0, last: E.NONE, turn: 1, ll: !lifeline }, open);
  const line = [open], report = [];
  for (;;) {
    const r = ai.choosePos(p, { timeMs: 5000, book });
    if (r.move < 0) { report.push('stalemate'); break; }
    if (ai.wins(p, r.move)) { report.push('O wins?!'); break; }
    line.push(r.move); p = ai.child(p, r.move);
    const ms = ai.legalMoves(p);
    const win = ms.filter(m => ai.wins(p, m) || oracle.solvePos(oracle.child(p, m), Infinity, -1, 0) === -1);
    report.push(`${win.length}/${ms.length}`);
    const m = win[Math.floor(rnd() * win.length)];
    line.push(m);
    if (ai.wins(p, m)) break;
    p = ai.child(p, m);
  }
  console.log(`line ${line.join(',')}  X winning moves per turn: ${report.join('  ')}`);
}
