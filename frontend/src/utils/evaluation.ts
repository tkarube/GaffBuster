import { Chess } from 'chess.js';
import type {
  BoardOrientation,
  CandidateMove,
  GraphPoint,
  MoveQuality,
  MoveStats,
  PlayerColor,
  StatCategory
} from '../types/chess';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function createEmptyStats(): MoveStats {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    mistake: 0,
    miss: 0,
    blunder: 0
  };
}

/**
 * Format a numeric White-POV evaluation score for UI display.
 * Positive favors White, negative favors Black, |val| >= 9.9 denotes mate.
 */
export function formatEvalScore(val: number): string {
  if (!Number.isFinite(val) || Math.abs(val) < 0.001) return '0.00';
  if (Math.abs(val) >= 9.9) return val > 0 ? 'M+' : 'M-';
  const sign = val > 0 ? '+' : '-';
  return `${sign}${Math.abs(val).toFixed(2)}`;
}

/**
 * Parse a Stockfish UCI info line into White-POV numeric score and display label.
 */
export function parseStockfishScore(
  line: string,
  turn: PlayerColor
): { score: number; label: string } | null {
  const cpMatch = line.match(/score\s+cp\s+(-?\d+)/);
  const mateMatch = line.match(/score\s+mate\s+(-?\d+)/);
  if (!cpMatch && !mateMatch) return null;

  const side = turn === 'w' ? 1 : -1;

  if (cpMatch) {
    const cp = parseInt(cpMatch[1], 10);
    const score = (side * cp) / 100;
    const label =
      Math.abs(score) < 0.001
        ? '0.00'
        : `${score > 0 ? '+' : '-'}${Math.abs(score).toFixed(2)}`;
    return { score, label };
  }

  const mateIn = parseInt(mateMatch![1], 10);
  // mateIn > 0 means the side to move is delivering mate
  const score = side * (mateIn > 0 ? 10 : -10);
  const mateSym = score > 0 ? '+' : '-';
  return { score, label: `M${mateSym}${Math.abs(mateIn)}` };
}

/**
 * Normalize a persisted evaluation (number or string like "M+3", "-1.25") into a numeric score.
 */
export function parseEvalValue(val: string | number): number {
  if (typeof val === 'string') {
    if (val.startsWith('M+')) return 10;
    if (val.startsWith('M-')) return -10;
    const parsed = parseFloat(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return typeof val === 'number' && !Number.isNaN(val) ? val : 0;
}

/**
 * Classify move quality from White-POV evaluation delta.
 * Odd moveIndex corresponds to White's move; even moveIndex corresponds to Black's move.
 */
export function classifyMoveQuality(
  score: number,
  prevEval: number,
  moveIndex: number
): MoveQuality {
  if (moveIndex <= 0) return 'normal';
  const delta = moveIndex % 2 !== 0 ? score - prevEval : prevEval - score;
  if (delta >= 2.0 && Math.abs(prevEval) < 2.0) return 'brilliant';
  if (delta >= 1.0) return 'great';
  if (delta >= -0.1) return 'best';
  if (delta <= -3.0) return 'blunder';
  if (delta <= -1.5) return 'miss';
  if (delta <= -0.8) return 'mistake';
  return 'normal';
}

/**
 * Increment a non-normal move quality counter in-place.
 */
export function incrementMoveStats(stats: MoveStats, quality: MoveQuality | undefined): void {
  if (!quality || quality === 'normal') return;
  const key: StatCategory = quality;
  stats[key] += 1;
}

/**
 * Recalculate missing ('normal') move qualities and aggregate user/opponent stats.
 */
export function recalculateQualitiesAndStats(
  points: GraphPoint[],
  userColor: PlayerColor | null
): { points: GraphPoint[]; userStats: MoveStats; opponentStats: MoveStats } {
  const updated = points.map((p) => ({ ...p }));
  const userStats = createEmptyStats();
  const opponentStats = createEmptyStats();

  for (let i = 1; i < updated.length; i++) {
    if (!updated[i].analyzed) continue;

    if (!updated[i].quality || updated[i].quality === 'normal') {
      updated[i].quality = classifyMoveQuality(updated[i].eval, updated[i - 1].eval, i);
    }

    const finalQuality = updated[i].quality;
    if (finalQuality && finalQuality !== 'normal') {
      const playerMoved: PlayerColor = i % 2 !== 0 ? 'w' : 'b';
      const target = userColor === playerMoved ? userStats : opponentStats;
      incrementMoveStats(target, finalQuality);
    }
  }

  return { points: updated, userStats, opponentStats };
}

/**
 * Post-process graph points for checkmates, stalemates, and forced single moves.
 */
export function postProcessGraphData(data: GraphPoint[], fens: string[]): GraphPoint[] {
  const processed = data.map((d) => ({ ...d }));
  for (let i = fens.length - 1; i >= 0; i--) {
    if (!processed[i]) continue;

    const fen = fens[i];
    try {
      const chessObj = new Chess(fen);
      if (chessObj.isCheckmate()) {
        processed[i].eval = fen.split(' ')[1] === 'w' ? -10 : 10;
        processed[i].analyzed = true;
      } else if (chessObj.isDraw() && chessObj.moves().length === 0) {
        processed[i].eval = 0;
        processed[i].analyzed = true;
      } else if (chessObj.moves().length === 1) {
        if (processed[i + 1] && processed[i + 1].analyzed) {
          processed[i].eval = processed[i + 1].eval;
          processed[i].analyzed = true;
        }
      }
    } catch (err) {
      console.error('Error post-processing FEN:', err);
    }
  }
  return processed;
}

/**
 * Return 'winning' if the user has the advantage, 'losing' if behind, or '' if equal/unknown.
 */
export function getEvalColorClass(
  val: string | number | null,
  userColor: PlayerColor | null
): 'winning' | 'losing' | '' {
  if (val === null || !userColor) return '';

  let score: number;
  if (typeof val === 'string') {
    if (val.startsWith('M')) {
      const isWhiteWinning = val.includes('+');
      const isWinning =
        (userColor === 'w' && isWhiteWinning) || (userColor === 'b' && !isWhiteWinning);
      return isWinning ? 'winning' : 'losing';
    }
    score = parseFloat(val);
  } else {
    score = val;
  }

  if (Number.isNaN(score) || Math.abs(score) < 0.001) return '';
  const isWinning = (userColor === 'w' && score > 0) || (userColor === 'b' && score < 0);
  return isWinning ? 'winning' : 'losing';
}

/**
 * Compute White-POV material balance from a FEN board placement string.
 */
export function calculateMaterialAdvantage(fen: string): string {
  const values: Record<string, number> = {
    p: 1,
    n: 3,
    b: 3,
    r: 5,
    q: 9,
    P: 1,
    N: 3,
    B: 3,
    R: 5,
    Q: 9
  };

  let white = 0;
  let black = 0;
  const board = fen.split(' ')[0] || '';
  for (const char of board) {
    const pieceVal = values[char];
    if (pieceVal) {
      if (char === char.toUpperCase()) white += pieceVal;
      else black += pieceVal;
    }
  }

  const diff = white - black;
  if (diff === 0) return 'Equal';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

/**
 * Compute the clamped Y-axis value for the evaluation graph based on board orientation.
 * White orientation plots White advantage upward (+); Black orientation plots Black advantage upward (+).
 */
export function getGraphDisplayEval(
  evalScore: number,
  boardOrientation: BoardOrientation
): number {
  const clamped = Math.max(-10, Math.min(10, evalScore));
  if (clamped === 0) return 0;
  return boardOrientation === 'black' ? -clamped : clamped;
}

/**
 * Overlay a live real-time engine evaluation onto the active move index of graph data.
 * Returns the original array reference when no update is needed.
 */
export function applyLiveEvalToGraph(
  data: GraphPoint[],
  currentIndex: number,
  liveScore: number | null
): GraphPoint[] {
  if (liveScore === null || currentIndex < 0 || currentIndex >= data.length) {
    return data;
  }
  const current = data[currentIndex];
  if (current.analyzed && Math.abs(current.eval - liveScore) < 0.001) {
    return data;
  }
  const next = data.slice();
  next[currentIndex] = {
    ...current,
    eval: liveScore,
    analyzed: true
  };
  return next;
}

/**
 * Filter candidate lines so secondary lines stay within 1.0 pawn of the best move.
 */
export function filterCandidates(candidates: CandidateMove[], fen: string): CandidateMove[] {
  if (candidates.length === 0) return [];
  const bestScore = parseFloat(candidates[0].score);
  const isWhiteTurn = fen.includes(' w ');

  return candidates.filter((candidate, idx) => {
    if (idx === 0) return true;
    const currentScore = parseFloat(candidate.score);
    if (Number.isNaN(bestScore) || Number.isNaN(currentScore)) return true;
    const diff = isWhiteTurn ? bestScore - currentScore : currentScore - bestScore;
    return diff <= 1.0;
  });
}
