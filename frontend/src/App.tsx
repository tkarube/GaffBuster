import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

import { getEvalColorClass } from './utils/evaluation';
import { extractGameId, formatPgnDate } from './utils/game';
import { useChessGames } from './hooks/useChessGames';
import { useGameState } from './hooks/useGameState';
import { BoardSection } from './components/BoardSection';
import { EvaluationGraphView } from './components/EvaluationGraph';
import { LiveStatsPanel } from './components/LiveStatsPanel';
import { GameReviewPanel } from './components/GameReviewPanel';
import { TopLinesPanel } from './components/TopLinesPanel';
import { GameListSection, type GameListItemData } from './components/GameListSection';

function App() {
  const [graphHoverIdx, setGraphHoverIdx] = useState<number | null>(null);
  const [graphHoverEval, setGraphHoverEval] = useState<string | null>(null);

  const {
    chessComUsername,
    timezone,
    scanDepth,
    analysisDepth,
    chessComGames,
    loadingGames,
    localGames,
    loadingLocal,
    initialFetchDone,
    analyzedGames,
    localCacheMap,
    confirmClear,
    fetchGames,
    fetchLocalGames,
    refreshLocalCacheEntry,
    clearLocalCache
  } = useChessGames();

  const {
    fen,
    allFens,
    moveHistory,
    lastMoveSquares,
    currentIndex,
    boardOrientation,
    players,
    userColor,
    branchingPoint,
    canResume,
    isPreAnalyzed,
    currentlyAnalyzingGameId,
    selectedGameId,
    stats,
    opponentStats,
    wsStatus,
    evaluation,
    elapsedTime,
    isScanning,
    scanQueueLength,
    currentMoveQuality,
    qualityInfo,
    materialAdvantage,
    filteredCandidates,
    currentStatus,
    currentGraphEval,
    chartData,
    goToMove,
    resumeGame,
    applyUciMove,
    handlePieceDrop,
    flipBoard,
    resetBoard,
    processPgn
  } = useGameState({
    chessComUsername,
    scanDepth,
    analysisDepth,
    onLocalCacheChanged: refreshLocalCacheEntry
  });

  const hasAutoOpenedRef = useRef(false);

  useEffect(() => {
    if (!initialFetchDone || hasAutoOpenedRef.current) return;
    hasAutoOpenedRef.current = true;

    if (selectedGameId !== null || moveHistory.length > 0) return;

    const latestPgn = chessComGames[0]?.pgn || localGames[0]?.pgn;
    if (latestPgn) {
      processPgn(latestPgn);
    }
  }, [
    initialFetchDone,
    chessComGames,
    localGames,
    selectedGameId,
    moveHistory.length,
    processPgn
  ]);

  const handleGraphHover = useCallback((idx: number | null, evalStr: string | null) => {
    setGraphHoverIdx(idx);
    setGraphHoverEval(evalStr);
  }, []);

  const chessComItems: GameListItemData[] = useMemo(
    () =>
      chessComGames.map((g) => ({
        id: extractGameId(g.url),
        label: `${g.white.username} vs ${g.black.username}`,
        dateLabel: new Date(g.end_time * 1000).toLocaleString('en-US', { timeZone: timezone }),
        pgn: g.pgn
      })),
    [chessComGames, timezone]
  );

  const localGameItems: GameListItemData[] = useMemo(
    () =>
      localGames.map((g) => ({
        id: g.id,
        label: `${g.white} vs ${g.black} (${g.result})`,
        dateLabel: formatPgnDate(g.date, g.time, timezone),
        pgn: g.pgn
      })),
    [localGames, timezone]
  );

  return (
    <div className="container">
      <header>
        <h1>Chess Analysis Tool</h1>
      </header>
      <main className="main-content">
        <BoardSection
          fen={fen}
          boardOrientation={boardOrientation}
          evaluation={evaluation}
          candidates={filteredCandidates}
          lastMoveSquare={lastMoveSquares[currentIndex] ?? null}
          currentStatus={currentStatus}
          players={players}
          currentIndex={currentIndex}
          totalMoves={allFens.length - 1}
          moveHistory={moveHistory}
          branchingPoint={branchingPoint}
          canResume={canResume}
          onPieceDrop={handlePieceDrop}
          onFlipBoard={flipBoard}
          onGoToMove={goToMove}
          onResume={resumeGame}
          onReset={resetBoard}
        />

        <div className="sidebar">
          <LiveStatsPanel
            evaluation={evaluation}
            userColor={userColor}
            materialAdvantage={materialAdvantage}
            elapsedTime={elapsedTime}
            wsStatus={wsStatus}
          />

          <div className="graph-container">
            <div className="graph-header">
              <div className="graph-title-group">
                <h3>Evaluation Graph</h3>
              </div>
              <div className="graph-header-right">
                <span
                  className={`graph-eval-indicator-external ${getEvalColorClass(
                    graphHoverEval || currentGraphEval,
                    userColor
                  )}`}
                >
                  {graphHoverEval || currentGraphEval || '-.--'}
                </span>
                <span className="graph-move-indicator-external">
                  {graphHoverIdx !== null ? graphHoverIdx : currentIndex} / {allFens.length - 1}
                </span>
              </div>
            </div>

            <div className="graph-canvas-box">
              <EvaluationGraphView
                data={chartData}
                currentIndex={currentIndex}
                onJump={goToMove}
                branchingPoint={branchingPoint}
                userColor={userColor}
                boardOrientation={boardOrientation}
                onHover={handleGraphHover}
              />
            </div>

            {isScanning !== false ? (
              <div className="scanning-status-under">
                <span className="scanning-badge">
                  <span className="scanning-dot"></span>
                  Scanning... ({scanQueueLength} left)
                </span>
              </div>
            ) : (
              isPreAnalyzed &&
              (branchingPoint === null || currentIndex <= branchingPoint) && (
                <div className="scanning-status-under">
                  <span className={`scanning-badge ${isPreAnalyzed >= 30 ? 'deep' : 'regular'}`}>
                    Pre-Analyzed (Depth {isPreAnalyzed})
                  </span>
                </div>
              )
            )}

            <div className="quality-indicator-wrapper">
              {qualityInfo && (
                <div className={`move-quality-box ${currentMoveQuality}`}>
                  <span className="quality-icon">{qualityInfo.icon}</span>
                  <span className="quality-text">{qualityInfo.label}</span>
                </div>
              )}
            </div>
          </div>

          <GameReviewPanel userStats={stats} opponentStats={opponentStats} />

          <TopLinesPanel
            candidates={filteredCandidates}
            elapsedTime={elapsedTime}
            onSelectMove={applyUciMove}
          />

          <GameListSection
            className="chess-com-import"
            title={`Chess.com Import${chessComUsername ? ` (${chessComUsername})` : ''}`}
            actionLabel="Fetch Recent Games"
            loading={loadingGames}
            items={chessComItems}
            selectedGameId={selectedGameId}
            analyzedGames={analyzedGames}
            currentlyAnalyzingGameId={currentlyAnalyzingGameId}
            localCacheMap={localCacheMap}
            onAction={() => void fetchGames()}
            onSelectGame={processPgn}
            headerExtra={
              <div className="import-legend">
                <span className="analyzed-status-dot backend">●</span> Deep Analysis (Depth ≥30)
                <span className="analyzed-status-dot local import-legend-spacer">●</span> Quick
                Analysis (Depth &lt;30)
              </div>
            }
          />

          <GameListSection
            className="local-games-import"
            title="Local Saved Games"
            actionLabel="Refresh Local Games"
            loading={loadingLocal}
            items={localGameItems}
            emptyMessage="No local games found"
            selectedGameId={selectedGameId}
            analyzedGames={analyzedGames}
            currentlyAnalyzingGameId={currentlyAnalyzingGameId}
            localCacheMap={localCacheMap}
            onAction={() => void fetchLocalGames()}
            onSelectGame={processPgn}
            footerExtra={
              <div className="clear-cache-section">
                <button
                  onClick={clearLocalCache}
                  className={`btn-clear-cache${confirmClear ? ' confirm' : ''}`}
                >
                  {confirmClear
                    ? 'Are you sure? Click again to Clear'
                    : 'Clear Browser Analysis Cache'}
                </button>
              </div>
            }
          />
        </div>
      </main>
    </div>
  );
}

export default App;
