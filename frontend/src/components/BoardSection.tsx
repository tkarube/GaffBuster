import type { CSSProperties } from 'react';
import { Chessboard } from 'react-chessboard';
import type { Arrow, Square } from 'react-chessboard/dist/chessboard/types';
import type {
  BoardOrientation,
  CandidateMove,
  LastMoveSquare,
  PlayersInfo
} from '../types/chess';
import { EvaluationBar } from './EvaluationBar';

const ARROW_COLORS = [
  'rgba(0, 255, 0, 0.8)',
  'rgba(255, 255, 0, 0.6)',
  'rgba(255, 165, 0, 0.4)'
];

interface BoardSectionProps {
  fen: string;
  boardOrientation: BoardOrientation;
  evaluation: string | null;
  candidates: CandidateMove[];
  lastMoveSquare: LastMoveSquare | null;
  currentStatus: string | null;
  players: PlayersInfo;
  currentIndex: number;
  totalMoves: number;
  moveHistory: string[];
  branchingPoint: number | null;
  canResume: boolean;
  onPieceDrop: (sourceSquare: string, targetSquare: string) => boolean;
  onFlipBoard: () => void;
  onGoToMove: (index: number) => void;
  onResume: () => void;
  onReset: () => void;
}

export function BoardSection({
  fen,
  boardOrientation,
  evaluation,
  candidates,
  lastMoveSquare,
  currentStatus,
  players,
  currentIndex,
  totalMoves,
  moveHistory,
  branchingPoint,
  canResume,
  onPieceDrop,
  onFlipBoard,
  onGoToMove,
  onResume,
  onReset
}: BoardSectionProps) {
  const customArrows: Arrow[] = candidates.slice(0, 3).map((c, idx) => [
    c.move.slice(0, 2) as Square,
    c.move.slice(2, 4) as Square,
    ARROW_COLORS[idx]
  ]);

  const customSquareStyles: Record<string, CSSProperties> = lastMoveSquare
    ? {
        [lastMoveSquare.from]: { backgroundColor: 'rgba(255, 255, 0, 0.4)' },
        [lastMoveSquare.to]: { backgroundColor: 'rgba(255, 255, 0, 0.4)' }
      }
    : {};

  return (
    <div className="board-section">
      <div className="board-container">
        <EvaluationBar evaluation={evaluation} boardOrientation={boardOrientation} />
        <div className="board-wrapper" onContextMenu={(e) => e.preventDefault()}>
          <Chessboard
            position={fen}
            boardOrientation={boardOrientation}
            onPieceDrop={(s, t) => onPieceDrop(s, t)}
            animationDuration={300}
            customArrows={customArrows}
            customSquareStyles={customSquareStyles}
          />
          {currentStatus && (
            <div className="game-over-overlay">
              <div className="game-over-badge">{currentStatus}</div>
            </div>
          )}
        </div>
      </div>

      <div className="players-footer">
        <span className="player-name">White: {players.white}</span>
        <span className="vs-divider">vs</span>
        <span className="player-name">Black: {players.black}</span>
      </div>

      <div className="navigation-controls">
        <button onClick={onFlipBoard} className="nav-btn flip-btn">
          Flip Board
        </button>
        <button onClick={() => onGoToMove(0)} className="nav-btn">
          |&lt;
        </button>
        <button
          onClick={() => onGoToMove(currentIndex - 1)}
          disabled={currentIndex === 0}
          className="nav-btn"
        >
          &lt;
        </button>
        <button
          onClick={() => onGoToMove(currentIndex + 1)}
          disabled={currentIndex === totalMoves}
          className="nav-btn"
        >
          &gt;
        </button>
        <button onClick={() => onGoToMove(totalMoves)} className="nav-btn">
          &gt;|
        </button>
        {canResume && (
          <button
            type="button"
            onClick={onResume}
            className="nav-btn resume-btn"
            title="Return to original game"
          >
            Resume
          </button>
        )}
      </div>

      <div className="move-history">
        <h3>
          History {branchingPoint !== null && <span className="branch-badge">(Research Mode)</span>}
        </h3>
        <div className="history-list">
          <span
            className={`move-item ${currentIndex === 0 ? 'active-move' : ''} ${
              branchingPoint === 0 ? 'branch-origin' : ''
            }`}
            onClick={() => onGoToMove(0)}
          >
            Start
          </span>
          {moveHistory.map((move, index) => {
            const isOrigin = index + 1 === branchingPoint;
            const isStart = branchingPoint !== null && index === branchingPoint;
            return (
              <span
                key={index}
                className={`move-item ${index + 1 === currentIndex ? 'active-move' : ''} ${
                  isOrigin ? 'branch-origin' : ''
                } ${isStart ? 'branch-start' : ''}`}
                onClick={() => onGoToMove(index + 1)}
                title={isStart ? 'First move of research branch' : ''}
              >
                {index % 2 === 0 ? `${Math.floor(index / 2) + 1}. ` : ''}
                {move}{' '}
              </span>
            );
          })}
        </div>
      </div>

      <div className="eval-bar-container">
        <div className="eval-info">
          <p>
            Move:{' '}
            <strong>
              {currentIndex} / {totalMoves}
            </strong>
          </p>
        </div>
        <button onClick={onReset} className="btn-reset">
          Reset
        </button>
      </div>
    </div>
  );
}
