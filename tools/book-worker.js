// Child process for build-book.js: reads JSON lines {id, p, opts?}, writes {id, move, value, source, ms}.
// opts (decoy openings): { timeMs, winMs, softCap } — budgeted soft mode; default: exact, no time limit.
const E = require('./engines').load().E; // same ENGINE as build-book.js (env is inherited)
const eng = E.createEngine({ ttBits: 24 });
let buf = '';
process.stdin.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const { id, p, opts } = JSON.parse(line);
    // defenceMs caps the longest-defence search in lost positions (engines that support it).
    const r = eng.choosePos(p, opts || { timeMs: Infinity, defenceMs: +(process.env.DEFENCE_MS || 300e3) });
    process.stdout.write(JSON.stringify({ id, move: r.move, value: r.value, source: r.source, ms: r.ms }) + '\n');
  }
});
