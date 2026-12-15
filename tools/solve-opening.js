// Exact value of an opening (X's first move) from X's view. Usage:
//   node --max-old-space-size=4000 tools/solve-opening.js <cell 0-24> <lifeline 1|0> [ttBits]
const E = require('./engines').load().E; // ENGINE=vN, default champion
const cell = +process.argv[2], lifeline = process.argv[3] !== '0';
const eng = E.createEngine({ ttBits: +(process.argv[4] || 24) });
const board = Array(25).fill(null); board[cell] = 'X';
const p = eng.norm({ board, lastMove: cell, turn: 'O', lifelineSpent: false, lifelineEnabled: lifeline });
const t = Date.now();
const v = -eng.solvePos(p);
console.log(`opening ${cell} (${Math.floor(cell / 5)},${cell % 5}) lifeline=${lifeline ? 'on' : 'off'}: ${v > 0 ? 'X wins' : v < 0 ? 'O wins' : 'draw'}  nodes=${eng.nodes().toLocaleString()} time=${((Date.now() - t) / 1000).toFixed(1)}s`);
