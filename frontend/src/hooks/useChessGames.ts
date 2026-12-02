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
  collectRecentChessComGames,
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
  const [initialFetchDone, setInitialFetchDone] = useState(false);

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

        const recent = await collectRecentChessComGames(archives, async (archiveUrl) => {
          const gRes = await fetch(archiveUrl);
          if (!gRes.ok) return [];
          const gData = (await gRes.json()) as { games?: ChessComGame[] };
          return gData.games || [];
        });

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
    let active = true;

    const loadInitial = async () => {
      try {
        const res = await fetch('/api/config');
        const data = (await res.json()) as Partial<AppConfig>;
        if (!active) return;

        if (data.scanDepth) setScanDepth(data.scanDepth);
        if (data.analysisDepth) setAnalysisDepth(data.analysisDepth);
        if (data.timezone) setTimezone(data.timezone);

        const tasks: Array<Promise<unknown>> = [fetchLocalGames()];
        if (data.chessComUsername) {
          setChessComUsername(data.chessComUsername);
          tasks.push(fetchGames(data.chessComUsername));
        }
        await Promise.allSettled(tasks);
      } catch (err) {
        console.error('Failed to fetch config', err);
        await fetchLocalGames();
      } finally {
        if (active) setInitialFetchDone(true);
      }
    };

    void loadInitial();

    return () => {
      active = false;
    };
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
    initialFetchDone,
    analyzedGames,
    localCacheMap,
    confirmClear,
    fetchGames,
    fetchLocalGames,
    refreshLocalCacheEntry,
    clearLocalCache
  };
}
