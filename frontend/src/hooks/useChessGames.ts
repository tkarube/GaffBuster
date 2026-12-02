import { useCallback, useEffect, useState } from 'react';
import type {
  AnalyzedGameSummary,
  AppConfig,
  ChessComGame,
  LocalAnalysisCache,
  LocalGame
} from '../types/chess';
import {
  clearAllLocalAnalysis,
  readAllLocalAnalysisMap,
  readLocalAnalysis
} from '../utils/game';

export function useChessGames() {
  const [chessComUsername, setChessComUsername] = useState('');
  const [timezone, setTimezone] = useState('America/Los_Angeles');
  const [scanDepth, setScanDepth] = useState<number>(22);
  const [analysisDepth, setAnalysisDepth] = useState<number>(30);

  const [chessComGames, setChessComGames] = useState<ChessComGame[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);

  const [localGames, setLocalGames] = useState<LocalGame[]>([]);
  const [loadingLocal, setLoadingLocal] = useState(false);

  const [analyzedGames, setAnalyzedGames] = useState<AnalyzedGameSummary[]>([]);
  const [localCacheMap, setLocalCacheMap] = useState<Record<string, LocalAnalysisCache | null>>(
    () => readAllLocalAnalysisMap()
  );
  const [confirmClear, setConfirmClear] = useState(false);

  const refreshLocalCacheEntry = useCallback((gameId: string) => {
    setLocalCacheMap((prev) => ({
      ...prev,
      [gameId]: readLocalAnalysis(gameId)
    }));
  }, []);

  const fetchGames = useCallback(
    async (usernameOverride?: string): Promise<ChessComGame[]> => {
      const targetUsername = (usernameOverride ?? chessComUsername).trim();
      if (!targetUsername) return [];

      setLoadingGames(true);
      try {
        const [archivesRes, analyzedIdsRes] = await Promise.all([
          fetch(`https://api.chess.com/pub/player/${targetUsername}/games/archives`),
          fetch('/api/analyzed-ids')
        ]);

        if (analyzedIdsRes.ok) {
          const games = (await analyzedIdsRes.json()) as AnalyzedGameSummary[];
          setAnalyzedGames(games);
        }

        const archivesData = (await archivesRes.json()) as { archives?: string[] };
        const archives = archivesData.archives;
        if (!archives || archives.length === 0) {
          setChessComGames([]);
          return [];
        }

        const latest = archives[archives.length - 1];
        const gRes = await fetch(latest);
        const gData = (await gRes.json()) as { games?: ChessComGame[] };

        const finishedGames = (gData.games || [])
          .filter((g) => Boolean(g.pgn) && Boolean(g.end_time))
          .reverse();

        const recent = finishedGames.slice(0, 10);
        setChessComGames(recent);
        return recent;
      } catch (err) {
        console.error('Failed to fetch games', err);
        return [];
      } finally {
        setLoadingGames(false);
      }
    },
    [chessComUsername]
  );

  const fetchLocalGames = useCallback(async () => {
    setLoadingLocal(true);
    try {
      const [analyzedRes, localRes] = await Promise.all([
        fetch('/api/analyzed-ids').catch(() => null),
        fetch('/api/local-games')
      ]);

      if (analyzedRes && analyzedRes.ok) {
        const games = (await analyzedRes.json()) as AnalyzedGameSummary[];
        setAnalyzedGames(games);
      }

      if (localRes.ok) {
        const data = (await localRes.json()) as LocalGame[];
        setLocalGames(data);
      }
    } catch (err) {
      console.error('Failed to fetch local games', err);
    } finally {
      setLoadingLocal(false);
    }
  }, []);

  useEffect(() => {
    fetch('/api/config')
      .then((res) => res.json())
      .then((data: Partial<AppConfig>) => {
        if (data.scanDepth) setScanDepth(data.scanDepth);
        if (data.analysisDepth) setAnalysisDepth(data.analysisDepth);
        if (data.timezone) setTimezone(data.timezone);
        if (data.chessComUsername) {
          setChessComUsername(data.chessComUsername);
          void fetchGames(data.chessComUsername);
        }
        void fetchLocalGames();
      })
      .catch((err) => {
        console.error('Failed to fetch config', err);
        void fetchLocalGames();
      });
    // Only run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearLocalCache = useCallback(() => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 3000);
    } else {
      clearAllLocalAnalysis();
      setLocalCacheMap({});
      setConfirmClear(false);
      window.location.reload();
    }
  }, [confirmClear]);

  return {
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
  };
}
