const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { parseUciInfoLine, toWhitePovScore, postProcessEvaluations } = require('../lib/eval-utils');

describe('backend/lib/eval-utils', () => {
    it('parses centipawn UCI info lines', () => {
        const line = 'info depth 24 seldepth 32 score cp -145 nodes 1200000 nps 2500000 pv e7e5';
        assert.deepEqual(parseUciInfoLine(line), {
            depth: 24,
            evalValue: -1.45,
            nps: 2500000
        });
    });

    it('parses mate UCI info lines', () => {
        const line = 'info depth 18 score mate 3 nps 1000000 pv d1h5';
        assert.deepEqual(parseUciInfoLine(line), {
            depth: 18,
            evalValue: 'M3',
            nps: 1000000
        });
    });

    it('ignores non-score lines', () => {
        assert.equal(parseUciInfoLine('bestmove e2e4'), null);
        assert.equal(parseUciInfoLine('info string NNUE loaded'), null);
    });

    it('converts side-to-move scores into White POV', () => {
        const whiteTurnFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1';
        const blackTurnFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

        assert.equal(toWhitePovScore(1.5, whiteTurnFen), 1.5);
        assert.equal(toWhitePovScore(1.5, blackTurnFen), -1.5);
        assert.equal(toWhitePovScore('M3', whiteTurnFen), 'M+3');
        assert.equal(toWhitePovScore('M3', blackTurnFen), 'M-3');
        assert.equal(toWhitePovScore('M-2', blackTurnFen), 'M+2');
    });

    it('post-processes checkmate and forced moves', () => {
        // Fool's mate final position (White is checkmated)
        const fens = [
            'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
            'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
        ];
        const evaluations = [
            { move: 0, eval: 0.2 },
            { move: 1, eval: 0 }
        ];

        postProcessEvaluations(evaluations, fens);
        assert.equal(evaluations[1].eval, 'M-0');
    });
});
