import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type {
  CandidateMove,
  EngineWsMessage,
  GraphPoint,
  LiveEvaluation,
  MoveQuality,
  MoveStats,
  PlayerColor,
  PlayersInfo,
  ScanTask,
  WsStatus
} from '../types/chess';
import {
  START_FEN,
  classifyMoveQuality,
  incrementMoveStats,
  parseStockfishDepth,
  parseStockfishScore,
  postProcessGraphData
} from '../utils/evaluation';
import { markLocalAnalysisCompleted, writeLocalAnalysis } from '../utils/game';

interface UseAnalysisSocketOptions {
  fen: string;
  userColor: PlayerColor | null;
  branchingPoint: number | null;
  players: PlayersInfo;
  scanDepth: number;
  allFensRef: MutableRefObject<string[]>;
  graphDataRef: MutableRefObject<GraphPoint[]>;
  originalGraphDataRef: MutableRefObject<GraphPoint[]>;
  statsRef: MutableRefObject<MoveStats>;
  opponentStatsRef: MutableRefObject<MoveStats>;
  currentGameIdRef: MutableRefObject<string | null>;
  lastPgnRef: MutableRefObject<string>;
  onGraphDataUpdate: (data: GraphPoint[]) => void;
  onStatsUpdate: (userStats: MoveStats, opponentStats: MoveStats) => void;
  onScanFinished: (completedDepth: number) => void;
  onLocalCacheChanged: (gameId: string) => void;
}

const SCAN_WATCHDOG_MS = 10000;
const WS_RECONNECT_MS = 3000;
const UI_THROTTLE_MS = 250;

export function useAnalysisSocket(options: UseAnalysisSocketOptions) {
  const {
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
    onGraphDataUpdate,
    onStatsUpdate,
    onScanFinished,
    onLocalCacheChanged
  } = options;

  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [evaluation, setEvaluation] = useState<string | null>(null);
  const [liveEval, setLiveEval] = useState<LiveEvaluation | null>(null);
  const [candidates, setCandidates] = useState<CandidateMove[]>([]);
  const [elapsedTime, setElapsedTime] = useState('0.0s');
  const [isScanning, setIsScanning] = useState<number | false>(false);
  const [scanQueueLength, setScanQueueLength] = useState(0);

  const socketRef = useRef<WebSocket | null>(null);
  const fenRef = useRef(fen);
  const scanQueueRef = useRef<ScanTask[]>([]);
  const isScanningRef = useRef<number | false>(false);
  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const evalRef = useRef<string | null>(null);
  const liveEvalRef = useRef<LiveEvaluation | null>(null);
  const candidatesRef = useRef<CandidateMove[]>([]);
  const currentScanEvalRef = useRef<{
    score: number;
    label: string;
    quality: MoveQuality;
    depth: number;
  } | null>(null);
  const lastAnalyzedFenRef = useRef<string | null>(null);
  const mainAnalysisTurnRef = useRef<PlayerColor | null>(null);
  const analysisStartTimeRef = useRef<number | null>(null);
  const lastElapsedStrRef = useRef<string>('0.0s');

  // Dirty flags prevent unnecessary re-renders when engine output has not changed
  const dirtyRef = useRef({
    eval: false,
    candidates: false,
    graph: false,
    stats: false
  });

  // Always keep latest reactive values in a ref to eliminate stale closures
  const latestRef = useRef({
    userColor,
    branchingPoint,
    players,
    scanDepth,
    onGraphDataUpdate,
    onStatsUpdate,
    onScanFinished,
    onLocalCacheChanged
  });

  useEffect(() => {
    latestRef.current = {
      userColor,
      branchingPoint,
      players,
      scanDepth,
      onGraphDataUpdate,
      onStatsUpdate,
      onScanFinished,
      onLocalCacheChanged
    };
  }, [
    userColor,
    branchingPoint,
    players,
    scanDepth,
    onGraphDataUpdate,
    onStatsUpdate,
    onScanFinished,
    onLocalCacheChanged
  ]);

  useEffect(() => {
    fenRef.current = fen;
  }, [fen]);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const persistScanResult = useCallback(
    (
      idx: number,
      score: number,
      quality: MoveQuality,
      shouldCountStats: boolean,
      scanEvalDepth?: number
    ) => {
      const {
        userColor: latestUserColor,
        branchingPoint: latestBranchingPoint,
        players: latestPlayers,
        scanDepth: latestScanDepth,
        onGraphDataUpdate: pushGraph,
        onLocalCacheChanged: notifyCache
      } = latestRef.current;

      const isResearchMove = latestBranchingPoint !== null && idx > latestBranchingPoint;
      const gameId = currentGameIdRef.current;
      if (!allFensRef.current[idx] || (!gameId && !isResearchMove)) return;

      const effectiveDepth = scanEvalDepth ?? latestScanDepth;
      const existingPoint = graphDataRef.current[idx];
      const existingDepth = existingPoint?.analyzed ? (existingPoint.depth ?? 0) : 0;

      // Never overwrite a deeper evaluation already computed for this move
      if (existingPoint?.analyzed && existingDepth >= effectiveDepth) {
        return;
      }

      if (shouldCountStats && idx > 0 && !isResearchMove) {
        const playerMoved: PlayerColor = idx % 2 !== 0 ? 'w' : 'b';
        const target = latestUserColor === playerMoved ? statsRef.current : opponentStatsRef.current;
        incrementMoveStats(target, quality);
        dirtyRef.current.stats = true;
      }

      const newData = [...graphDataRef.current];
      while (newData.length <= idx) {
        newData.push({ move: newData.length, eval: 0, quality: 'normal' });
      }
      newData[idx] = { move: idx, eval: score, depth: effectiveDepth, quality, analyzed: true };

      const processedData = postProcessGraphData(newData, allFensRef.current);
      graphDataRef.current = processedData;

      if (!isResearchMove) {
        const mainData = [...originalGraphDataRef.current];
        if (mainData[idx]) {
          mainData[idx] = {
            ...mainData[idx],
            eval: score,
            depth: effectiveDepth,
            quality,
            analyzed: true
          };
          originalGraphDataRef.current = postProcessGraphData(mainData, allFensRef.current);
        }
      }

      pushGraph([...processedData]);
      dirtyRef.current.graph = false;

      if (!gameId || isResearchMove) return;

      const evalData = processedData
        .filter((d) => d.analyzed)
        .map((d) => ({
          move: d.move,
          eval: d.eval,
          ...(typeof d.depth === 'number' ? { depth: d.depth } : {}),
          quality: d.quality
        }));

      writeLocalAnalysis(gameId, evalData);
      notifyCache(gameId);

      if (idx % 5 === 0 || scanQueueRef.current.length === 0) {
        fetch('/api/save-analysis', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gameId,
            evaluations: evalData,
            pgn: lastPgnRef.current,
            white: latestPlayers.white,
            black: latestPlayers.black,
            analysisDepth: latestScanDepth
          })
        }).catch((err) => console.error('Failed to save analysis to server', err));
      }
    },
    [allFensRef, currentGameIdRef, graphDataRef, lastPgnRef, opponentStatsRef, originalGraphDataRef, statsRef]
  );

  const startMainAnalysis = useCallback(() => {
    if (socketRef.current?.readyState !== WebSocket.OPEN || !fenRef.current) return;

    if (fenRef.current === START_FEN) {
      const startEval: LiveEvaluation = { fen: START_FEN, score: 0, label: '0.00', depth: 0 };
      lastAnalyzedFenRef.current = START_FEN;
      evalRef.current = '0.00';
      liveEvalRef.current = startEval;
      candidatesRef.current = [];
      dirtyRef.current.eval = false;
      dirtyRef.current.candidates = false;
      analysisStartTimeRef.current = null;
      lastElapsedStrRef.current = '0.0s';
      setEvaluation('0.00');
      setLiveEval(startEval);
      setCandidates([]);
      setElapsedTime('0.0s');
      sendWs({ type: 'stop' });
      mainAnalysisTurnRef.current = 'w';
      return;
    }

    if (evalRef.current === null || lastAnalyzedFenRef.current !== fenRef.current) {
      lastAnalyzedFenRef.current = fenRef.current;
      mainAnalysisTurnRef.current = fenRef.current.split(' ')[1] as PlayerColor;
      candidatesRef.current = [];
      evalRef.current = null;
      liveEvalRef.current = null;
      setCandidates([]);
      setLiveEval(null);
      dirtyRef.current.candidates = false;
      dirtyRef.current.eval = true;
      analysisStartTimeRef.current = Date.now();
      sendWs({ type: 'stop' });
      sendWs({ type: 'position', fen: fenRef.current });
    }
  }, [sendWs]);

  const processNextScanRef = useRef<() => void>(() => {});

  const processNextScan = useCallback(() => {
    if (scanQueueRef.current.length === 0) {
      if (isScanningRef.current === false) {
        setIsScanning(false);
        setScanQueueLength(0);
      }
      return;
    }

    if (isScanningRef.current !== false) {
      setIsScanning(isScanningRef.current);
      setScanQueueLength(scanQueueRef.current.length);
      return;
    }

    if (!socketRef.current || socketRef.current.readyState !== WebSocket.OPEN) {
      setTimeout(() => processNextScanRef.current(), 500);
      return;
    }

    const next = scanQueueRef.current.shift();
    if (!next) return;

    isScanningRef.current = next.index;
    setIsScanning(next.index);
    setScanQueueLength(scanQueueRef.current.length);
    sendWs({ type: 'scan_position', fen: next.fen, index: next.index });

    if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
    scanTimeoutRef.current = setTimeout(() => {
      console.log(`[App] Scan watchdog triggered for move ${next.index}. Respawning scan engine...`);
      sendWs({ type: 'respawn_scan_engine' });

      const captured = currentScanEvalRef.current;
      currentScanEvalRef.current = null;

      persistScanResult(
        next.index,
        captured ? captured.score : 0,
        captured ? captured.quality : 'normal',
        false,
        captured ? captured.depth : undefined
      );

      isScanningRef.current = false;
      setIsScanning(false);
      setTimeout(() => processNextScanRef.current(), 200);
    }, SCAN_WATCHDOG_MS);
  }, [persistScanResult, sendWs]);

  useEffect(() => {
    processNextScanRef.current = processNextScan;
  }, [processNextScan]);

  // Throttled UI sync: only triggers React state updates when refs actually changed
  useEffect(() => {
    const interval = setInterval(() => {
      if (dirtyRef.current.eval) {
        dirtyRef.current.eval = false;
        setEvaluation(evalRef.current);
        setLiveEval(liveEvalRef.current);
      }
      if (dirtyRef.current.candidates) {
        dirtyRef.current.candidates = false;
        setCandidates([...candidatesRef.current]);
      }
      if (dirtyRef.current.graph) {
        dirtyRef.current.graph = false;
        latestRef.current.onGraphDataUpdate([...graphDataRef.current]);
      }
      if (dirtyRef.current.stats) {
        dirtyRef.current.stats = false;
        latestRef.current.onStatsUpdate({ ...statsRef.current }, { ...opponentStatsRef.current });
      }

      const startTs = analysisStartTimeRef.current;
      if (startTs !== null) {
        const elapsed = Math.min(300, (Date.now() - startTs) / 1000);
        const formatted = `${elapsed.toFixed(1)}s`;
        if (formatted !== lastElapsedStrRef.current) {
          lastElapsedStrRef.current = formatted;
          setElapsedTime(formatted);
        }
      } else if (lastElapsedStrRef.current !== '0.0s') {
        lastElapsedStrRef.current = '0.0s';
        setElapsedTime('0.0s');
      }
    }, UI_THROTTLE_MS);

    return () => clearInterval(interval);
  }, [graphDataRef, opponentStatsRef, statsRef]);

  // Manage WebSocket lifecycle and message dispatch
  useEffect(() => {
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let isMounted = true;

    const connect = () => {
      if (!isMounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const host = window.location.host;

      socket = new WebSocket(`${protocol}//${host}/ws`);
      socketRef.current = socket;
      setWsStatus('connecting');

      socket.onopen = () => {
        if (!isMounted) return;
        setWsStatus('open');
        socket?.send(JSON.stringify({ type: 'uci' }));
        if (scanQueueRef.current.length === 0) {
          startMainAnalysis();
        } else {
          processNextScanRef.current();
        }
      };

      socket.onclose = () => {
        if (!isMounted) return;
        setWsStatus('closed');
        reconnectTimer = setTimeout(connect, WS_RECONNECT_MS);
      };

      socket.onerror = (err) => {
        console.error('[App] WebSocket Error:', err);
      };

      socket.onmessage = (event) => {
        if (!isMounted) return;
        let message: EngineWsMessage;
        try {
          message = JSON.parse(event.data as string) as EngineWsMessage;
        } catch {
          return;
        }

        if (message.engine === 'scan' || message.type === 'scan_complete') {
          if (message.type === 'scan_complete') {
            const idx = message.index !== undefined && message.index !== null ? message.index : isScanningRef.current;
            if (idx !== isScanningRef.current || isScanningRef.current === false) {
              return;
            }
            if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);

            const captured = currentScanEvalRef.current;
            currentScanEvalRef.current = null;
            isScanningRef.current = false;

            if (typeof idx === 'number') {
              persistScanResult(
                idx,
                captured ? captured.score : 0,
                captured ? captured.quality : 'normal',
                true,
                captured ? captured.depth : latestRef.current.scanDepth
              );
            }

            if (scanQueueRef.current.length > 0) {
              setScanQueueLength(scanQueueRef.current.length);
              processNextScanRef.current();
            } else {
              setIsScanning(false);
              setScanQueueLength(0);
              if (latestRef.current.branchingPoint === null) {
                latestRef.current.onScanFinished(latestRef.current.scanDepth);
                const gameId = currentGameIdRef.current;
                if (gameId) {
                  markLocalAnalysisCompleted(gameId);
                  latestRef.current.onLocalCacheChanged(gameId);
                }
              }
              sendWs({ type: 'upgrade_main_engine' });
              startMainAnalysis();
            }
            return;
          }

          if (message.type === 'info' && message.data) {
            const lastIdx =
              message.index !== undefined && message.index !== null
                ? message.index
                : isScanningRef.current;
            if (
              typeof lastIdx === 'number' &&
              lastIdx === isScanningRef.current &&
              allFensRef.current[lastIdx] &&
              (currentGameIdRef.current ||
                (latestRef.current.branchingPoint !== null &&
                  lastIdx > latestRef.current.branchingPoint))
            ) {
              const turn = allFensRef.current[lastIdx].split(' ')[1] as PlayerColor;
              const parsed = parseStockfishScore(message.data, turn);
              if (parsed) {
                const prevEval =
                  lastIdx > 0 && graphDataRef.current[lastIdx - 1]
                    ? graphDataRef.current[lastIdx - 1].eval
                    : 0;
                const quality = classifyMoveQuality(parsed.score, prevEval, lastIdx);
                const depth = parseStockfishDepth(message.data) ?? latestRef.current.scanDepth;
                currentScanEvalRef.current = {
                  score: parsed.score,
                  label: parsed.label,
                  quality,
                  depth
                };
              }
            }
          }
          return;
        }

        if (message.type === 'info' && message.engine === 'main' && message.data) {
          if (fenRef.current === START_FEN) return;
          const line = message.data;
          const pvMatch = line.match(/multipv\s+(\d+)/);
          if (!pvMatch) return;

          const rank = parseInt(pvMatch[1], 10);
          const pvMoveMatch = line.match(/\spv\s+(\w+)/);
          const turn = mainAnalysisTurnRef.current || (fenRef.current.split(' ')[1] as PlayerColor);
          const parsed = parseStockfishScore(line, turn);

          if (parsed && pvMoveMatch) {
            const cur = [...candidatesRef.current];
            const existingIdx = cur.findIndex((c) => c.rank === rank);
            const nextCandidate: CandidateMove = { rank, score: parsed.label, move: pvMoveMatch[1] };
            if (existingIdx >= 0) cur[existingIdx] = nextCandidate;
            else cur.push(nextCandidate);

            candidatesRef.current = cur.sort((a, b) => a.rank - b.rank).slice(0, 3);
            dirtyRef.current.candidates = true;

            if (rank === 1) {
              const depth = parseStockfishDepth(line) ?? 0;
              evalRef.current = parsed.label;
              liveEvalRef.current = {
                fen: lastAnalyzedFenRef.current || fenRef.current,
                score: parsed.score,
                label: parsed.label,
                depth
              };
              dirtyRef.current.eval = true;
            }
          }
        }
      };
    };

    connect();

    return () => {
      isMounted = false;
      if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket) socket.close();
    };
  }, [allFensRef, currentGameIdRef, graphDataRef, persistScanResult, sendWs, startMainAnalysis]);

  // Trigger main engine analysis whenever the active FEN changes
  useEffect(() => {
    if (socketRef.current?.readyState === WebSocket.OPEN && fen) {
      startMainAnalysis();
    }
  }, [fen, startMainAnalysis]);

  const stopScan = useCallback(() => {
    sendWs({ type: 'stop_scan' });
    if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
    isScanningRef.current = false;
    setIsScanning(false);
    scanQueueRef.current = [];
    setScanQueueLength(0);
    currentScanEvalRef.current = null;
  }, [sendWs]);

  const upgradeMainEngine = useCallback(() => {
    sendWs({ type: 'upgrade_main_engine' });
  }, [sendWs]);

  const resetForNewGame = useCallback(() => {
    sendWs({ type: 'stop' });
    sendWs({ type: 'stop_scan' });
    sendWs({ type: 'uci' });

    analysisStartTimeRef.current = null;
    lastElapsedStrRef.current = '0.0s';
    setElapsedTime('0.0s');
    evalRef.current = null;
    liveEvalRef.current = null;
    candidatesRef.current = [];
    lastAnalyzedFenRef.current = null;
    setCandidates([]);
    setEvaluation(null);
    setLiveEval(null);

    if (scanTimeoutRef.current) clearTimeout(scanTimeoutRef.current);
    isScanningRef.current = false;
    setIsScanning(false);
    scanQueueRef.current = [];
    setScanQueueLength(0);
    currentScanEvalRef.current = null;
  }, [sendWs]);

  const enqueueScanTasks = useCallback(
    (tasks: ScanTask[], replace = false) => {
      if (replace) {
        scanQueueRef.current = [...tasks];
        isScanningRef.current = false;
      } else {
        const existingIndices = new Set(scanQueueRef.current.map((q) => q.index));
        const toAdd = tasks.filter((t) => !existingIndices.has(t.index));
        scanQueueRef.current = [...scanQueueRef.current, ...toAdd].sort((a, b) => a.index - b.index);
      }
      setScanQueueLength(scanQueueRef.current.length);
      processNextScan();
    },
    [processNextScan]
  );

  return {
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
  };
}
