// Builds the opening book: for every position the AI can face in the first PLIES plies (AI plays
// its book move, the human any legal move), the AI's move. Positions are deduplicated by
// symmetry. Both lifeline variants and both AI sides.
// Usage: ENGINE=vN node tools/build-book.js <plies> <workers>   (writes engines/vN-book-data.json;
// refuses a frozen version). Then ENGINE=vN node tools/export-book.js.
// Decoy openings (AI as X opens on a losing cell on purpose; lifeline on only):
//   DECOYS=0,7 node tools/build-book.js 8 12   — only the given opening cells, budgeted soft mode
//   (Stage A looks for a win, then softResist). Budget per AI move by pieces on board: DECOY_MS.
// Resumable: existing entries in the output file are reused.
const fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const ENG = require('./engines'), I = ENG.info(); ENG.assertWritable(I);
const E = ENG.load(I.version).E;
const PLIES = +process.argv[2] || 6, W = +process.argv[3] || 8;
const OUT = I.bookDataPath;
const eng = E.createEngine({ ttBits: 16 });
const book = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : {}; // canonKey -> {m, v, s, ms}
// BOOK_SEED=v1: reuse another version's entries whose source is in SEED_SOURCES (default 'solve':
// proven wins/draws, which a new version computes identically when its Stages A/B are unchanged).
// Only positions this build actually reaches are copied, so the new book holds no dead entries.
const SEED = process.env.BOOK_SEED ? ENG.load(process.env.BOOK_SEED).bookData : {};
const SEED_SOURCES = (process.env.SEED_SOURCES || 'solve').split(',');
const save = () => fs.writeFileSync(OUT, JSON.stringify(book));

// worker pool
const workers = [], queue = [], pending = new Map(); let nextId = 0;
for (let i = 0; i < W; i++) {
  const w = spawn(process.execPath, ['--max-old-space-size=1500', path.join(__dirname, 'book-worker.js')], { stdio: ['pipe', 'pipe', 'inherit'] });
  w.busy = false; let buf = '';
  w.stdout.on('data', d => { buf += d; let k; while ((k = buf.indexOf('\n')) >= 0) {
    const r = JSON.parse(buf.slice(0, k)); buf = buf.slice(k + 1);
    const job = pending.get(r.id); pending.delete(r.id); w.busy = false; job.resolve(r); pump(); } });
  workers.push(w);
}
function pump() { for (const w of workers) if (!w.busy && queue.length) { const j = queue.shift(); w.busy = true; pending.set(j.id, j); w.stdin.write(JSON.stringify({ id: j.id, p: j.p, opts: j.opts }) + '\n'); } }
const solve = (p, opts) => new Promise(resolve => { queue.push({ id: nextId++, p, opts, resolve }); pump(); });
const DECOYS = process.env.DECOYS ? process.env.DECOYS.split(',').map(Number) : null;
// time budget (ms) per decoy AI move, by pieces on board; win search gets 2/3 of it
const DECOY_MS = Object.assign({ 2: 300e3, 4: 60e3, 6: 15e3 }, JSON.parse(process.env.DECOY_MS || '{}'));
const decoyOpts = q => { const t = DECOY_MS[E.popcount(q.xb) + E.popcount(q.ob)] || 10e3; return { timeMs: t, winMs: t * 2 / 3, softCap: 2e5 }; };

const legal = p => eng.legalMoves(p);
const winsNow = p => legal(p).some(m => eng.wins(p, m));

async function run() {
  const t0 = Date.now();
  const combos = [];
  if (DECOYS) for (const cell of DECOYS) combos.push([true, 1, cell]);
  else for (const lifeline of [true, false]) for (const aiSide of [1, 2]) combos.push([lifeline, aiSide, -1]);
  await Promise.all(combos.map(async ([lifeline, aiSide, decoy]) => {
    let frontier = new Map(); // canonKey -> p, AI to move
    const start = { xb: 0, ob: 0, last: E.NONE, turn: 1, ll: !lifeline };
    // the empty board: AI as X opens; AI as O waits for every human opening.
    // Decoy: AI as X has opened on cell `decoy`; frontier = every human reply.
    let level = decoy >= 0 ? (a => legal(a).map(h => eng.child(a, h)))(eng.child(start, decoy))
      : aiSide === 1 ? [start] : legal(start).map(m => eng.child(start, m));
    for (const q of level) frontier.set(E.canonical(q).key, q);
    for (let ply = decoy >= 0 ? 2 : aiSide === 1 ? 0 : 1; ply < PLIES; ply += 2) {
      const items = [...frontier.entries()].filter(([, q]) => !winsNow(q) && legal(q).length > 0);
      for (const [k] of items) if (!book[k] && SEED[k] && SEED_SOURCES.includes(SEED[k].s)) book[k] = { ...SEED[k], seeded: process.env.BOOK_SEED };
      const todo = items.filter(([k]) => !book[k]);
      const ts = Date.now();
      const tag = `lifeline=${lifeline ? 'on' : 'off'} ai=${aiSide === 1 ? 'X' : 'O'}${decoy >= 0 ? ' decoy=' + decoy : ''} ply ${ply}`;
      console.log(`${tag}: ${items.length} positions, ${todo.length} to solve`);
      let done = 0;
      await Promise.all(todo.map(async ([k, q]) => {
        const r = await solve(q, decoy >= 0 ? decoyOpts(q) : undefined);
        book[k] = { m: E.SYM[E.canonical(q).sym][r.move], v: r.value, s: r.source, ms: r.ms };
        if (++done % 200 === 0) { save(); console.log(`${tag}: ${done}/${todo.length} (${((Date.now() - ts) / 1000).toFixed(0)}s)`); }
      }));
      save();
      console.log(`${tag}: done in ${((Date.now() - ts) / 1000).toFixed(0)}s`);
      // next frontier: AI move, then every human reply
      const next = new Map();
      for (const [k, q] of items) {
        const c = E.canonical(q);
        const m = E.INV[c.sym][book[k].m];
        const a = eng.child(q, m);
        if (eng.wins(q, m)) continue;
        for (const h of legal(a)) {
          if (eng.wins(a, h)) continue;
          const b = eng.child(a, h);
          next.set(E.canonical(b).key, b);
        }
      }
      frontier = next;
    }
  }));
  console.log(`book: ${Object.keys(book).length} entries, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  workers.forEach(w => w.kill());
}
run();
