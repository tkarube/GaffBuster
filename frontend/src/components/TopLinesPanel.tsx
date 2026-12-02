import type { CandidateMove } from '../types/chess';

interface TopLinesPanelProps {
  candidates: CandidateMove[];
  elapsedTime: string;
  onSelectMove: (uciMove: string) => void;
}

export function TopLinesPanel({ candidates, elapsedTime, onSelectMove }: TopLinesPanelProps) {
  return (
    <div className="candidates-list">
      <div className="candidates-header">
        <h3>Top Lines</h3>
        <span className="engine-timer-inline">({elapsedTime})</span>
      </div>
      <div className="arrow-legend">
        <span className="legend-item">
          <span className="dot best"></span>Best
        </span>
        <span className="legend-item">
          <span className="dot second"></span>2nd
        </span>
        <span className="legend-item">
          <span className="dot third"></span>3rd
        </span>
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Move</th>
            <th>Score</th>
          </tr>
        </thead>
        <tbody>
          {[1, 2, 3].map((rank) => {
            const candidate = candidates.find((c) => c.rank === rank);
            if (!candidate) {
              return (
                <tr key={rank} className="empty-row">
                  <td>{rank}</td>
                  <td>-</td>
                  <td>-</td>
                </tr>
              );
            }
            return (
              <tr
                key={rank}
                onClick={() => onSelectMove(candidate.move)}
                style={{ cursor: 'pointer' }}
                title={`Play ${candidate.move} in Research Mode`}
              >
                <td>{rank}</td>
                <td>
                  <strong>{candidate.move}</strong>
                </td>
                <td>{candidate.score}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
