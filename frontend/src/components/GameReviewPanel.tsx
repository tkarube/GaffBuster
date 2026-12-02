import type { MoveStats, StatCategory } from '../types/chess';

interface GameReviewPanelProps {
  userStats: MoveStats;
  opponentStats: MoveStats;
}

const STAT_ROWS: Array<{
  key: StatCategory;
  icon: string;
  label: string;
  description: string;
}> = [
  { key: 'brilliant', icon: '!!', label: 'Brilliant', description: 'Eval +2.0+ from balanced' },
  { key: 'great', icon: '!', label: 'Great', description: 'Strong move (+1.0+)' },
  { key: 'best', icon: '★', label: 'Best', description: 'Optimal move (within -0.1)' },
  { key: 'mistake', icon: '?', label: 'Mistake', description: 'Moderate error (-0.8 to -1.5)' },
  { key: 'miss', icon: 'X', label: 'Miss', description: 'Missed chance (-1.5 to -3.0)' },
  { key: 'blunder', icon: '??', label: 'Blunder', description: 'Severe mistake (-3.0 or worse)' }
];

export function GameReviewPanel({ userStats, opponentStats }: GameReviewPanelProps) {
  return (
    <div className="game-review">
      <div className="review-grid">
        <div className="review-col">
          <h4 className="user">YOU</h4>
          {STAT_ROWS.map(({ key, icon, label, description }) => (
            <div className="stat-row" key={key} tabIndex={0} aria-label={`${label}: ${description}`}>
              <span className={`badge ${key}`}>{icon}</span> {userStats[key]}
              <span className="stat-tooltip" role="tooltip">
                <strong className={`stat-tooltip-title ${key}`}>{label}</strong>
                <span className="stat-tooltip-desc">{description}</span>
              </span>
            </div>
          ))}
        </div>
        <div className="review-col">
          <h4 className="opponent">OPPONENT</h4>
          {STAT_ROWS.map(({ key, icon, label, description }) => (
            <div className="stat-row" key={key} tabIndex={0} aria-label={`${label}: ${description}`}>
              <span className={`badge ${key}`}>{icon}</span> {opponentStats[key]}
              <span className="stat-tooltip" role="tooltip">
                <strong className={`stat-tooltip-title ${key}`}>{label}</strong>
                <span className="stat-tooltip-desc">{description}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
