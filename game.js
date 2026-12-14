// Tic Tac Toe Revenge — client controller.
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
        worker = new Worker('engine-worker.js' + (v.includes('?') ? v.slice(v.indexOf('?')) : ''));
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
    board = Array(R.CELLS).fill(null);
    currentPlayer = 'X';
    lastMove = -1;
    winner = null;
    winningCells = [];
    lifelineSpent = false;
    lifelineActive = false;
    statusAnnouncement = '';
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

    // Playing a blocked square as O spends the lifeline
    if (lifelineEnabled && R.usesLifeline(index, lastMove, currentPlayer)) {
        lifelineSpent = true;
        statusAnnouncement = gameMode !== 'pve' ? 'Player O used Lifeline! '
            : currentPlayer === aiColor ? 'AI used its Lifeline! ' : 'You used your Lifeline! ';
        setTimeout(() => { statusAnnouncement = ''; updateUI(); }, 3000);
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
    if (winner) scheduleResult();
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
        btnLifeline.textContent = 'Lifeline (Spent)';
        btnLifeline.classList.remove('active');
    } else if (canUseLifelineNow()) {
        btnLifeline.disabled = false;
        btnLifeline.textContent = lifelineActive ? 'Cancel Lifeline' : 'Use Lifeline';
        btnLifeline.classList.toggle('active', lifelineActive);
    } else {
        btnLifeline.disabled = true;
        btnLifeline.textContent = 'Use Lifeline';
        btnLifeline.classList.remove('active');
    }

    // Status bar
    const statusText = document.getElementById('status-text');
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
}
