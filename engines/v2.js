// Tic Tac Revenge — game engine v2 (copy of v1; changed: move choice when lost, see
// "longest defence" below and docs/ENGINE_LOG.md).
// 5x5, 4 in a row, twist (no move adjacent to the opponent's last move), optional O lifeline.
//
// Bitboards: X and O are 25-bit ints. Negamax + alpha-beta over W/D/L values
// (1 win, 0 draw, -1 loss for the side to move) with a typed-array transposition table that
// records EXACT / LOWER / UPPER bounds. TT entries are facts about a position, so the table is
// kept across moves. Searches can be given a node limit and abort cleanly (result null).
//
// Tactical pruning that is exact under the rules:
//  * if the mover has a legal cell completing a line, the position is a win;
//  * a move after which the opponent has a legal completing cell loses (skipped).
// Shared by engine-worker.js (importScripts) and Node tools (require).
(function (root) {
    'use strict';

    const N = 5, K = 4, CELLS = 25, FULL = (1 << CELLS) - 1, NONE = 25;
    const EXACT = 0, LOWER = 1, UPPER = 2;

    const LINES = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
            let m = 0, ok = true;
            for (let i = 0; i < K; i++) {
                const rr = r + dr * i, cc = c + dc * i;
                if (rr < 0 || rr >= N || cc < 0 || cc >= N) { ok = false; break; }
                m |= 1 << (rr * N + cc);
            }
            if (ok) LINES.push(m);
        }
    }
    const LINE_MASKS = Int32Array.from(LINES);
    const NL = LINE_MASKS.length; // 28

    // ADJ[c]: neighbours of c (8-neighbourhood). ADJ[NONE] = 0 (no previous move).
    const ADJ = new Int32Array(CELLS + 1);
    for (let a = 0; a < CELLS; a++) for (let b = 0; b < CELLS; b++) {
        if (a !== b && Math.abs(((a / N) | 0) - ((b / N) | 0)) <= 1 && Math.abs(a % N - b % N) <= 1) ADJ[a] |= 1 << b;
    }
    // Centrality for move ordering (centre high).
    const CENTRAL = new Int32Array(CELLS);
    for (let i = 0; i < CELLS; i++) {
        const r = (i / N) | 0, c = i % N;
        CENTRAL[i] = 4 - Math.max(Math.abs(r - 2), Math.abs(c - 2)) * 2 + (r === 2 || c === 2 ? 0 : 0);
    }
    // Lines through each cell (for threat counting).
    const LINES_OF = Array.from({ length: CELLS }, (_, c) => Int32Array.from(LINES.filter(m => m & (1 << c))));

    // The 8 symmetries of the square: SYM[s][cell] = image of cell; INV[s] = inverse map.
    const SYM = [], INV = [];
    for (let k = 0; k < 8; k++) {
        const f = new Int8Array(CELLS + 1), g = new Int8Array(CELLS + 1);
        for (let i = 0; i < CELLS; i++) {
            let r = (i / N) | 0, c = i % N;
            for (let t = 0; t < (k & 3); t++) [r, c] = [c, N - 1 - r];
            if (k & 4) c = N - 1 - c;
            f[i] = r * N + c;
        }
        f[CELLS] = CELLS; // NONE maps to NONE
        for (let i = 0; i <= CELLS; i++) g[f[i]] = i;
        SYM.push(f); INV.push(g);
    }
    function mapBits(x, f) { let y = 0; for (; x; x &= x - 1) y |= 1 << f[31 - Math.clz32(x & -x)]; return y; }
    // Book key of a position under symmetry k.
    function posKey(p, k = 0) {
        const f = SYM[k];
        return mapBits(p.xb, f).toString(36) + '.' + mapBits(p.ob, f).toString(36) + '.' + f[p.last] + '.' + (p.ll ? 1 : 0);
    }
    // Canonical key (smallest over symmetries) and the symmetry that produces it.
    function canonical(p) {
        let best = null, bk = 0;
        for (let k = 0; k < 8; k++) { const key = posKey(p, k); if (best === null || key < best) { best = key; bk = k; } }
        return { key: best, sym: bk };
    }

    function popcount(x) {
        x -= (x >>> 1) & 0x55555555;
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
        return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
    }
    const ctz = x => 31 - Math.clz32(x & -x);

    // Empty cells that would complete a line for `mine`.
    function threats(mine, empty) {
        let t = 0;
        for (let i = 0; i < NL; i++) {
            const rem = LINE_MASKS[i] & ~mine;
            if ((rem & (rem - 1)) === 0 && (rem & empty)) t |= rem;
        }
        return t;
    }
    // Number of lines that `mine` would have 3 of (with the 4th empty) after playing m.
    function threatGain(mine, empty, m) {
        const ls = LINES_OF[m], nm = mine | (1 << m), ne = empty & ~(1 << m);
        let n = 0, two = 0;
        for (let i = 0; i < ls.length; i++) {
            const L = ls[i];
            const rem = L & ~nm;
            if (rem === 0) return 100;          // completes a line
            if ((rem & ~ne) !== 0) continue;   // line blocked by opponent
            const k = popcount(rem);
            if (k === 1) n++; else if (k === 2) two++;
        }
        return n * 8 + two;
    }

    function createEngine(opts = {}) {
        const BITS = opts.ttBits || 22;            // 2^22 slots ≈ 4M entries (~37 MB)
        const SIZE = 1 << BITS, MASK = SIZE - 1;
        const kA = new Int32Array(SIZE).fill(-1);
        const kB = new Int32Array(SIZE);
        const val = new Uint8Array(SIZE);         // (v+1)*3 + flag
        const work = new Uint8Array(SIZE);        // log2 of subtree size, for replacement
        const history = new Int32Array(2 * CELLS);

        let nodes = 0, limit = Infinity, deadline = Infinity, aborted = false;
        const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

        function clear() { kA.fill(-1); history.fill(0); }

        function slot(a, b) {
            return (Math.imul(a ^ Math.imul(b, 0x9E3779B1), 0x85EBCA6B) >>> (32 - BITS)) & ~1;
        }

        // xb/ob: bitboards; last: opponent's last move (NONE if none); turn: 1 X, 2 O;
        // ll: O's lifeline unavailable (spent or disabled). Previous move did not win.
        function search(xb, ob, last, turn, ll, alpha, beta) {
            if ((++nodes & 4095) === 0 && (nodes > limit || now() > deadline)) aborted = true;
            if (aborted) return 0;
            const me = turn === 1 ? xb : ob, opp = turn === 1 ? ob : xb;
            const empty = FULL & ~(xb | ob);
            const bypass = turn === 2 && !ll;
            const legal = bypass ? empty : empty & ~ADJ[last];
            if (legal === 0) return 0; // stalemate / full board
            if (threats(me, empty) & legal) return 1;

            const a = xb, b = ob | ((last + 1) << 25) | (ll ? 1 << 30 : 0);
            const s = slot(a, b);
            let hit = -1;
            if (kA[s] === a && kB[s] === b) hit = s; else if (kA[s + 1] === a && kB[s + 1] === b) hit = s + 1;
            const alphaOrig = alpha;
            if (hit >= 0) {
                const e = val[hit], v = ((e / 3) | 0) - 1, f = e % 3;
                if (f === EXACT) return v;
                if (f === LOWER) { if (v > alpha) alpha = v; } else if (v < beta) beta = v;
                if (alpha >= beta) return v;
            }
            const n0 = nodes;
            const oppT = threats(opp, empty);
            const oppTurn = 3 - turn;
            // Generate moves that don't hand the opponent an immediate legal win.
            const moves = [], score = [];
            let lm = legal;
            while (lm) {
                const bit = lm & -lm; lm ^= bit;
                const m = ctz(bit);
                const nll = ll || (turn === 2 && (ADJ[last] & bit) !== 0);
                const oppLegal = (oppTurn === 2 && !nll) ? (empty & ~bit) : (empty & ~bit & ~ADJ[m]);
                if (oppT & ~bit & oppLegal) continue; // loses at once
                moves.push(m);
                score.push(threatGain(me, empty, m) * 64 + ((oppT & bit) ? 400 : 0) + CENTRAL[m] * 4 + history[(turn - 1) * CELLS + m]);
            }
            let best;
            if (moves.length === 0) best = -1;
            else {
                // insertion sort by score desc
                for (let i = 1; i < moves.length; i++) {
                    const m = moves[i], sc = score[i]; let j = i - 1;
                    while (j >= 0 && score[j] < sc) { moves[j + 1] = moves[j]; score[j + 1] = score[j]; j--; }
                    moves[j + 1] = m; score[j + 1] = sc;
                }
                best = -2;
                for (let i = 0; i < moves.length; i++) {
                    const m = moves[i], bit = 1 << m;
                    const nll = ll || (turn === 2 && (ADJ[last] & bit) !== 0);
                    const v = turn === 1
                        ? -search(xb | bit, ob, m, 2, nll, -beta, -alpha)
                        : -search(xb, ob | bit, m, 1, nll, -beta, -alpha);
                    if (aborted) return 0;
                    if (v > best) {
                        best = v;
                        if (v > alpha) alpha = v;
                        if (alpha >= beta) { history[(turn - 1) * CELLS + m] += 1; break; }
                    }
                }
                // Losing moves that were skipped count as -1; best is already >= -1 if any searched.
                if (best < -1) best = -1;
            }
            const flag = best <= alphaOrig ? UPPER : best >= beta ? LOWER : EXACT;
            const w = Math.min(255, 31 - Math.clz32(nodes - n0 + 1));
            let t = s;
            if (kA[s] === a && kB[s] === b) t = s;
            else if (kA[s + 1] === a && kB[s + 1] === b) t = s + 1;
            else if (work[s + 1] < work[s]) t = s + 1;
            kA[t] = a; kB[t] = b; val[t] = (best + 1) * 3 + flag; work[t] = w;
            return best;
        }

        // ---- public API (array boards with 'X'/'O'/null) ----
        function toBits(board) {
            let xb = 0, ob = 0;
            for (let i = 0; i < CELLS; i++) {
                if (board[i] === 'X') xb |= 1 << i; else if (board[i] === 'O') ob |= 1 << i;
            }
            return [xb, ob];
        }
        // state: { board, lastMove (-1 none), turn 'X'|'O', lifelineSpent, lifelineEnabled }
        function norm(st) {
            const [xb, ob] = toBits(st.board);
            return {
                xb, ob, last: st.lastMove == null || st.lastMove < 0 ? NONE : st.lastMove, turn: st.turn === 'X' ? 1 : 2,
                ll: st.lifelineEnabled === false || !!st.lifelineSpent,
            };
        }
        function legalMoves(p) {
            const empty = FULL & ~(p.xb | p.ob);
            const legal = (p.turn === 2 && !p.ll) ? empty : empty & ~ADJ[p.last];
            const out = [];
            for (let lm = legal; lm; lm &= lm - 1) out.push(ctz(lm));
            return out;
        }
        function child(p, m) {
            const bit = 1 << m;
            return {
                xb: p.turn === 1 ? p.xb | bit : p.xb, ob: p.turn === 2 ? p.ob | bit : p.ob,
                last: m, turn: 3 - p.turn, ll: p.ll || (p.turn === 2 && (ADJ[p.last] & bit) !== 0),
            };
        }
        function wins(p, m) { return (threats(p.turn === 1 ? p.xb : p.ob, FULL & ~(p.xb | p.ob)) >> m) & 1; }

        // Exact value of a position (side to move). null if the node limit was hit.
        function solvePos(p, nodeLimit = Infinity, alpha = -1, beta = 1, until = Infinity) {
            nodes = 0; limit = nodeLimit; deadline = until; aborted = false;
            const v = search(p.xb, p.ob, p.last, p.turn, p.ll, alpha, beta);
            return aborted ? null : v;
        }
        // Exact value of each legal move (mover's view), or null entries where the limit hit.
        function moveValues(st, nodeLimit = Infinity) {
            const p = norm(st);
            const out = [];
            for (const m of legalMoves(p)) {
                if (wins(p, m)) { out.push({ move: m, value: 1 }); continue; }
                const c = child(p, m);
                const v = solvePos(c, nodeLimit);
                out.push({ move: m, value: v === null ? null : (-v || 0) });
            }
            return out;
        }


        // ---- distance to loss (v2) ----
        // Can the side to move force a win within d of its own moves? true / false, or null when
        // the deadline passed. Exact under the rules (stalemate = draw = not a win). Memo per call.
        let wMemo = null, wDeadline = Infinity, wNodes = 0, wAbort = false;
        function within(xb, ob, last, turn, ll, d) {
            if ((++wNodes & 1023) === 0 && now() > wDeadline) wAbort = true;
            if (wAbort) return false;
            const me = turn === 1 ? xb : ob, opp = turn === 1 ? ob : xb;
            const empty = FULL & ~(xb | ob);
            const legal = (turn === 2 && !ll) ? empty : empty & ~ADJ[last];
            if (threats(me, empty) & legal) return true;
            if (d <= 1 || !legal) return false;
            const key = xb + ',' + ob + ',' + last + ',' + turn + (ll ? 'L' : 'l') + d;
            const c = wMemo.get(key); if (c !== undefined) return c;
            const ms = [];
            for (let lm = legal; lm; lm &= lm - 1) { const m = ctz(lm); ms.push(m); }
            ms.sort((a, b) => threatGain(me, empty, b) - threatGain(me, empty, a));
            let res = false;
            for (const m of ms) {
                const bit = 1 << m;
                const nx = turn === 1 ? xb | bit : xb, no = turn === 2 ? ob | bit : ob;
                const nll = ll || (turn === 2 && (ADJ[last] & bit) !== 0);
                const ne = empty & ~bit, nme = me | bit, nturn = 3 - turn;
                const oLegal = (nturn === 2 && !nll) ? ne : ne & ~ADJ[m];
                if (!oLegal) continue;                         // stalemate: draw
                if (threats(opp, ne) & oLegal) continue;       // opponent completes a line at once
                // with one move left after the reply we need a completing cell the opponent can't take all of
                if (d === 2 && popcount(threats(nme, ne)) < 1) continue;
                let all = true;
                for (let rm = oLegal; rm; rm &= rm - 1) {
                    const r = ctz(rm), rb = 1 << r;
                    const rx = nturn === 1 ? nx | rb : nx, ro = nturn === 2 ? no | rb : no;
                    const rll = nll || (nturn === 2 && (ADJ[m] & rb) !== 0);
                    if (!within(rx, ro, r, turn, rll, d - 1)) { all = false; break; }
                }
                if (wAbort) return false;
                if (all) { res = true; break; }
            }
            wMemo.set(key, res);
            return res;
        }
        function winsWithin(p, d, until = Infinity) {
            wMemo = new Map(); wDeadline = until; wNodes = 0; wAbort = false;
            const r = within(p.xb, p.ob, p.last, p.turn, p.ll, d);
            wMemo = null;
            return wAbort ? null : r;
        }
        // Longest defence: among `moves` (all losing or of unknown value), keep those after which
        // the opponent needs the most moves to force a win. Iterative deepening on d: drop moves
        // the opponent wins within d; stop when one move is left, when the next depth would drop
        // all of them, at maxD, or at the deadline. Returns { moves, depth }.
        function longestDefence(p, moves, until, maxD = 25) {
            let alive = moves.slice(), depth = 0;
            for (let d = 1; d <= maxD && alive.length > 1; d++) {
                const keep = [];
                for (const m of alive) {
                    const r = winsWithin(child(p, m), d, until);
                    if (r === null) return { moves: alive, depth };   // out of time: last full depth
                    if (!r) keep.push(m);
                }
                if (!keep.length) break;                               // all lose within d: alive is best
                alive = keep; depth = d;
            }
            return { moves: alive, depth };
        }

        // ---- move choice (what the AI plays) ----
        function heuristic(p, m) {
            const me = p.turn === 1 ? p.xb : p.ob, opp = p.turn === 1 ? p.ob : p.xb;
            const empty = FULL & ~(p.xb | p.ob);
            return threatGain(me, empty, m) * 4 + threatGain(opp, empty, m) * 3 + CENTRAL[m];
        }
        // Opponent can complete a line right after m (and m doesn't win)?
        function blunders(p, m) {
            const c = child(p, m);
            const empty = FULL & ~(c.xb | c.ob);
            const legal = (c.turn === 2 && !c.ll) ? empty : empty & ~ADJ[c.last];
            return (threats(c.turn === 1 ? c.xb : c.ob, empty) & legal) !== 0;
        }
        // Book move for p. When the position is symmetric (e.g. the empty board), several
        // symmetries match and give mirror-image moves of equal value: pick one at random so
        // the computer's play (notably its opening as X) is not always the same cell.
        function bookMove(p, book) {
            if (!book) return -1;
            const moves = [];
            for (let k = 0; k < 8; k++) {
                const m = book[posKey(p, k)];
                if (m !== undefined) { const mm = INV[k][m]; if (!moves.includes(mm)) moves.push(mm); }
            }
            return moves.length ? moves[Math.floor(Math.random() * moves.length)] : -1;
        }
        // Soft resist (book building for decoy openings, where the computer is losing): rank moves
        // by how many replies are proven to win for the opponent within a node cap per reply
        // (unknown counts half), until the deadline. Best so far is returned.
        function softResist(p, order, until, cap, defUntil = until) {
            const cand = order.filter(m => !blunders(p, m));
            const pool = longestDefence(p, cand.length ? cand : order, defUntil).moves; // v2
            let best = pool[0], bestN = Infinity;
            for (const m of pool) {
                if (now() > until) break;
                const c = child(p, m);
                let n = 0, done = true;
                for (const r of legalMoves(c)) {
                    if (now() > until) { done = false; break; }
                    if (wins(c, r)) { n++; } else {
                        const v = solvePos(child(c, r), cap, -1, 0, until);
                        n += v === null ? 0.5 : v <= -1 ? 1 : 0;
                    }
                    if (n >= bestN) break;
                }
                if (done && n < bestN) { bestN = n; best = m; }
            }
            return best;
        }
        // Choose a move. opts: { timeMs, book, decoyRate, winMs, softCap }.
        // decoyRate: on the empty board as X, chance of opening on a random non-book (losing) cell,
        // so the winning opening can't be read off the computer's play.
        // winMs + softCap: soft mode for book building: look for a win for winMs, then softResist.
        // Returns { move, value, source, lifelineUsed }.
        // value is from the mover's view: 1 win, 0 draw, -1 loss, null unknown.
        function chooseMove(st, opts = {}) { return choosePos(norm(st), opts); }
        function choosePos(p, opts = {}) {
            const t0 = now(), until = t0 + (opts.timeMs || 1500);
            const res = (move, value, source) => ({
                move, value, source, ms: Math.round(now() - t0),
                lifelineUsed: move >= 0 && p.turn === 2 && !p.ll && (ADJ[p.last] & (1 << move)) !== 0,
            });
            const ms = legalMoves(p);
            if (!ms.length) return res(-1, 0, 'none');
            const w = ms.find(m => wins(p, m));
            if (w !== undefined) return res(w, 1, 'win');
            const bm = bookMove(p, opts.book);
            if (bm >= 0 && opts.decoyRate && p.xb === 0 && p.ob === 0 && Math.random() < opts.decoyRate) {
                const win = new Set(); for (let k = 0; k < 8; k++) win.add(SYM[k][bm]);
                const decoys = ms.filter(m => !win.has(m));
                if (decoys.length) return res(decoys[Math.floor(Math.random() * decoys.length)], null, 'decoy');
            }
            if (bm >= 0 && ms.includes(bm)) return res(bm, null, 'book');
            // Moves that are mirror images under a symmetry fixing the position are equivalent.
            const stab = [];
            for (let k = 1; k < 8; k++) if (mapBits(p.xb, SYM[k]) === p.xb && mapBits(p.ob, SYM[k]) === p.ob && SYM[k][p.last] === p.last) stab.push(k);
            const reps = stab.length ? ms.filter(m => stab.every(k => SYM[k][m] >= m)) : ms;
            const order = reps.slice().sort((a, b) => heuristic(p, b) - heuristic(p, a));
            if (ms.length === 1) return res(ms[0], null, 'only');

            // Stage A: look for a winning move (null-window), cheap caps first.
            const soft = opts.winMs !== undefined, untilA = soft ? Math.min(until, t0 + opts.winMs) : until;
            const notWin = new Set();
            for (const cap of [2e4, 3e5, 4e6, Infinity]) {
                for (const m of order) {
                    if (notWin.has(m) || now() > untilA) continue;
                    const v = solvePos(child(p, m), cap, -1, 0, untilA); // child <= -1 ⇔ m wins
                    if (v === null) continue;
                    if (v <= -1) return res(m, 1, 'solve');
                    notWin.add(m);
                }
                if (notWin.size === order.length || now() > untilA) break;
            }
            if (soft) {
                const t = now(); // v2: half of the remaining budget for the longest-defence filter
                return res(softResist(p, order, until, opts.softCap || 2e5, t + (until - t) / 2), null, 'soft');
            }
            if (notWin.size < order.length) {
                // Out of time: best-looking move that is not proven non-winning... prefer safe ones.
                const safe = order.filter(m => !blunders(p, m));
                const pool = safe.length ? safe : order;
                const unk = pool.filter(m => !notWin.has(m));
                return res((unk.length ? unk : pool)[0], null, 'heuristic');
            }
            // Stage B: no win. Find a drawing move (rare in this game).
            const lost = new Set();
            for (const m of order) {
                if (now() > until) break;
                const v = solvePos(child(p, m), Infinity, -1, 1, until);
                if (v === null) break;
                if (v === 0) return res(m, 0, 'solve');
                lost.add(m);
            }
            if (lost.size < order.length) {
                const rest = order.filter(m => !lost.has(m) && !blunders(p, m));
                return res((rest.length ? rest : order)[0], null, 'heuristic');
            }
            // Stage C: every move loses. v2: longest defence first (the opponent needs the most
            // moves to force the win; more chances for a human to slip), never handing over an
            // immediate win if avoidable; then the fewest winning replies (hardest to find), then
            // heuristic. opts.defenceMs caps the longest-defence search (book building).
            const safe = order.filter(m => !blunders(p, m));
            const defUntil = opts.defenceMs !== undefined ? Math.min(until, now() + opts.defenceMs) : until;
            const longest = longestDefence(p, safe.length ? safe : order, defUntil);
            const cands = longest.moves;
            let best = cands[0], bestN = Infinity;
            for (const m of cands) {
                if (now() > until) break;
                const c = child(p, m);
                const replies = legalMoves(c);
                let n = 0, done = true;
                for (const r of replies) {
                    if (wins(c, r)) { n++; continue; }
                    const v = solvePos(child(c, r), Infinity, -1, 0, until); // we (to move) lose?
                    if (v === null) { done = false; break; }
                    if (v <= -1) n++;
                    if (n >= bestN) break;
                }
                if (done && n < bestN) { bestN = n; best = m; }
            }
            return { ...res(best, -1, 'resist'), defence: longest.depth };
        }

        return {
            chooseMove, choosePos, bookMove, heuristic, clear, solvePos, moveValues, norm, legalMoves, child, wins,
            winsWithin, longestDefence,
            nodes: () => nodes, aborted: () => aborted,
            used: () => { let n = 0; for (let i = 0; i < SIZE; i++) if (kA[i] !== -1) n++; return n; },
        };
    }

    const api = { N, K, CELLS, NONE, LINE_MASKS, ADJ, SYM, INV, posKey, canonical, threats, popcount, createEngine };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.RevengeEngine = api;
})(typeof self !== 'undefined' ? self : this);
