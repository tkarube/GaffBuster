const { Chess } = require('chess.js');

/**
 * Parse a UCI "info" line for depth, score, and nodes-per-second.
 * @param {string} line
 * @returns {{ depth: number | null, evalValue: number | string | null, nps: number | null } | null}
 */
function parseUciInfoLine(line) {
    if (!line || !line.startsWith('info depth') || !line.includes('score')) {
        return null;
    }

    const depthMatch = line.match(/depth (\d+)/);
    const cpMatch = line.match(/score cp (-?\d+)/);
    const mateMatch = line.match(/score mate (-?\d+)/);
    const npsMatch = line.match(/nps (\d+)/);

    let evalValue = null;
    if (cpMatch) {
        evalValue = parseInt(cpMatch[1], 10) / 100;
    } else if (mateMatch) {
        evalValue = `M${mateMatch[1]}`;
    }

    const nps = npsMatch ? parseInt(npsMatch[1], 10) : null;

    return {
        depth: depthMatch ? parseInt(depthMatch[1], 10) : null,
        evalValue,
        nps: nps && nps > 0 ? nps : null
    };
}

/**
 * Convert a Stockfish side-to-move evaluation into White point-of-view.
 * Positive values favor White; negative values favor Black.
 * @param {number | string} evalValue
 * @param {string} fen
 * @returns {number | string}
 */
function toWhitePovScore(evalValue, fen) {
    const turn = fen.split(' ')[1];
    const side = turn === 'w' ? 1 : -1;

    if (typeof evalValue === 'string') {
        const mateIn = parseInt(evalValue.slice(1), 10);
        if (Number.isNaN(mateIn)) return 0;
        const isWhiteWinning = (turn === 'w' && mateIn > 0) || (turn === 'b' && mateIn < 0);
        const mateSign = isWhiteWinning ? '+' : '-';
        return `M${mateSign}${Math.abs(mateIn)}`;
    }

    const score = side * evalValue;
    return Object.is(score, -0) ? 0 : score;
}

/**
 * Post-process game evaluations to normalize checkmate, stalemate,
 * and single-legal-move (forced) positions.
 * @param {Array<{ move: number, fen?: string, eval: number | string }>} evaluations
 * @param {string[]} fens
 * @param {(msg: string) => void} [onError]
 * @returns {Array<{ move: number, fen?: string, eval: number | string }>}
 */
function postProcessEvaluations(evaluations, fens, onError) {
    const evMap = new Map();
    evaluations.forEach((entry) => evMap.set(entry.move, entry));

    for (let i = fens.length - 1; i >= 0; i--) {
        const entry = evMap.get(i);
        if (!entry) continue;

        const fen = fens[i];
        try {
            const tempChess = new Chess(fen);
            if (tempChess.isCheckmate()) {
                const turn = fen.split(' ')[1];
                entry.eval = turn === 'w' ? 'M-0' : 'M+0';
            } else if (tempChess.isDraw() && tempChess.moves().length === 0) {
                entry.eval = 0;
            } else if (tempChess.moves().length === 1) {
                const nextEntry = evMap.get(i + 1);
                if (nextEntry !== undefined) {
                    entry.eval = nextEntry.eval;
                }
            }
        } catch (err) {
            if (onError) {
                onError(`Error post-processing FEN at move ${i}: ${err.message}`);
            }
        }
    }

    return evaluations;
}

module.exports = {
    parseUciInfoLine,
    toWhitePovScore,
    postProcessEvaluations
};
