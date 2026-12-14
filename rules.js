// Tic Tac Toe Revenge — board rules (single source of truth).
// 5x5 board, 4 in a row wins (rows, columns, diagonals: 28 lines).
// Twist: a player may not play in any cell adjacent (8-neighbourhood) to the opponent's last move.
// Lifeline (optional, O only): one move that ignores the twist.
// Cells are indexed 0..24 row-major. Board arrays hold 'X', 'O' or null.
// Shared by game.js (<script>), engine-worker.js (importScripts) and Node tools (require).
(function (root) {
    'use strict';

    const N = 5, K = 4, CELLS = N * N;

    const WINNING_LINES = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
        for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
            const line = [];
            for (let i = 0; i < K; i++) line.push([r + dr * i, c + dc * i]);
            if (line.every(([a, b]) => a >= 0 && a < N && b >= 0 && b < N)) WINNING_LINES.push(line.map(([a, b]) => a * N + b));
        }
    }

    const ADJ = Array.from({ length: CELLS }, (_, a) => Array.from({ length: CELLS }, (_, b) =>
        a !== b && Math.abs(Math.floor(a / N) - Math.floor(b / N)) <= 1 && Math.abs(a % N - b % N) <= 1));

    function isAdjacent(a, b) {
        return a !== -1 && b !== -1 && a !== b && ADJ[a][b];
    }

    // Legal moves for `turn` ('X'/'O') given the opponent's last move. O may ignore the twist
    // while its lifeline is enabled and unspent.
    function getValidMoves(board, opponentLastMove, turn, lifelineSpent, lifelineEnabled = true) {
        const canBypass = lifelineEnabled && turn === 'O' && !lifelineSpent;
        const moves = [];
        for (let i = 0; i < CELLS; i++) {
            if (board[i] !== null) continue;
            if (opponentLastMove === -1 || !ADJ[i][opponentLastMove] || canBypass) moves.push(i);
        }
        return moves;
    }

    // Does this move spend O's lifeline?
    function usesLifeline(move, opponentLastMove, turn) {
        return turn === 'O' && isAdjacent(move, opponentLastMove);
    }

    // { winner: 'X'|'O', line: [cells] } or null.
    function findWin(board) {
        for (const line of WINNING_LINES) {
            const p = board[line[0]];
            if (p && line.every(i => board[i] === p)) return { winner: p, line };
        }
        return null;
    }

    const api = { N, K, CELLS, WINNING_LINES, isAdjacent, getValidMoves, usesLifeline, findWin };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.RevengeRules = api;
})(typeof self !== 'undefined' ? self : this);
