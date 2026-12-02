import type { MoveStats, StatCategory } from '../types/chess';

interface GameReviewPanelProps {
  userStats: MoveStats;
  opponentStats: MoveStats;
}

const STAT_ROWS: Array<{ key: StatCategory; icon: string }> = [
  { key: 'brilliant', icon: '!!' },
  { key: 'great', icon: '!' },
  { key: 'best', icon: '★' },
  { key: 'mistake', icon: '?' },
  { key: 'miss', icon: 'X' },
  { key: 'blunder', icon: '??' }
];

export function GameReviewPanel({ userStats, opponentStats }: GameReviewPanelProps) {
  return (
    <div className="game-review">
      <div className="review-grid">
        <div className="review-col">
          <h4 className="user">YOU</h4>
          {STAT_ROWS.map(({ key, icon }) => (
            <div className="stat-row" key={key}>
              <span className={`badge ${key}`}>{icon}</span> {userStats[key]}
            </div>
          ))}
        </div>
        <div className="review-col">
          <h4 className="opponent">OPPONENT</h4>
          {STAT_ROWS.map(({ key, icon }) => (
            <div className="stat-row" key={key}>
              <span className={`badge ${key}`}>{icon}</span> {opponentStats[key]}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
