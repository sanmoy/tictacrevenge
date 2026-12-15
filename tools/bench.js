// Engine benchmark (promotion gate) — see docs/ENGINE_VERSIONING.md.
// Engines are compared against the same simulated human opponents, from positions where the
// computer is theoretically lost, because a head-to-head of two near-perfect engines is decided by
// the opening alone. What matters there is how long the computer holds out and how often a slip by
// the human lets it win.
//
// Usage: node --max-old-space-size=6000 tools/bench.js --a v2 --b v1 [--games 24] [--time 700]
//        [--slips 0,0.1,0.2,0.3] [--scenarios lost-o,decoy-x,h2h] [--workers 10] [--seed 1]
//
// Scenarios (lifeline on, as in the game):
//   lost-o   human X opens on a winning cell; computer is O.
//   decoy-x  computer X opens on a decoy (losing) cell; human is O.
//   h2h      a vs b head-to-head from random openings, both colours (sanity: results must follow theory).
// Simulated human ("slip" p): always takes an immediate win; otherwise, while winning, plays a
// random winning move, except with probability p a random safe move (one that doesn't hand the
// computer an immediate win). When not winning, plays its best-valued move. Exact values come from
// the referee solver (the frozen champion's search) with a node cap per move; when the cap is hit
// the human falls back to the heuristic ("fallbacks" in the output).
// Metrics per engine and slip rate: computer W/L/D, average plies when the computer loses
// (longer = more stubborn), "hard turns" per game (human turns where it was winning, had no
// immediate win and at most 2 winning moves), slips by the computer (a won position thrown away),
// and the slowest computer move.
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const ENG = require('./engines');

const args = {}; for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const A = args.a, B = args.b || ENG.REG.CHAMPION;
const GAMES = +(args.games || 24), TIME = +(args.time || 700), SEED = +(args.seed || 1);
const SLIPS = (args.slips || '0,0.1,0.2,0.3').split(',').map(Number);
const SCEN = (args.scenarios || 'lost-o,decoy-x,h2h').split(',');
const WORKERS = +(args.workers || Math.max(1, os.cpus().length - 2));
const CAP = +(args.cap || 3e7);
const CACHE_DIR = path.join(__dirname, '.cache');

// ------------------------------------------------------------------ worker: plays one job
if (args.job) {
  const job = JSON.parse(args.job);
  const REF = ENG.load(ENG.REG.CHAMPION);           // referee = frozen champion's solver
  const E = REF.E, or = E.createEngine({ ttBits: 23 });
  const cacheFile = path.join(CACHE_DIR, `oracle-${REF.version}.json`);
  const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  // exact values stored in the books are facts about positions: seed the cache with them
  for (const v of job.versions.concat(REF.version)) for (const [k, e] of Object.entries(ENG.load(v).bookData))
    if ((e.v === 1 || e.v === 0 || e.v === -1) && !(k in cache)) cache[k] = e.v;
  const fresh = {};
  // exact value of q for the side to move (1/0/-1) or null
  const value = q => {
    const k = E.canonical(q).key;
    if (k in cache) return cache[k];
    const v = or.solvePos(q, CAP);
    if (v !== null) { cache[k] = v; fresh[k] = v; }
    return v;
  };
  const moveVal = (p, m) => or.wins(p, m) ? 1 : (v => v === null ? null : (-v || 0))(value(or.child(p, m)));
  const immWin = q => or.legalMoves(q).some(r => or.wins(q, r));
  let seed = job.seed;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const engines = {}; for (const v of job.versions) { const L = ENG.load(v); engines[v] = { book: L.book, ai: L.E.createEngine({ ttBits: 21 }) }; }
  const START = { xb: 0, ob: 0, last: E.NONE, turn: 1, ll: false };
  const WIN_OPEN = [6, 8, 16, 18];

  // human move; returns { m, winning: bool|null (does m keep/obtain a win), hard, fallback }
  function human(p, slip, winning) {
    const ms = or.legalMoves(p);
    const w = ms.find(m => or.wins(p, m));
    if (w !== undefined) return { m: w, winning: true };
    if (winning) {
      const vals = ms.map(m => moveVal(p, m));
      const wins = ms.filter((m, i) => vals[i] === 1);
      if (wins.length) {
        const hard = wins.length <= 2;
        if (rnd() < slip) {
          const safe = ms.filter(m => !immWin(or.child(p, m)));
          const m = pick(safe.length ? safe : ms);
          return { m, winning: vals[ms.indexOf(m)] === 1 ? true : vals[ms.indexOf(m)] === null ? null : false, hard, slipped: true };
        }
        return { m: pick(wins), winning: true, hard };
      }
      if (vals.every(v => v !== null)) winning = false; // was wrong (should not happen)
    }
    const vals = ms.map(m => moveVal(p, m));
    const known = vals.filter(v => v !== null);
    const best = known.length ? Math.max(...known) : null;
    if (best !== null && (best === 1 || known.length === ms.length))
      return { m: pick(ms.filter((m, i) => vals[i] === best)), winning: best === 1 };
    const pool = ms.filter((m, i) => vals[i] === null || vals[i] === best)
      .filter(m => !immWin(or.child(p, m)));
    const m = (pool.length ? pool : ms).sort((a, b) => or.heuristic(p, b) - or.heuristic(p, a))[0];
    return { m, winning: null, fallback: true };
  }

  // computer (engine ver) vs human with slip rate; start = position after `pre` moves
  function play(ver, slip, comp, pre) {
    const e = engines[ver]; e.ai.clear();
    let p = START; const line = [];
    for (const m of pre) { p = or.child(p, m); line.push(m); }
    let humanWinning = true, compWinning = false;
    const r = { plies: 0, hard: 0, slipsHuman: 0, fallbacks: 0, compSlips: 0, unknownAudit: 0, maxMs: 0, result: 0 };
    for (;;) {
      const ms = or.legalMoves(p);
      if (!ms.length) { r.result = 0; break; }
      let m;
      if (p.turn === comp) {
        const c = e.ai.choosePos(p, { timeMs: TIME, book: e.book, decoyRate: 0 });
        m = c.move; r.maxMs = Math.max(r.maxMs, c.ms);
        if (compWinning) { const v = moveVal(p, m); if (v === null) r.unknownAudit++; else if (v < 1) { r.compSlips++; compWinning = false; } }
      } else {
        const h = human(p, slip, humanWinning);
        m = h.m; if (h.hard) r.hard++; if (h.slipped) r.slipsHuman++; if (h.fallback) r.fallbacks++;
        if (h.winning === true) humanWinning = true;
        else {
          humanWinning = false;
          const q = or.child(p, m);
          if (!or.wins(p, m)) { const v = value(q); compWinning = v === 1; if (v === null) r.unknownAudit++; }
        }
      }
      line.push(m);
      if (or.wins(p, m)) { r.result = p.turn === comp ? 1 : -1; break; }
      p = or.child(p, m);
    }
    r.plies = line.length; r.line = line.join(',');
    return r;
  }

  // head-to-head: a as X vs b as O, from a random opening (X's first move)
  function h2h(vx, vo, open) {
    engines[vx].ai.clear(); engines[vo].ai.clear();
    let p = or.child(START, open); const line = [open];
    for (;;) {
      const ms = or.legalMoves(p); if (!ms.length) return { result: 0, plies: line.length, line: line.join(',') };
      const e = engines[p.turn === 1 ? vx : vo];
      const c = e.ai.choosePos(p, { timeMs: TIME, book: e.book, decoyRate: 0 });
      line.push(c.move);
      if (or.wins(p, c.move)) return { result: p.turn === 1 ? 1 : -1, plies: line.length, line: line.join(','), maxMs: c.ms };
      p = or.child(p, c.move);
    }
  }

  let out;
  if (job.kind === 'lost-o') out = play(job.ver, job.slip, 2, [WIN_OPEN[job.g % 4]]);
  else if (job.kind === 'decoy-x') {
    // the same decoy opening for every engine: cell chosen by game index among non-winning cells
    const decoys = []; for (let c = 0; c < 25; c++) if (!WIN_OPEN.includes(c)) decoys.push(c);
    out = play(job.ver, job.slip, 1, [decoys[job.g % decoys.length]]);
  } else out = h2h(job.vx, job.vo, job.open);
  // merge fresh oracle values into the shared cache (append-only, last writer wins on races)
  if (Object.keys(fresh).length) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const cur = fs.existsSync(cacheFile) ? (() => { try { return JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { return {}; } })() : {};
    Object.assign(cur, fresh); const tmp = cacheFile + '.' + process.pid; fs.writeFileSync(tmp, JSON.stringify(cur)); fs.renameSync(tmp, cacheFile);
  }
  process.stdout.write(JSON.stringify({ ...job, ...out }) + '\n');
  process.exit(0);
}

// ------------------------------------------------------------------ orchestrator
if (!A) { console.error('usage: node tools/bench.js --a vN [--b vM] ...'); process.exit(1); }
const VERS = A === B ? [A] : [A, B];
for (const v of VERS) ENG.load(v); // validates versions and frozen hashes up front
const jobs = [];
for (const kind of SCEN) {
  if (kind === 'h2h') {
    if (A === B) continue;
    for (let g = 0; g < Math.min(GAMES, 25); g++) {
      const open = (g * 7 + SEED) % 25;
      jobs.push({ kind, vx: A, vo: B, open, g, versions: [A, B], seed: SEED * 1000 + g });
      jobs.push({ kind, vx: B, vo: A, open, g, versions: [A, B], seed: SEED * 1000 + g });
    }
    continue;
  }
  for (const slip of SLIPS) for (let g = 0; g < GAMES; g++) for (const ver of VERS)
    jobs.push({ kind, ver, slip, g, versions: [ver], seed: SEED * 100000 + Math.round(slip * 100) * 1000 + g });
}
const results = []; let next = 0, running = 0; const t0 = Date.now();
function launch() {
  while (running < WORKERS && next < jobs.length) {
    const job = jobs[next++]; running++;
    const ch = spawn(process.execPath, ['--max-old-space-size=2500', __filename, '--job', JSON.stringify(job), '--time', String(TIME), '--cap', String(CAP)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = ''; ch.stdout.on('data', d => buf += d);
    ch.on('close', () => {
      running--;
      try { results.push(JSON.parse(buf.trim().split('\n').pop())); } catch { console.error('job failed', JSON.stringify(job)); }
      if (results.length % 10 === 0) console.error(`${results.length}/${jobs.length} jobs, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
      if (next < jobs.length) launch(); else if (!running) report();
    });
  }
}
function report() {
  const lines = [`# bench ${A} vs ${B} — ${new Date().toISOString().slice(0, 10)}, ${GAMES} games per cell, ${TIME} ms/move, seed ${SEED}`, ''];
  for (const kind of SCEN.filter(k => k !== 'h2h')) {
    lines.push(`## ${kind} (${kind === 'lost-o' ? 'human X opens on a winning cell, computer O' : 'computer X opens on a decoy cell, human O'})`, '');
    lines.push('| slip | engine | comp W | comp L | D | avg plies when comp loses | hard turns/game | human slips | comp slips | fallbacks | unknown audits | max ms |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const slip of SLIPS) for (const ver of VERS) {
      const rs = results.filter(r => r.kind === kind && r.slip === slip && r.ver === ver);
      const sum = f => rs.reduce((s, r) => s + f(r), 0);
      const lost = rs.filter(r => r.result === -1);
      lines.push(`| ${slip} | ${ver} | ${sum(r => r.result === 1)} | ${lost.length} | ${sum(r => r.result === 0)} | ${lost.length ? (lost.reduce((s, r) => s + r.plies, 0) / lost.length).toFixed(1) : '-'} | ${(sum(r => r.hard) / rs.length).toFixed(2)} | ${sum(r => r.slipsHuman)} | ${sum(r => r.compSlips)} | ${sum(r => r.fallbacks)} | ${sum(r => r.unknownAudit)} | ${Math.max(...rs.map(r => r.maxMs))} |`);
    }
    lines.push('');
  }
  if (SCEN.includes('h2h')) {
    const rs = results.filter(r => r.kind === 'h2h');
    const disagree = [];
    for (const r of rs.filter(r => r.vx === A)) { const o = rs.find(s => s.vx === B && s.open === r.open); if (o && o.result !== r.result) disagree.push(`open ${r.open}: ${A} as X ${r.result}, ${B} as X ${o.result}`); }
    lines.push(`## h2h (${rs.length} games, both colours, lifeline on)`, '');
    lines.push(`- ${A} as X: ${rs.filter(r => r.vx === A && r.result === 1).length} X wins / ${rs.filter(r => r.vx === A).length}; ${B} as X: ${rs.filter(r => r.vx === B && r.result === 1).length} X wins / ${rs.filter(r => r.vx === B).length}`);
    lines.push(`- same result per opening with colours swapped: ${disagree.length ? 'NO — ' + disagree.join('; ') : 'yes'}`, '');
  }
  lines.push(`(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  const txt = lines.join('\n');
  console.log(txt);
  const outDir = path.join(__dirname, '.cache'); fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `bench-${A}-vs-${B}-seed${SEED}.json`), JSON.stringify(results));
}
launch();
