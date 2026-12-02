import { memo } from 'react';
import type { BoardOrientation } from '../types/chess';

interface EvaluationBarProps {
  evaluation: string | null;
  boardOrientation: BoardOrientation;
}

function getEvalPercentage(evaluation: string | null): number {
  if (!evaluation) return 50;
  if (evaluation.startsWith('M')) {
    return evaluation.includes('+') ? 100 : 0;
  }

  const whitePovScore = parseFloat(evaluation);
  if (Number.isNaN(whitePovScore)) return 50;

  // White winning = 100%, Black winning = 0%
  const percent = 50 + (whitePovScore / 10) * 50;
  return Math.max(0, Math.min(100, percent));
}

export const EvaluationBar = memo(({ evaluation, boardOrientation }: EvaluationBarProps) => {
  return (
    <div
      className={`evaluation-bar${boardOrientation === 'black' ? ' flipped' : ''}`}
      title={`Evaluation: ${evaluation || '0.00'}`}
    >
      <div
        className="evaluation-bar-fill"
        style={{ height: `${getEvalPercentage(evaluation)}%` }}
      />
    </div>
  );
});
