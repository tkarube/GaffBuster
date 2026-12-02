import type { PlayerColor, WsStatus } from '../types/chess';
import { getEvalColorClass } from '../utils/evaluation';

interface LiveStatsPanelProps {
  evaluation: string | null;
  userColor: PlayerColor | null;
  materialAdvantage: string;
  elapsedTime: string;
  wsStatus: WsStatus;
}

export function LiveStatsPanel({
  evaluation,
  userColor,
  materialAdvantage,
  elapsedTime,
  wsStatus
}: LiveStatsPanelProps) {
  return (
    <div className="live-stats-panel">
      <div className="stat-main">
        <div className="stat-info-group">
          <span className="stat-label">Evaluation</span>
        </div>
        <div className={`stat-value highlight ${getEvalColorClass(evaluation, userColor)}`}>
          {evaluation || '0.00'}
        </div>
      </div>
      <div className="stat-sub">
        <span className="stat-label">Material</span>
        <span className="stat-value">{materialAdvantage}</span>
      </div>
      <div className="stat-timer">
        <span className="engine-timer">Time: {elapsedTime}</span>
        <div className={`ws-status ${wsStatus}`}>
          {wsStatus === 'open'
            ? '● Connected'
            : wsStatus === 'connecting'
              ? '○ Connecting...'
              : '○ Disconnected (Retrying)'}
        </div>
      </div>
    </div>
  );
}
