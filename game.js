// Tic Tac Revenge — client controller.
// 5x5 board, 4 in a row. Board state, UI rendering, event handlers; the computer player runs in
// engine-worker.js. All rule logic comes from rules.js (RevengeRules).

const R = RevengeRules;

// Game state
let board = Array(R.CELLS).fill(null);
let currentPlayer = 'X';   // 'X' always goes first
let gameMode = 'pve';      // 'pve' (vs Computer) | 'pvp' (vs Human, same device)
let humanColor = 'X';      // human's side in vs Computer
let aiColor = 'O';
let lastMove = -1;         // index of the last placed mark
let winner = null;         // 'X', 'O', 'Draw' or null
let winningCells = [];
let isAiThinking = false;
let aiRequestId = 0;       // bumps on every reset so a late AI reply from an old game is ignored
let resultTimer = null;
const AI_MIN_THINK_MS = 450;     // feels less abrupt than an instant reply
const AI_OVERLAY_DELAY_MS = 700; // only show the spinner if the AI is genuinely slow

// Lifeline (Player 2 / O only). Always on: without it X wins far too easily.
const lifelineEnabled = true;
let lifelineSpent = false;   // used in this game
let lifelineActive = false;  // armed by the "Use Lifeline" button for this turn
let statusAnnouncement = ''; // temporary prefix, e.g. "AI used its Lifeline! "
let announceTimer = 0;
let lifelineCell = -1;       // square played with the lifeline (corner flag)
let lifelineBy = '';        // 'AI' / 'you' / 'O', shown on the spent button

// Themes: cycle order = this list. CSS lives in style.css under [data-theme="..."].
// The choice is kept in localStorage ('ttr-theme'); ?theme=<name> forces one (see index.html).
const THEMES = [
    { id: 'paper', label: 'Paper & Ink' },
    { id: 'midnight', label: 'Midnight Citrus' },
    { id: 'sage', label: 'Sage Studio' },
    { id: 'mono', label: 'Mono Pop' },
];

// Computer player (Web Worker). No main-thread fallback: the engine is too slow for the UI thread.
let worker = null;
let engineUnavailable = false;
const NEEDS_HTTP_MSG = 'The computer player needs this page served over HTTP (e.g. python3 -m http.server). vs Human still works.';

document.addEventListener('DOMContentLoaded', () => {
    buildBoard();
    initWorker();
    setupEventListeners();
    resetGame();
});

function buildBoard() {
    const boardContainer = document.getElementById('board');
    boardContainer.innerHTML = '';
    for (let i = 0; i < R.CELLS; i++) {
        const cell = document.createElement('div');
        cell.classList.add('cell');
        cell.setAttribute('data-index', i);
        cell.addEventListener('click', () => handleCellClick(i));
        boardContainer.appendChild(cell);
    }
}

function initWorker() {
    if (location.protocol === 'file:' || typeof Worker === 'undefined') {
        setEngineUnavailable('Web Workers unavailable (file:// or unsupported browser).');
        return;
    }
    try {
        // Same asset version as the page, so the worker never mixes old and new files.
        const v = (document.querySelector('script[src^="game.js"]') || {}).src || '';
        const q = new URLSearchParams(v.includes('?') ? v.slice(v.indexOf('?')) : '');
        const eng = new URLSearchParams(location.search).get('engine'); // testing: ?engine=vN
        if (eng && /^v\d+$/.test(eng)) q.set('engine', eng);
        worker = new Worker('engine-worker.js' + (q.toString() ? '?' + q : ''));
        worker.onmessage = (e) => applyAiMove(e.data);
        worker.onerror = (err) => {
            err.preventDefault && err.preventDefault();
            setEngineUnavailable(err.message || 'Worker failed to load.');
        };
    } catch (e) {
        setEngineUnavailable(e && e.message);
    }
}

function setEngineUnavailable(reason) {
    console.warn('Computer player unavailable:', reason);
    engineUnavailable = true;
    worker = null;
    hideThinking();
    const notice = document.getElementById('notice');
    notice.textContent = NEEDS_HTTP_MSG;
    notice.hidden = false;
    updateUI();
}

function setupEventListeners() {
    // Mode
    const btnPve = document.getElementById('mode-pve');
    const btnPvp = document.getElementById('mode-pvp');
    const pveRows = document.querySelectorAll('.pve-only');
    btnPve.addEventListener('click', () => {
        setActive(btnPve, btnPvp);
        pveRows.forEach(r => { r.hidden = false; });
        gameMode = 'pve';
        resetGame();
    });
    btnPvp.addEventListener('click', () => {
        setActive(btnPvp, btnPve);
        pveRows.forEach(r => { r.hidden = true; });
        gameMode = 'pvp';
        resetGame();
    });

    // Play As (vs Computer)
    const btnPlayX = document.getElementById('play-x');
    const btnPlayO = document.getElementById('play-o');
    btnPlayX.addEventListener('click', () => {
        setActive(btnPlayX, btnPlayO);
        humanColor = 'X';
        aiColor = 'O';
        resetGame();
    });
    btnPlayO.addEventListener('click', () => {
        setActive(btnPlayO, btnPlayX);
        humanColor = 'O';
        aiColor = 'X';
        resetGame();
    });

    // Use Lifeline
    document.getElementById('lifeline-btn').addEventListener('click', () => {
        if (!canUseLifelineNow()) return;
        lifelineActive = !lifelineActive;
        updateUI();
    });

    // Theme button: cycle and remember
    document.getElementById('theme-btn').addEventListener('click', nextTheme);

    // Rules: the star by the title and the "Rules below" link scroll to the rules
    const showRules = (e) => {
        e.preventDefault();
        track('rules_view', { source: e.currentTarget.id === 'rules-star' ? 'star' : 'link' });
        const rules = document.getElementById('rules');
        rules.scrollIntoView({ behavior: 'smooth', block: 'center' });
        rules.classList.add('flash');
        setTimeout(() => rules.classList.remove('flash'), 1200);
    };
    document.getElementById('rules-star').addEventListener('click', showRules);
    document.getElementById('rules-link').addEventListener('click', showRules);

    // Game-over dialog
    document.getElementById('result-new').addEventListener('click', resetGame);
    document.getElementById('result-close').addEventListener('click', hideResult);
    document.getElementById('result').addEventListener('click', (e) => { if (e.target.id === 'result') hideResult(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideResult(); });

    document.getElementById('reset-btn').addEventListener('click', resetGame);
}

function setActive(on, off) {
    on.classList.add('active');
    off.classList.remove('active');
}

function isAiTurn() {
    return gameMode === 'pve' && currentPlayer === aiColor;
}

// The human side to move is O, the lifeline is on and unspent, and the game is live.
function canUseLifelineNow() {
    return lifelineEnabled && !lifelineSpent && !winner && !isAiThinking
        && currentPlayer === 'O' && !isAiTurn();
}

function resetGame() {
    trackAbandoned('new_game'); // no-op unless a game was in progress
    resetGameStats();
    board = Array(R.CELLS).fill(null);
    currentPlayer = 'X';
    lastMove = -1;
    winner = null;
    winningCells = [];
    lifelineSpent = false;
    lifelineActive = false;
    lifelineCell = -1;
    lifelineBy = '';
    statusAnnouncement = '';
    clearTimeout(announceTimer);
    aiRequestId++;
    hideThinking();
    hideResult();
    updateUI();
    if (isAiTurn()) triggerAiMove();
}

function handleCellClick(index) {
    if (winner || isAiThinking || isAiTurn()) return;
    if (board[index] !== null) return;
    const blocked = lastMove !== -1 && R.isAdjacent(index, lastMove);
    if (blocked && !(lifelineActive && canUseLifelineNow())) {
        triggerCellShake(index);
        return;
    }
    executeMove(index);
}

// One-off flash on the lifeline button and row when the lifeline is spent.
function flashLifelineSpent() {
    const row = document.getElementById('lifeline-row');
    row.classList.remove('just-spent');
    row.offsetHeight; // reflow, restarts the animation
    row.classList.add('just-spent');
}

function triggerCellShake(index) {
    const cellEl = document.querySelector(`.cell[data-index="${index}"]`);
    if (cellEl) {
        cellEl.style.animation = 'none';
        cellEl.offsetHeight; // reflow
        cellEl.style.animation = 'shake 0.2s ease-in-out';
    }
}

function executeMove(index) {
    if (board[index] !== null || winner) return;

    if (stats.moves === 0) trackGameStart(index);
    stats.moves++;
    if (gameMode === 'pve' && currentPlayer === humanColor) stats.playerMoves++;

    // Playing a blocked square as O spends the lifeline
    if (lifelineEnabled && R.usesLifeline(index, lastMove, currentPlayer)) {
        lifelineSpent = true;
        lifelineCell = index;
        lifelineBy = gameMode !== 'pve' ? 'O' : currentPlayer === aiColor ? 'AI' : 'you';
        stats.lifeline = gameMode !== 'pve' ? 'o_player' : currentPlayer === aiColor ? 'ai' : 'player';
        statusAnnouncement = gameMode !== 'pve' ? 'Player O used Lifeline! '
            : currentPlayer === aiColor ? 'AI used its Lifeline! ' : 'You used your Lifeline! ';
        clearTimeout(announceTimer);
        announceTimer = setTimeout(() => { statusAnnouncement = ''; updateUI(); }, 4000);
        flashLifelineSpent();
    }
    lifelineActive = false;

    board[index] = currentPlayer;
    lastMove = index;

    const win = R.findWin(board);
    if (win) {
        winner = win.winner;
        winningCells = win.line;
    } else {
        currentPlayer = currentPlayer === 'X' ? 'O' : 'X';
        // Full board, or no legal square for the side to move → Draw
        if (R.getValidMoves(board, lastMove, currentPlayer, lifelineSpent, lifelineEnabled).length === 0) winner = 'Draw';
    }

    updateUI();
    if (winner) { trackGameEnd(); scheduleResult(); }
    else if (isAiTurn()) triggerAiMove();
}

function updateUI() {
    const boardContainer = document.getElementById('board');
    boardContainer.classList.toggle('lifeline-active', lifelineActive);

    document.querySelectorAll('.cell').forEach((cell, idx) => {
        cell.className = 'cell';
        cell.textContent = '';
        if (board[idx] !== null) {
            cell.textContent = board[idx];
            cell.classList.add(board[idx] === 'X' ? 'x-mark' : 'o-mark');
            if (idx === lastMove) cell.classList.add('last-move-cell');
            if (idx === lifelineCell) cell.classList.add('lifeline-cell');
            if (winningCells.includes(idx)) cell.classList.add('winning-cell');
        } else if (!winner) {
            if (lastMove !== -1 && R.isAdjacent(idx, lastMove)) cell.classList.add('blocked-cell');
            else cell.classList.add(currentPlayer === 'X' ? 'x-hover' : 'o-hover');
        }
    });

    // Lifeline button
    const btnLifeline = document.getElementById('lifeline-btn');
    if (lifelineSpent) {
        btnLifeline.disabled = true;
        btnLifeline.textContent = `Used by ${lifelineBy}`;
        btnLifeline.classList.remove('active');
        btnLifeline.classList.add('spent');
    } else if (canUseLifelineNow()) {
        btnLifeline.classList.remove('spent');
        btnLifeline.disabled = false;
        btnLifeline.textContent = lifelineActive ? 'Cancel Lifeline' : 'Use Lifeline';
        btnLifeline.classList.toggle('active', lifelineActive);
    } else {
        btnLifeline.classList.remove('spent');
        btnLifeline.disabled = true;
        btnLifeline.textContent = 'Use Lifeline';
        btnLifeline.classList.remove('active');
    }

    // Status bar
    const statusText = document.getElementById('status-text');
    statusText.parentElement.classList.toggle('announce', !!statusAnnouncement && !winner);
    const turnDot = document.getElementById('turn-dot');
    if (winner) {
        turnDot.style.display = 'none';
        if (winner === 'Draw') statusText.textContent = drawStatusText();
        else if (gameMode === 'pve') statusText.textContent = winner === humanColor
            ? (humanColor === 'X' ? 'Revenge! You win! 🎉' : 'You win! 🎉') : 'The computer wins.';
        else statusText.textContent = `Player ${winner} Wins!`;
    } else {
        turnDot.style.display = 'inline-block';
        turnDot.className = 'turn-dot ' + (currentPlayer === 'X' ? 'x-turn' : 'o-turn');
        if (isAiTurn()) statusText.textContent = engineUnavailable
            ? 'Computer unavailable' : statusAnnouncement + 'AI is thinking…';
        else if (gameMode === 'pve') statusText.textContent = statusAnnouncement + `Your turn (${currentPlayer})`;
        else statusText.textContent = statusAnnouncement + `Player ${currentPlayer}'s Turn`;
    }
}

/* =========================================================================
   COMPUTER PLAYER (engine-worker.js)
   ========================================================================= */

let aiStartedAt = 0;
let overlayTimer = null;

function triggerAiMove() {
    if (engineUnavailable || !worker) { updateUI(); return; }
    isAiThinking = true;
    aiStartedAt = performance.now();
    clearTimeout(overlayTimer);
    overlayTimer = setTimeout(showThinking, AI_OVERLAY_DELAY_MS);
    updateUI();
    worker.postMessage({
        id: aiRequestId,
        board: board.slice(),
        lastMove,
        turn: currentPlayer,
        lifelineSpent,
        lifelineEnabled,
    });
}

// Worker reply { id, move, lifelineUsed, value }. Ignored if the game was reset meanwhile.
function applyAiMove(data) {
    if (data.id !== aiRequestId || gameMode !== 'pve') return;
    const wait = Math.max(0, AI_MIN_THINK_MS - (performance.now() - aiStartedAt));
    setTimeout(() => {
        if (data.id !== aiRequestId) return;
        hideThinking();
        const legal = R.getValidMoves(board, lastMove, currentPlayer, lifelineSpent, lifelineEnabled);
        if (!legal.includes(data.move)) {
            console.error('Engine returned an illegal move:', data);
            document.getElementById('status-text').textContent = 'Engine error: illegal move. Start a new game.';
            return;
        }
        if (stats.moves === 0) stats.aiOpening = data.source === 'decoy' ? 'decoy' : 'winning';
        executeMove(data.move); // spends and announces the lifeline if the move needed it
    }, wait);
}

function showThinking() {
    if (isAiThinking) document.getElementById('thinking-overlay').classList.add('active');
}

function hideThinking() {
    isAiThinking = false;
    clearTimeout(overlayTimer);
    document.getElementById('thinking-overlay').classList.remove('active');
}

/* =========================================================================
   GAME-OVER DIALOG
   ========================================================================= */

// A draw is either a full board or a stalemate (squares left, none legal for the side to move).
function isBoardFull() {
    return board.every(cell => cell !== null);
}

function drawStatusText() {
    return isBoardFull() ? "Board full! It's a Draw." : "Stalemate! It's a Draw.";
}

function scheduleResult() {
    clearTimeout(resultTimer);
    resultTimer = setTimeout(showResult, winner === 'Draw' ? 500 : 900); // let the winning line show first
}

function showResult() {
    if (!winner) return;
    let emoji, title, text;
    if (winner === 'Draw' && isBoardFull()) {
        emoji = '🤝';
        title = "It's a draw!";
        text = 'The board is full and nobody got four in a row.';
    } else if (winner === 'Draw') {
        const stuck = currentPlayer;
        emoji = '🤝';
        title = 'Stalemate!';
        text = gameMode === 'pve'
            ? (stuck === humanColor ? "You have no legal square left, so it's a draw." : "The computer has no legal square left, so it's a draw.")
            : `Player ${stuck} has no legal square left, so it's a draw.`;
    } else if (gameMode === 'pve' && winner === humanColor && humanColor === 'X') {
        emoji = '🎉';
        title = 'Revenge!';
        text = 'You beat the computer. Brilliant play!';
    } else if (gameMode === 'pve' && winner === humanColor) {
        emoji = '🏆';
        title = 'You win!';
        text = 'You beat the computer.';
    } else if (gameMode === 'pve') {
        emoji = '🤖';
        title = 'Computer wins';
        text = humanColor === 'X'
            ? 'It got four in a row. As X you can beat it. Try again?'
            : 'It got four in a row. Try again?';
    } else {
        emoji = '🏆';
        title = `Player ${winner} wins!`;
        text = 'Four in a row. Play again?';
    }
    document.getElementById('result-emoji').textContent = emoji;
    document.getElementById('result-title').textContent = title;
    document.getElementById('result-text').textContent = text;
    document.getElementById('result').hidden = false;
    document.getElementById('result-new').focus();
}

function hideResult() {
    clearTimeout(resultTimer);
    document.getElementById('result').hidden = true;
}

/* =========================================================================
   THEMES
   ========================================================================= */

function nextTheme() {
    const current = document.documentElement.getAttribute('data-theme') || THEMES[0].id;
    const i = THEMES.findIndex(t => t.id === current);
    const next = THEMES[(i + 1) % THEMES.length];
    document.documentElement.setAttribute('data-theme', next.id);
    try { localStorage.setItem('ttr-theme', next.id); } catch (e) { /* private mode: not remembered */ }
    track('theme_change', { theme: next.id });
}

/* =========================================================================
   ANALYTICS (Google Analytics 4, own "Tic Tac Revenge" property)
   index.html loads gtag.js only on nascentsoftware.com and sets the player_id
   user property. Elsewhere events just go to window.dataLayer; add
   ?analytics=debug to also log them to the console.
   Event and parameter list: docs/ANALYTICS.md. Keep the two in sync.
   ========================================================================= */

const GAME_NAME = 'Tic Tac Revenge';
const ANALYTICS_DEBUG = /[?&]analytics=debug/.test(location.search);
let stats = null;

function resetGameStats() {
    stats = { moves: 0, playerMoves: 0, startedAt: 0, lifeline: 'none', firstMove: 0, aiOpening: 'none', reported: false };
}
resetGameStats();

function track(name, params) {
    const p = Object.assign({ game_name: GAME_NAME, player_id: window.TTR_PLAYER_ID || 'unknown' }, params);
    try { if (typeof gtag === 'function') gtag('event', name, p); } catch (e) { /* analytics must never break the game */ }
    if (ANALYTICS_DEBUG) console.log('[analytics]', name, p);
}

// Settings shared by every game event.
function gameContext() {
    const pve = gameMode === 'pve';
    return {
        mode: pve ? 'vs_computer' : 'vs_human',
        player_side: pve ? humanColor : 'both',
        theme: document.documentElement.getAttribute('data-theme') || 'paper',
    };
}

function gameSeconds() {
    return stats.startedAt ? Math.round((Date.now() - stats.startedAt) / 1000) : 0;
}

// Lifetime games started in this browser (stays on the device; not personal data).
function bumpGamesPlayed() {
    let n = 1;
    try { n = (parseInt(localStorage.getItem('ttr-games') || '0', 10) || 0) + 1; localStorage.setItem('ttr-games', String(n)); } catch (e) {}
    return n;
}

// Sent on the first move, so page loads and setting changes don't count as games.
// games_started: 1 is a per-event count, registered as a custom metric for the per-player table.
function trackGameStart(firstCell) {
    stats.startedAt = Date.now();
    stats.firstMove = firstCell + 1;
    stats.gamesPlayed = bumpGamesPlayed();
    stats.ctx = gameContext(); // frozen: a settings change resets the game, so it can't drift
    track('game_start', Object.assign({}, stats.ctx, {
        first_move: stats.firstMove, ai_opening: stats.aiOpening, games_played: stats.gamesPlayed, games_started: 1,
    }));
}

// wins / losses / draws: 1 or 0 per game (vs Computer only), custom metrics for the per-player table.
function trackGameEnd() {
    if (stats.reported || stats.moves === 0) return;
    stats.reported = true;
    const pve = stats.ctx.mode === 'vs_computer';
    let result;
    if (winner === 'Draw') result = 'draw';
    else if (pve) result = winner === humanColor ? 'win' : 'loss';
    else result = winner === 'X' ? 'x_win' : 'o_win';
    track('game_end', Object.assign({}, stats.ctx, {
        result,
        end_reason: winner !== 'Draw' ? 'four_in_row' : isBoardFull() ? 'board_full' : 'stalemate',
        moves: stats.moves,
        player_moves: pve ? stats.playerMoves : stats.moves,
        duration_sec: gameSeconds(),
        lifeline: stats.lifeline,
        first_move: stats.firstMove,
        ai_opening: stats.aiOpening,
        games_played: stats.gamesPlayed,
        wins: pve && result === 'win' ? 1 : 0,
        losses: pve && result === 'loss' ? 1 : 0,
        draws: pve && result === 'draw' ? 1 : 0,
    }));
}

// A game left unfinished: New Game or a settings change ('new_game'), or leaving the page ('page_closed').
function trackAbandoned(how) {
    if (!stats || stats.reported || stats.moves === 0 || winner) return;
    stats.reported = true;
    const p = Object.assign({}, stats.ctx, {
        how,
        moves: stats.moves,
        player_moves: stats.ctx.mode === 'vs_computer' ? stats.playerMoves : stats.moves,
        duration_sec: gameSeconds(),
        lifeline: stats.lifeline,
        first_move: stats.firstMove,
        ai_opening: stats.aiOpening,
        games_played: stats.gamesPlayed,
        abandons: 1,
    });
    if (how === 'page_closed') p.transport_type = 'beacon'; // still delivered while the page unloads
    track('game_abandoned', p);
}
window.addEventListener('pagehide', () => trackAbandoned('page_closed'));
