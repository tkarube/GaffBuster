import type { ReactNode } from 'react';
import type { AnalyzedGameSummary, LocalAnalysisCache } from '../types/chess';
import { getGameAnalysisStatus } from '../utils/game';

export interface GameListItemData {
  id: string;
  label: string;
  dateLabel: string;
  pgn: string;
}

interface GameListSectionProps {
  className: string;
  title: string;
  actionLabel: string;
  loading: boolean;
  items: GameListItemData[];
  emptyMessage?: string;
  selectedGameId: string | null;
  analyzedGames: AnalyzedGameSummary[];
  currentlyAnalyzingGameId: string | null;
  localCacheMap: Record<string, LocalAnalysisCache | null>;
  onAction: () => void;
  onSelectGame: (pgn: string) => void;
  headerExtra?: ReactNode;
  footerExtra?: ReactNode;
}

export function GameListSection({
  className,
  title,
  actionLabel,
  loading,
  items,
  emptyMessage,
  selectedGameId,
  analyzedGames,
  currentlyAnalyzingGameId,
  localCacheMap,
  onAction,
  onSelectGame,
  headerExtra,
  footerExtra
}: GameListSectionProps) {
  return (
    <div className={className}>
      <h3>{title}</h3>
      {headerExtra}
      <button onClick={onAction} disabled={loading}>
        {loading ? '...' : actionLabel}
      </button>
      <div className="games-list">
        {items.length === 0 && emptyMessage ? (
          <div className="no-games">{emptyMessage}</div>
        ) : (
          items.map((item) => {
            const { statusClass, title: statusTitle, symbol } = getGameAnalysisStatus(
              item.id,
              analyzedGames,
              currentlyAnalyzingGameId,
              localCacheMap[item.id] ?? null
            );
            const isSelected = selectedGameId === item.id;

            return (
              <div
                key={item.id}
                className={`game-item ${statusClass} ${isSelected ? 'active' : ''}`}
                onClick={() => onSelectGame(item.pgn)}
              >
                <div className="game-item-info">
                  {item.label}
                  <div className="game-date">{item.dateLabel}</div>
                </div>
                {statusClass && (
                  <span className={`analyzed-status-dot ${statusClass}`} title={statusTitle}>
                    {symbol}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>
      {footerExtra}
    </div>
  );
}
