// Engine registry — see docs/ENGINE_VERSIONING.md.
// Every AI change ships as a new engines/vN.js + its book. Frozen versions are never edited:
// tools/engines.js refuses to load one whose SHA-256 doesn't match.
// The game plays CHAMPION; ?engine=vN on the page URL loads another registered version (testing).
(function (root) {
    'use strict';
    const REGISTRY = {
        CHAMPION: 'v2',
        versions: {
            v1: {
                description: 'Baseline: exact solver + opening book + decoy openings; when lost, plays the move leaving the fewest winning replies.',
                status: 'retired (beaten by v2, 2026-12-15)',
                engine: 'v1.js', book: 'v1-book.js', bookData: 'v1-book-data.json',
                sha256: {
                    'v1.js': '8d9acb4317f24e4f10114264a0301dd0bb1106c4e8ee9d1d6b768c9e329c8208',
                    'v1-book.js': '6c78ceb1504013f9c21163b3da4f851969550cfe219e7d81cd4c668bc10a84c0',
                    'v1-book-data.json': 'e45c25e8737bf2b4e8ec9bcf29f042ac04be92adb7c85fdc494e609c1ca1343a',
                },
            },
            v2: {
                description: 'Longest defence when lost: drop moves the opponent wins fastest (depth-limited search), never hand over an immediate win, then fewest winning replies. Same in the decoy book (soft mode).',
                status: 'champion (promoted 2026-12-15, docs/ENGINE_LOG.md)',
                engine: 'v2.js', book: 'v2-book.js', bookData: 'v2-book-data.json',
                sha256: {
                    'v2.js': 'f6d6c53e2f260618c2396474cc4996a5a03a710a5877e0ad3d347ce2e444cf39',
                    'v2-book.js': '25e5698557311f0d02e64667553d21f087378af548f229d47467da4343959ab4',
                    'v2-book-data.json': 'a49afad8bc177b2fa010b8a0d756a3bf51286930df69af432416767dd9009845',
                },
            },
        },
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = REGISTRY;
    else root.REVENGE_ENGINES = REGISTRY;
})(typeof self !== 'undefined' ? self : this);
