import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  START_FEN,
  applyLiveEvalToGraph,
  calculateMaterialAdvantage,
  classifyMoveQuality,
  filterCandidates,
  formatEvalScore,
  getEvalColorClass,
  getGraphDisplayEval,
  parseEvalValue,
  parseStockfishScore,
  postProcessGraphData,
  recalculateQualitiesAndStats
} from '../src/utils/evaluation.ts';
import type { GraphPoint } from '../src/types/chess.ts';

describe('frontend/src/utils/evaluation', () => {
  it('parses Stockfish centipawn and mate scores into White POV', () => {
    assert.deepEqual(parseStockfishScore('info depth 20 score cp 125 pv e2e4', 'w'), {
      score: 1.25,
      label: '+1.25'
    });
    assert.deepEqual(parseStockfishScore('info depth 20 score cp 125 pv e7e5', 'b'), {
      score: -1.25,
      label: '-1.25'
    });
    assert.deepEqual(parseStockfishScore('info depth 15 score mate 2 pv d1h5', 'w'), {
      score: 10,
      label: 'M+2'
    });
    assert.deepEqual(parseStockfishScore('info depth 15 score mate 2 pv d8h4', 'b'), {
      score: -10,
      label: 'M-2'
    });
  });

  it('formats numeric evaluation scores consistently', () => {
    assert.equal(formatEvalScore(0), '0.00');
    assert.equal(formatEvalScore(1.5), '+1.50');
    assert.equal(formatEvalScore(-2.345), '-2.35');
    assert.equal(formatEvalScore(10), 'M+');
    assert.equal(formatEvalScore(-10), 'M-');
  });

  it('parses persisted evaluation strings and numbers', () => {
    assert.equal(parseEvalValue('M+3'), 10);
    assert.equal(parseEvalValue('M-1'), -10);
    assert.equal(parseEvalValue('-1.25'), -1.25);
    assert.equal(parseEvalValue(0.75), 0.75);
  });

  it('computes advantage color class relative to user color', () => {
    assert.equal(getEvalColorClass('+1.50', 'w'), 'winning');
    assert.equal(getEvalColorClass('+1.50', 'b'), 'losing');
    assert.equal(getEvalColorClass('M-2', 'b'), 'winning');
    assert.equal(getEvalColorClass('0.00', 'w'), '');
  });

  it('classifies move quality and aggregates user/opponent stats accurately', () => {
    assert.equal(classifyMoveQuality(2.5, 0.0, 1), 'brilliant');
    assert.equal(classifyMoveQuality(-3.5, 0.0, 1), 'blunder');
    assert.equal(classifyMoveQuality(-1.5, 0.0, 2), 'great'); // Black improved by +1.5

    const points: GraphPoint[] = [
      { move: 0, eval: 0.0, quality: 'normal', analyzed: true },
      { move: 1, eval: -3.5, quality: 'normal', analyzed: true }, // White blunder
      { move: 2, eval: -5.0, quality: 'normal', analyzed: true } // Black great move
    ];

    const asWhite = recalculateQualitiesAndStats(points, 'w');
    assert.equal(asWhite.userStats.blunder, 1);
    assert.equal(asWhite.opponentStats.great, 1);

    const asBlack = recalculateQualitiesAndStats(points, 'b');
    assert.equal(asBlack.userStats.great, 1);
    assert.equal(asBlack.opponentStats.blunder, 1);
  });

  it('post-processes checkmate positions', () => {
    const fens = [
      START_FEN,
      'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'
    ];
    const data: GraphPoint[] = [
      { move: 0, eval: 0, analyzed: true },
      { move: 1, eval: 0, analyzed: false }
    ];
    const processed = postProcessGraphData(data, fens);
    assert.equal(processed[1].eval, -10);
    assert.equal(processed[1].analyzed, true);
  });

  it('orients and clamps graph display evaluation based on board orientation', () => {
    assert.equal(getGraphDisplayEval(2.5, 'white'), 2.5);
    assert.equal(getGraphDisplayEval(2.5, 'black'), -2.5);
    assert.equal(getGraphDisplayEval(-3.5, 'white'), -3.5);
    assert.equal(getGraphDisplayEval(-3.5, 'black'), 3.5);
    assert.equal(getGraphDisplayEval(15, 'white'), 10);
    assert.equal(getGraphDisplayEval(15, 'black'), -10);
    assert.equal(getGraphDisplayEval(-15, 'black'), 10);
    assert.equal(Object.is(getGraphDisplayEval(0, 'black'), 0), true);
  });

  it('overlays live evaluation onto the active graph point without mutating original data', () => {
    const base: GraphPoint[] = [
      { move: 0, eval: 0, quality: 'normal', analyzed: true },
      { move: 1, eval: 0.25, quality: 'best', analyzed: true },
      { move: 2, eval: 0, quality: 'normal', analyzed: false }
    ];

    assert.equal(applyLiveEvalToGraph(base, 1, null), base);
    assert.equal(applyLiveEvalToGraph(base, 1, 0.25), base);
    assert.equal(applyLiveEvalToGraph(base, 5, 1.5), base);

    const updated = applyLiveEvalToGraph(base, 2, -1.75);
    assert.notEqual(updated, base);
    assert.equal(base[2].eval, 0);
    assert.equal(base[2].analyzed, false);
    assert.equal(updated[2].eval, -1.75);
    assert.equal(updated[2].analyzed, true);
    assert.equal(updated[1].eval, 0.25);
  });

  it('calculates material balance and filters secondary candidates', () => {
    assert.equal(calculateMaterialAdvantage(START_FEN), 'Equal');
    assert.equal(
      calculateMaterialAdvantage('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBNR w KQkq - 0 1'),
      '-1'
    );

    const filtered = filterCandidates(
      [
        { rank: 1, move: 'e2e4', score: '+1.00' },
        { rank: 2, move: 'd2d4', score: '+0.40' },
        { rank: 3, move: 'a2a3', score: '-0.50' }
      ],
      START_FEN
    );
    assert.deepEqual(
      filtered.map((c) => c.move),
      ['e2e4', 'd2d4']
    );
  });
});
