import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';

import type {
  BackendAnalysisResponse,
  BoardOrientation,
  GraphPoint,
  LastMoveSquare,
  MoveStats,
  OriginalGameSnapshot,
  PlayerColor,
  PlayersInfo,
  SavedEvaluation
} from '../types/chess';
import {
  START_FEN,
  calculateMaterialAdvantage,
  computeMoveStats,
  createEmptyStats,
  filterCandidates,
  formatEvalScore,
  incrementMoveStats,
  parseEvalValue,
  postProcessGraphData,
  recalculateQualitiesAndStats,
  resolveSavedEntryDepth,
  updateGraphPointIfDeeper
} from '../utils/evaluation';
import {
  extractGameId,
  getGameStatusMessage,
  getQualityDisplayInfo,
  playUciMoveOnFen,
  readLocalAnalysis,
  removeLocalAnalysis,
  writeLocalAnalysis
} from '../utils/game';
import { useAnalysisSocket } from './useAnalysisSocket';

interface UseGameStateOptions {
  chessComUsername: string;
  scanDepth: number;
  analysisDepth: number;
  onLocalCacheChanged: (gameId: string) => void;
}

export function useGameState({
  chessComUsername,
  scanDepth,
  analysisDepth,
  onLocalCacheChanged
}: UseGameStateOptions) {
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
  const [hasOriginalGame, setHasOriginalGame] = useState(false);

  const [isPreAnalyzed, setIsPreAnalyzed] = useState<number | false>(false);
  const [currentlyAnalyzingGameId, setCurrentlyAnalyzingGameId] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);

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
  const pendingSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSavePayloadRef = useRef<{
    gameId: string;
    evaluations: SavedEvaluation[];
    pgn: string;
    white: string;
    black: string;
    analysisDepth: number;
  } | null>(null);

  const flushPendingServerSave = useCallback(() => {
    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }
    const payload = pendingSavePayloadRef.current;
    if (!payload) return;
    pendingSavePayloadRef.current = null;

    fetch('/api/save-analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch((err) => console.error('Failed to save deeper analysis to server', err));
  }, []);

  const scheduleServerSave = useCallback(
    (payload: {
      gameId: string;
      evaluations: SavedEvaluation[];
      pgn: string;
      white: string;
      black: string;
      analysisDepth: number;
    }) => {
      pendingSavePayloadRef.current = payload;
      if (pendingSaveTimerRef.current) {
        clearTimeout(pendingSaveTimerRef.current);
      }
      pendingSaveTimerRef.current = setTimeout(() => {
        flushPendingServerSave();
      }, 1500);
    },
    [flushPendingServerSave]
  );

  useEffect(() => {
    return () => {
      flushPendingServerSave();
    };
  }, [flushPendingServerSave]);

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
    liveEval,
    candidates,
    elapsedTime,
    isScanning,
    scanQueueLength,
    startMainAnalysis,
    upgradeMainEngine,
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
    onLocalCacheChanged
  });

  const restoreOriginalGame = useCallback(
    (targetIndex: number) => {
      const main = originalGameRef.current;
      if (!main) return;

      setAllFens(main.allFens);
      allFensRef.current = main.allFens;
      setMoveHistory(main.moveHistory);
      setLastMoveSquares(main.lastMoveSquares);
      setPgnResult(main.pgnResult);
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
    },
    [enqueueScanTasks, isPreAnalyzed, stopScan]
  );

  const goToMove = useCallback(
    (index: number) => {
      const targetIndex = Number(index);
      if (Number.isNaN(targetIndex)) return;

      // Returning to or before the branch origin restores the main game line
      if (branchingPoint !== null && targetIndex <= branchingPoint && originalGameRef.current) {
        restoreOriginalGame(targetIndex);
        return;
      }

      if (targetIndex >= 0 && targetIndex < allFens.length) {
        setCurrentIndex(targetIndex);
        setFen(allFens[targetIndex]);
      }
    },
    [allFens, branchingPoint, restoreOriginalGame]
  );

  const resumeGame = useCallback(() => {
    if (branchingPoint === null || !originalGameRef.current) return;
    restoreOriginalGame(branchingPoint);
  }, [branchingPoint, restoreOriginalGame]);

  // Keyboard arrow navigation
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
      const updatedGraph: GraphPoint[] = postProcessGraphData(
        [...graphDataRef.current.slice(0, newIndex), newPoint],
        newAllFens
      );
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

  const flipBoard = useCallback(() => {
    setBoardOrientation((prev) => (prev === 'white' ? 'black' : 'white'));
  }, []);

  const resetBoard = useCallback(() => {
    flushPendingServerSave();
    stopScan();
    currentGameIdRef.current = null;
    setAllFens([START_FEN]);
    allFensRef.current = [START_FEN];
    setMoveHistory([]);
    setLastMoveSquares([]);
    setCurrentIndex(0);
    setFen(START_FEN);
    setPgnResult(null);
    setBranchingPoint(null);
    setHasOriginalGame(false);
    originalGameRef.current = null;
    originalGraphDataRef.current = [];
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
  }, [enqueueScanTasks, flushPendingServerSave, stopScan]);

  const processPgn = useCallback(
    (pgnString: string) => {
      if (!pgnString) return;
      flushPendingServerSave();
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
        const initialResult = headers.Result || null;
        setAllFens(fens);
        allFensRef.current = fens;
        setLastMoveSquares(moveSqs);
        setMoveHistory(sanHistory);
        setPgnResult(initialResult);
        setBranchingPoint(null);
        originalGameRef.current = {
          allFens: fens,
          moveHistory: sanHistory,
          lastMoveSquares: moveSqs,
          pgnResult: initialResult
        };
        setHasOriginalGame(true);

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

        // Load cached local analysis using the freshly computed uColor
        const savedIndices = new Set<number>([0]);
        const cached = readLocalAnalysis(gameId);
        if (cached?.evaluations) {
          const loadedData = [...graphDataRef.current];
          const localUserStats = createEmptyStats();
          const localOppStats = createEmptyStats();
          const localDefaultDepth = cached.analysisDepth || scanDepth;

          cached.evaluations.forEach((entry) => {
            if (loadedData[entry.move]) {
              const quality = entry.quality || 'normal';
              loadedData[entry.move] = {
                ...loadedData[entry.move],
                eval: parseEvalValue(entry.eval),
                depth: resolveSavedEntryDepth(entry, localDefaultDepth),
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

              const backendDefaultDepth = data.analysisDepth || analysisDepth;
              let localHadDeeper = false;

              data.evaluations.forEach((entry) => {
                if (mergedData[entry.move]) {
                  let evalVal = parseEvalValue(entry.eval);
                  if (isLegacy && Math.abs(evalVal) > 0.001 && typeof entry.eval !== 'string') {
                    evalVal = evalVal / 100;
                  }
                  const incomingDepth = resolveSavedEntryDepth(entry, backendDefaultDepth);
                  const existingPoint = mergedData[entry.move];
                  const existingDepth = existingPoint.analyzed ? (existingPoint.depth ?? 0) : 0;

                  if (!existingPoint.analyzed || incomingDepth >= existingDepth) {
                    const quality = entry.quality || 'normal';
                    mergedData[entry.move] = {
                      ...existingPoint,
                      eval: evalVal,
                      depth: incomingDepth,
                      quality,
                      analyzed: true
                    };
                  } else {
                    localHadDeeper = true;
                  }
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
                upgradeMainEngine();
              }
              if (!hasMissing && !localHadDeeper) {
                removeLocalAnalysis(gameId);
                onLocalCacheChanged(gameId);
              } else if (localHadDeeper) {
                const mergedEvalData = finalizedPoints
                  .filter((d) => d.analyzed)
                  .map((d) => ({
                    move: d.move,
                    eval: d.eval,
                    ...(typeof d.depth === 'number' ? { depth: d.depth } : {}),
                    quality: d.quality
                  }));
                scheduleServerSave({
                  gameId,
                  evaluations: mergedEvalData,
                  pgn: pgnString,
                  white: headers.White || 'White',
                  black: headers.Black || 'Black',
                  analysisDepth: backendDefaultDepth
                });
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
            upgradeMainEngine();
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
      flushPendingServerSave,
      onLocalCacheChanged,
      resetForNewGame,
      scanDepth,
      scheduleServerSave,
      startMainAnalysis,
      upgradeMainEngine
    ]
  );

  // Persist deeper real-time evaluations into the graph (both main line and Research Mode)
  useEffect(() => {
    if (!liveEval || liveEval.fen !== fen || liveEval.depth <= 0) {
      return;
    }

    const updated = updateGraphPointIfDeeper(
      graphDataRef.current,
      currentIndex,
      liveEval.score,
      liveEval.depth
    );
    if (!updated) return;

    graphDataRef.current = updated;
    setGraphData(updated);

    const isMainLine = branchingPoint === null || currentIndex <= branchingPoint;
    if (!isMainLine) return;

    const updatedMain = updateGraphPointIfDeeper(
      originalGraphDataRef.current,
      currentIndex,
      liveEval.score,
      liveEval.depth
    );
    if (updatedMain) {
      originalGraphDataRef.current = updatedMain;
    }

    const { userStats: nextUserStats, opponentStats: nextOppStats } = computeMoveStats(
      updated,
      userColor
    );
    statsRef.current = nextUserStats;
    opponentStatsRef.current = nextOppStats;
    setStats(nextUserStats);
    setOpponentStats(nextOppStats);

    const gameId = currentGameIdRef.current;
    if (!gameId) return;

    const evalData: SavedEvaluation[] = (updatedMain || updated)
      .filter((d) => d.analyzed)
      .map((d) => ({
        move: d.move,
        eval: d.eval,
        ...(typeof d.depth === 'number' ? { depth: d.depth } : {}),
        quality: d.quality
      }));

    const baseGameDepth = typeof isPreAnalyzed === 'number' ? isPreAnalyzed : scanDepth;
    writeLocalAnalysis(gameId, evalData, undefined, baseGameDepth);
    onLocalCacheChanged(gameId);

    scheduleServerSave({
      gameId,
      evaluations: evalData,
      pgn: lastPgnRef.current,
      white: players.white,
      black: players.black,
      analysisDepth: baseGameDepth
    });
  }, [
    liveEval,
    fen,
    currentIndex,
    branchingPoint,
    userColor,
    isPreAnalyzed,
    scanDepth,
    players,
    onLocalCacheChanged,
    scheduleServerSave
  ]);

  const chartData = useMemo(
    () => graphData.map((d) => ({ ...d, analyzed: d.analyzed ?? true })),
    [graphData]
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
    const point = chartData[currentIndex];
    if (!point || !point.analyzed) return null;
    return formatEvalScore(point.eval);
  }, [chartData, currentIndex]);

  const canResume = branchingPoint !== null && hasOriginalGame;

  return {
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
  };
}
