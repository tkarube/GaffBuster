import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import './App.css';

import type {
  BackendAnalysisResponse,
  BoardOrientation,
  GraphPoint,
  LastMoveSquare,
  MoveStats,
  OriginalGameSnapshot,
  PlayerColor,
  PlayersInfo
} from './types/chess';
import {
  START_FEN,
  calculateMaterialAdvantage,
  createEmptyStats,
  filterCandidates,
  formatEvalScore,
  getEvalColorClass,
  incrementMoveStats,
  parseEvalValue,
  postProcessGraphData,
  recalculateQualitiesAndStats
} from './utils/evaluation';
import {
  extractGameId,
  formatPgnDate,
  getGameStatusMessage,
  getQualityDisplayInfo,
  playUciMoveOnFen,
  readLocalAnalysis,
  removeLocalAnalysis
} from './utils/game';
import { useAnalysisSocket } from './hooks/useAnalysisSocket';
import { useChessGames } from './hooks/useChessGames';
import { BoardSection } from './components/BoardSection';
import { EvaluationGraphView } from './components/EvaluationGraph';
import { LiveStatsPanel } from './components/LiveStatsPanel';
import { GameReviewPanel } from './components/GameReviewPanel';
import { TopLinesPanel } from './components/TopLinesPanel';
import { GameListSection, type GameListItemData } from './components/GameListSection';

function App() {
  const [fen, setFen] = useState(START_FEN);
  const [allFens, setAllFens] = useState<string[]>([START_FEN]);
  const [moveHistory, setMoveHistory] = useState<string[]>([]);
  const [lastMoveSquares, setLastMoveSquares] = useState<Array<LastMoveSquare | null>>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pgnResult, setPgnResult] = useState<string | null>(null);
  const [boardOrientation, setBoardOrientation] = useState<BoardOrientation>('white');
  const [players, setPlayers] = useState<PlayersInfo>({ white: 'White', black: 'Black' });
  const [userColor, setUserColor] = useState<PlayerColor | null>(null);
  const [branchingPoint, setBranchingPoint] = useState<number | null>(null);

  const [isPreAnalyzed, setIsPreAnalyzed] = useState<number | false>(false);
  const [currentlyAnalyzingGameId, setCurrentlyAnalyzingGameId] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);

  const [graphHoverIdx, setGraphHoverIdx] = useState<number | null>(null);
  const [graphHoverEval, setGraphHoverEval] = useState<string | null>(null);

  const [graphData, setGraphData] = useState<GraphPoint[]>([
    { move: 0, eval: 0, quality: 'normal', analyzed: true }
  ]);
  const [stats, setStats] = useState<MoveStats>(() => createEmptyStats());
  const [opponentStats, setOpponentStats] = useState<MoveStats>(() => createEmptyStats());

  const allFensRef = useRef<string[]>([START_FEN]);
  const graphDataRef = useRef<GraphPoint[]>([
    { move: 0, eval: 0, quality: 'normal', analyzed: true }
  ]);
  const originalGraphDataRef = useRef<GraphPoint[]>([]);
  const originalGameRef = useRef<OriginalGameSnapshot | null>(null);
  const statsRef = useRef<MoveStats>(createEmptyStats());
  const opponentStatsRef = useRef<MoveStats>(createEmptyStats());
  const currentGameIdRef = useRef<string | null>(null);
  const lastPgnRef = useRef<string>('');

  const {
    chessComUsername,
    timezone,
    scanDepth,
    analysisDepth,
    chessComGames,
    loadingGames,
    localGames,
    loadingLocal,
    analyzedGames,
    localCacheMap,
    confirmClear,
    fetchGames,
    fetchLocalGames,
    refreshLocalCacheEntry,
    clearLocalCache
  } = useChessGames();

  const handleStatsUpdate = useCallback((uStats: MoveStats, oStats: MoveStats) => {
    setStats(uStats);
    setOpponentStats(oStats);
  }, []);

  const handleScanFinished = useCallback((completedDepth: number) => {
    setCurrentlyAnalyzingGameId(null);
    setIsPreAnalyzed(completedDepth);
  }, []);

  const {
    wsStatus,
    evaluation,
    candidates,
    elapsedTime,
    isScanning,
    scanQueueLength,
    startMainAnalysis,
    stopScan,
    resetForNewGame,
    enqueueScanTasks
  } = useAnalysisSocket({
    fen,
    userColor,
    branchingPoint,
    players,
    scanDepth,
    allFensRef,
    graphDataRef,
    originalGraphDataRef,
    statsRef,
    opponentStatsRef,
    currentGameIdRef,
    lastPgnRef,
    onGraphDataUpdate: setGraphData,
    onStatsUpdate: handleStatsUpdate,
    onScanFinished: handleScanFinished,
    onLocalCacheChanged: refreshLocalCacheEntry
  });

  const goToMove = useCallback(
    (index: number) => {
      const targetIndex = Number(index);
      if (Number.isNaN(targetIndex)) return;

      // Returning to or before the branch origin restores the main game line
      if (branchingPoint !== null && targetIndex <= branchingPoint && originalGameRef.current) {
        const main = originalGameRef.current;
        setAllFens(main.allFens);
        allFensRef.current = main.allFens;
        setMoveHistory(main.moveHistory);
        setLastMoveSquares(main.lastMoveSquares);
        setBranchingPoint(null);

        stopScan();

        const restoredGraph = [...originalGraphDataRef.current];
        graphDataRef.current = restoredGraph;
        setGraphData(restoredGraph);

        const safeIndex = Math.max(0, Math.min(targetIndex, main.allFens.length - 1));
        setCurrentIndex(safeIndex);
        setFen(main.allFens[safeIndex]);

        if (!isPreAnalyzed) {
          const missing = main.allFens
            .map((f, i) => ({ fen: f, index: i }))
            .filter(
              (t) =>
                t.index !== 0 &&
                (!restoredGraph[t.index] ||
                  (restoredGraph[t.index].eval === 0 &&
                    restoredGraph[t.index].quality === 'normal'))
            );
          if (missing.length > 0) {
            enqueueScanTasks(missing);
          }
        }
        return;
      }

      if (targetIndex >= 0 && targetIndex < allFens.length) {
        setCurrentIndex(targetIndex);
        setFen(allFens[targetIndex]);
      }
    },
    [allFens, branchingPoint, enqueueScanTasks, isPreAnalyzed, stopScan]
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowRight' && currentIndex < allFens.length - 1) {
        goToMove(currentIndex + 1);
      } else if (e.key === 'ArrowLeft' && currentIndex > 0) {
        goToMove(currentIndex - 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentIndex, allFens.length, goToMove]);

  const applyUciMove = useCallback(
    (uciMove: string): boolean => {
      const moved = playUciMoveOnFen(fen, uciMove);
      if (!moved) return false;

      const newAllFens = [...allFens.slice(0, currentIndex + 1), moved.fen];
      const newMoveHistory = [...moveHistory.slice(0, currentIndex), moved.san];
      const newLastMoveSquares = [
        ...lastMoveSquares.slice(0, currentIndex + 1),
        { from: moved.from, to: moved.to }
      ];

      setAllFens(newAllFens);
      allFensRef.current = newAllFens;
      setMoveHistory(newMoveHistory);
      setLastMoveSquares(newLastMoveSquares);

      const newIndex = currentIndex + 1;
      setCurrentIndex(newIndex);
      setFen(moved.fen);
      setPgnResult('*');
      if (branchingPoint === null) setBranchingPoint(currentIndex);

      const newPoint: GraphPoint = {
        move: newIndex,
        eval: graphDataRef.current[newIndex - 1]?.eval || 0,
        quality: 'normal'
      };
      const updatedGraph: GraphPoint[] = [...graphDataRef.current.slice(0, newIndex), newPoint];
      graphDataRef.current = updatedGraph;
      setGraphData(updatedGraph);

      enqueueScanTasks([{ fen: moved.fen, index: newIndex }]);
      return true;
    },
    [allFens, branchingPoint, currentIndex, enqueueScanTasks, fen, lastMoveSquares, moveHistory]
  );

  const handlePieceDrop = useCallback(
    (sourceSquare: string, targetSquare: string): boolean => {
      return applyUciMove(`${sourceSquare}${targetSquare}q`);
    },
    [applyUciMove]
  );

  const handleReset = useCallback(() => {
    stopScan();
    setAllFens([START_FEN]);
    allFensRef.current = [START_FEN];
    setMoveHistory([]);
    setLastMoveSquares([]);
    setCurrentIndex(0);
    setFen(START_FEN);
    setPgnResult(null);
    setBranchingPoint(null);
    setIsPreAnalyzed(false);

    const emptyGraph: GraphPoint[] = [{ move: 0, eval: 0, quality: 'normal', analyzed: true }];
    graphDataRef.current = emptyGraph;
    setGraphData(emptyGraph);

    const emptyUser = createEmptyStats();
    const emptyOpp = createEmptyStats();
    statsRef.current = emptyUser;
    opponentStatsRef.current = emptyOpp;
    setStats(emptyUser);
    setOpponentStats(emptyOpp);

    enqueueScanTasks([{ fen: START_FEN, index: 0 }], true);
  }, [enqueueScanTasks, stopScan]);

  const processPgn = useCallback(
    (pgnString: string) => {
      if (!pgnString) return;
      try {
        const tempGame = new Chess();
        tempGame.loadPgn(pgnString.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim());

        const headers = tempGame.header();
        const uColor: PlayerColor =
          headers.White?.toLowerCase() === chessComUsername.toLowerCase() ? 'w' : 'b';
        setUserColor(uColor);
        setBoardOrientation(uColor === 'w' ? 'white' : 'black');
        setPlayers({ white: headers.White || 'White', black: headers.Black || 'Black' });

        const history = tempGame.history({ verbose: true });
        const fens: string[] = [];
        const moveSqs: Array<LastMoveSquare | null> = [null];
        const replayGame = new Chess();
        if (headers.FEN) replayGame.load(headers.FEN);
        fens.push(replayGame.fen());
        for (const move of history) {
          replayGame.move(move.san);
          fens.push(replayGame.fen());
          moveSqs.push({ from: move.from, to: move.to });
        }

        resetForNewGame();

        const sanHistory = history.map((m) => m.san);
        setAllFens(fens);
        allFensRef.current = fens;
        setLastMoveSquares(moveSqs);
        setMoveHistory(sanHistory);
        setPgnResult(headers.Result || null);
        setBranchingPoint(null);
        originalGameRef.current = {
          allFens: fens,
          moveHistory: sanHistory,
          lastMoveSquares: moveSqs
        };

        setCurrentIndex(0);
        setFen(fens[0]);
        lastPgnRef.current = pgnString;

        const gameUrl = headers.Link || '';
        const gameId = extractGameId(gameUrl) || `temp_${Date.now()}`;
        currentGameIdRef.current = gameId;
        setCurrentlyAnalyzingGameId(gameId);
        setSelectedGameId(gameId);
        setIsPreAnalyzed(false);

        const initialGraph: GraphPoint[] = fens.map((_, i) => ({
          move: i,
          eval: 0,
          quality: 'normal',
          analyzed: i === 0
        }));
        graphDataRef.current = initialGraph;
        originalGraphDataRef.current = [...initialGraph];
        setGraphData(initialGraph);

        const resetUserStats = createEmptyStats();
        const resetOppStats = createEmptyStats();
        statsRef.current = resetUserStats;
        opponentStatsRef.current = resetOppStats;
        setStats(resetUserStats);
        setOpponentStats(resetOppStats);

        // Load cached local analysis if available, using freshly computed uColor
        const savedIndices = new Set<number>([0]);
        const cached = readLocalAnalysis(gameId);
        if (cached?.evaluations) {
          const loadedData = [...graphDataRef.current];
          const localUserStats = createEmptyStats();
          const localOppStats = createEmptyStats();

          cached.evaluations.forEach((entry) => {
            if (loadedData[entry.move]) {
              const quality = entry.quality || 'normal';
              loadedData[entry.move] = {
                ...loadedData[entry.move],
                eval: parseEvalValue(entry.eval),
                quality,
                analyzed: true
              };
              savedIndices.add(entry.move);

              if (quality !== 'normal') {
                const playerMoved: PlayerColor = entry.move % 2 !== 0 ? 'w' : 'b';
                const target = uColor === playerMoved ? localUserStats : localOppStats;
                incrementMoveStats(target, quality);
              }
            }
          });

          const processedData = postProcessGraphData(loadedData, allFensRef.current);
          graphDataRef.current = processedData;
          originalGraphDataRef.current = [...processedData];
          setGraphData([...processedData]);
          statsRef.current = localUserStats;
          opponentStatsRef.current = localOppStats;
          setStats(localUserStats);
          setOpponentStats(localOppStats);

          if (cached.completed) {
            setIsPreAnalyzed(cached.analysisDepth || scanDepth);
          }
        }

        const scheduleMissingScans = () => {
          const missing = fens
            .map((f, i) => ({ fen: f, index: i }))
            .filter((t) => !savedIndices.has(t.index) && t.index !== 0);

          if (missing.length === 0) {
            setCurrentlyAnalyzingGameId(null);
            return false;
          }

          setCurrentlyAnalyzingGameId(gameId);
          enqueueScanTasks(missing, true);
          return true;
        };

        if (gameUrl) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 3000);

          fetch(`/api/analysis/${gameId}`, { signal: controller.signal })
            .then((res) => {
              clearTimeout(timeoutId);
              if (res.ok) return res.json() as Promise<BackendAnalysisResponse>;
              throw new Error('No pre-analysis found');
            })
            .then((data) => {
              if (currentGameIdRef.current !== gameId) return;
              setIsPreAnalyzed(data.analysisDepth || analysisDepth);

              const mergedData = [...graphDataRef.current];
              const hasDecimals = data.evaluations.some(
                (ev) => typeof ev.eval === 'number' && ev.eval % 1 !== 0
              );
              const isLegacy =
                !hasDecimals &&
                data.evaluations.some(
                  (ev) => typeof ev.eval === 'number' && Math.abs(ev.eval) >= 150
                );

              data.evaluations.forEach((entry) => {
                if (mergedData[entry.move]) {
                  let evalVal = parseEvalValue(entry.eval);
                  if (isLegacy && Math.abs(evalVal) > 0.001 && typeof entry.eval !== 'string') {
                    evalVal = evalVal / 100;
                  }
                  const quality = entry.quality || 'normal';
                  mergedData[entry.move] = {
                    ...mergedData[entry.move],
                    eval: evalVal,
                    quality,
                    analyzed: true
                  };
                  savedIndices.add(entry.move);
                }
              });

              const postProcessed = postProcessGraphData(mergedData, fens);
              const {
                points: finalizedPoints,
                userStats: finalUserStats,
                opponentStats: finalOppStats
              } = recalculateQualitiesAndStats(postProcessed, uColor);

              graphDataRef.current = finalizedPoints;
              originalGraphDataRef.current = [...finalizedPoints];
              setGraphData([...finalizedPoints]);
              statsRef.current = finalUserStats;
              opponentStatsRef.current = finalOppStats;
              setStats(finalUserStats);
              setOpponentStats(finalOppStats);

              const hasMissing = scheduleMissingScans();
              if (!hasMissing) {
                removeLocalAnalysis(gameId);
                refreshLocalCacheEntry(gameId);
              }
              startMainAnalysis();
            })
            .catch(() => {
              if (currentGameIdRef.current !== gameId) return;
              clearTimeout(timeoutId);
              setIsPreAnalyzed((prev) => prev || false);
              scheduleMissingScans();
            });
        } else {
          setIsPreAnalyzed((prev) => prev || false);
          const hasMissing = scheduleMissingScans();
          if (!hasMissing) {
            setIsPreAnalyzed(scanDepth);
          }
        }
      } catch (err) {
        console.error('Failed to process PGN:', err);
      }
    },
    [
      analysisDepth,
      chessComUsername,
      enqueueScanTasks,
      refreshLocalCacheEntry,
      resetForNewGame,
      scanDepth,
      startMainAnalysis
    ]
  );

  const currentMoveQuality = graphData[currentIndex]?.quality;
  const qualityInfo = useMemo(
    () => getQualityDisplayInfo(currentMoveQuality, currentIndex, userColor),
    [currentMoveQuality, currentIndex, userColor]
  );

  const materialAdvantage = useMemo(() => calculateMaterialAdvantage(fen), [fen]);
  const filteredCandidates = useMemo(() => filterCandidates(candidates, fen), [candidates, fen]);
  const currentStatus = useMemo(
    () => getGameStatusMessage(fen, currentIndex, allFens.length, pgnResult),
    [fen, currentIndex, allFens.length, pgnResult]
  );

  const currentGraphEval = useMemo(() => {
    const point = graphData[currentIndex];
    if (!point || !point.analyzed) return null;
    return formatEvalScore(point.eval);
  }, [graphData, currentIndex]);

  const chartData = useMemo(
    () => graphData.map((d) => ({ ...d, analyzed: d.analyzed ?? true })),
    [graphData]
  );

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
          onPieceDrop={handlePieceDrop}
          onFlipBoard={() => setBoardOrientation((prev) => (prev === 'white' ? 'black' : 'white'))}
          onGoToMove={goToMove}
          onReset={handleReset}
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

            <div style={{ height: '100px', width: '310px' }}>
              <EvaluationGraphView
                data={chartData}
                currentIndex={currentIndex}
                onJump={goToMove}
                branchingPoint={branchingPoint}
                userColor={userColor}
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
                <span className="analyzed-status-dot local" style={{ marginLeft: '10px' }}>
                  ●
                </span>{' '}
                Quick Analysis (Depth &lt;30)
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
              <div style={{ marginTop: '20px', borderTop: '1px solid #444', paddingTop: '15px' }}>
                <button
                  onClick={clearLocalCache}
                  className="btn-clear-cache"
                  style={{
                    width: '100%',
                    backgroundColor: confirmClear ? '#ca3431' : '#555',
                    color: confirmClear ? '#fff' : '#ccc',
                    fontWeight: confirmClear ? 'bold' : 'normal',
                    borderColor: confirmClear ? '#b71c1c' : '#555'
                  }}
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
