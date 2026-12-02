import { Chess } from 'chess.js';
import type {
  AnalyzedGameSummary,
  ChessComGame,
  GameStatusClass,
  LocalAnalysisCache,
  MoveQuality,
  PlayerColor,
  SavedEvaluation
} from '../types/chess';

const LOCAL_CACHE_PREFIX = 'analysis_';
export const RECENT_GAMES_LIMIT = 10;
const MAX_ARCHIVES_TO_FETCH = 12;

/**
 * Collect up to `limit` most recent finished Chess.com games by walking backward
 * through monthly archives when the latest month does not contain enough games.
 */
export async function collectRecentChessComGames(
  archives: string[],
  fetchArchive: (url: string) => Promise<ChessComGame[]>,
  limit = RECENT_GAMES_LIMIT,
  maxArchives = MAX_ARCHIVES_TO_FETCH
): Promise<ChessComGame[]> {
  const collected: ChessComGame[] = [];
  const seenUrls = new Set<string>();
  const targetArchives = [...archives].reverse().slice(0, maxArchives);

  for (const archiveUrl of targetArchives) {
    if (collected.length >= limit) break;
    const games = await fetchArchive(archiveUrl);
    const finished = games
      .filter((g) => Boolean(g.pgn) && Boolean(g.end_time))
      .sort((a, b) => b.end_time - a.end_time);

    for (const game of finished) {
      if (game.url && seenUrls.has(game.url)) continue;
      if (game.url) seenUrls.add(game.url);
      collected.push(game);
      if (collected.length >= limit) break;
    }
  }

  return collected.sort((a, b) => b.end_time - a.end_time).slice(0, limit);
}

/**
 * Extract the trailing game ID segment from a game URL.
 */
export function extractGameId(url: string | undefined): string {
  if (!url) return '';
  return url.split('/').pop() || '';
}

/**
 * Format PGN Date and Time headers (UTC) into a localized timestamp string.
 */
export function formatPgnDate(date: string, time: string, tz: string): string {
  if (!date) return '';
  const cleanDate = date.replace(/\./g, '-');
  try {
    const dt = new Date(`${cleanDate}T${time || '00:00:00'}Z`);
    return dt.toLocaleString('en-US', { timeZone: tz });
  } catch {
    return `${date} ${time}`;
  }
}

/**
 * Read a single game's local analysis cache from localStorage.
 */
export function readLocalAnalysis(gameId: string): LocalAnalysisCache | null {
  if (!gameId || typeof localStorage === 'undefined') return null;
  const raw = localStorage.getItem(`${LOCAL_CACHE_PREFIX}${gameId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LocalAnalysisCache;
  } catch {
    return null;
  }
}

/**
 * Write a game's local analysis evaluations to localStorage.
 */
export function writeLocalAnalysis(
  gameId: string,
  evaluations: SavedEvaluation[],
  completed?: boolean,
  analysisDepth?: number
): void {
  if (!gameId || typeof localStorage === 'undefined') return;
  const existing = readLocalAnalysis(gameId);
  const resolvedCompleted = completed ?? existing?.completed;
  const resolvedDepth = analysisDepth ?? existing?.analysisDepth;
  const payload: LocalAnalysisCache = {
    evaluations,
    ...(resolvedCompleted ? { completed: true } : {}),
    ...(resolvedDepth !== undefined ? { analysisDepth: resolvedDepth } : {})
  };
  localStorage.setItem(`${LOCAL_CACHE_PREFIX}${gameId}`, JSON.stringify(payload));
}

/**
 * Mark an existing localStorage analysis cache entry as completed.
 */
export function markLocalAnalysisCompleted(gameId: string): void {
  const existing = readLocalAnalysis(gameId);
  if (!existing) return;
  localStorage.setItem(
    `${LOCAL_CACHE_PREFIX}${gameId}`,
    JSON.stringify({ ...existing, completed: true })
  );
}

/**
 * Remove a single game's local analysis cache entry.
 */
export function removeLocalAnalysis(gameId: string): void {
  if (!gameId || typeof localStorage === 'undefined') return;
  localStorage.removeItem(`${LOCAL_CACHE_PREFIX}${gameId}`);
}

/**
 * Clear all analysis_* entries from localStorage.
 */
export function clearAllLocalAnalysis(): void {
  if (typeof localStorage === 'undefined') return;
  Object.keys(localStorage).forEach((key) => {
    if (key.startsWith(LOCAL_CACHE_PREFIX)) {
      localStorage.removeItem(key);
    }
  });
}

/**
 * Read all cached analysis_* entries into a dictionary keyed by gameId.
 */
export function readAllLocalAnalysisMap(): Record<string, LocalAnalysisCache | null> {
  if (typeof localStorage === 'undefined') return {};
  const result: Record<string, LocalAnalysisCache | null> = {};
  Object.keys(localStorage).forEach((key) => {
    if (key.startsWith(LOCAL_CACHE_PREFIX)) {
      const gameId = key.slice(LOCAL_CACHE_PREFIX.length);
      result[gameId] = readLocalAnalysis(gameId);
    }
  });
  return result;
}

/**
 * Determine the status badge class and tooltip label for a game list item.
 */
export function getGameAnalysisStatus(
  gameId: string,
  analyzedGames: AnalyzedGameSummary[],
  currentlyAnalyzingGameId: string | null,
  localAnalysis: LocalAnalysisCache | null
): { statusClass: GameStatusClass; title: string; symbol: string } {
  const serverGame = analyzedGames.find((ag) => ag.id === gameId);
  const isBackendAnalyzed = serverGame !== undefined;
  const isBackendDeep = isBackendAnalyzed && serverGame.depth >= 30;
  const isAnalyzing = currentlyAnalyzingGameId === gameId;
  const isLocalComplete = localAnalysis?.completed === true;
  const isLocalIncomplete = !isLocalComplete && (localAnalysis?.evaluations?.length ?? 0) > 0;

  let statusClass: GameStatusClass = '';
  if (isBackendDeep) statusClass = 'backend';
  else if (isAnalyzing) statusClass = 'analyzing-local';
  else if (isLocalComplete || (isBackendAnalyzed && serverGame.depth < 30)) statusClass = 'local';
  else if (isLocalIncomplete) statusClass = 'incomplete';

  const titles: Record<GameStatusClass, string> = {
    backend: 'Server Analysis Available',
    'analyzing-local': 'Analyzing (Local)...',
    local: 'Local Analysis Available',
    incomplete: 'Incomplete Local Analysis',
    '': ''
  };

  return {
    statusClass,
    title: titles[statusClass],
    symbol: statusClass === 'incomplete' ? '▲' : '●'
  };
}

/**
 * Build display metadata for the current move's quality badge.
 */
export function getQualityDisplayInfo(
  quality: MoveQuality | undefined,
  currentIndex: number,
  userColor: PlayerColor | null
): { label: string; icon: string } | null {
  if (!quality || quality === 'normal') return null;
  const playerMoved: PlayerColor = currentIndex % 2 !== 0 ? 'w' : 'b';
  const isUser = userColor === playerMoved;
  const colorLabel = playerMoved === 'w' ? 'W' : 'B';
  const prefix = isUser ? '' : `(${colorLabel}) `;

  const map: Record<Exclude<MoveQuality, 'normal'>, { name: string; icon: string }> = {
    brilliant: { name: 'Brilliant!!', icon: '!!' },
    great: { name: 'Great!', icon: '!' },
    best: { name: 'Best', icon: '★' },
    mistake: { name: 'Mistake', icon: '?' },
    miss: { name: 'Miss', icon: 'X' },
    blunder: { name: 'Blunder', icon: '??' }
  };

  const entry = map[quality];
  return { label: `${prefix}${entry.name}`, icon: entry.icon };
}

/**
 * Play a UCI move string (e.g. "e2e4" or "e7e8q") on a given FEN position.
 * Returns move details on success, or null if the move is invalid/illegal.
 */
export function playUciMoveOnFen(
  fen: string,
  uciMove: string
): { fen: string; san: string; from: string; to: string } | null {
  if (!uciMove || uciMove.length < 4) return null;
  const from = uciMove.slice(0, 2);
  const to = uciMove.slice(2, 4);
  const promotion = uciMove.length >= 5 ? uciMove[4] : 'q';

  try {
    const game = new Chess(fen);
    const move = game.move({ from, to, promotion });
    if (!move) return null;
    return {
      fen: game.fen(),
      san: move.san,
      from: move.from,
      to: move.to
    };
  } catch {
    return null;
  }
}

/**
 * Derive a human-readable game status overlay message from the current position and PGN result.
 */
export function getGameStatusMessage(
  fen: string,
  currentIndex: number,
  totalPositions: number,
  pgnResult: string | null
): string | null {
  try {
    const game = new Chess(fen);
    if (game.isCheckmate()) {
      return game.turn() === 'w' ? 'Black wins by Checkmate' : 'White wins by Checkmate';
    }
    if (game.isStalemate()) return 'Draw by Stalemate';
    if (game.isThreefoldRepetition()) return 'Draw by Threefold Repetition';
    if (game.isInsufficientMaterial()) return 'Draw by Insufficient Material';
    if (game.isDraw()) return 'Draw';
  } catch {
    return null;
  }

  if (currentIndex === totalPositions - 1 && pgnResult && pgnResult !== '*') {
    if (pgnResult === '1-0') return 'White wins';
    if (pgnResult === '0-1') return 'Black wins';
    if (pgnResult === '1/2-1/2') return 'Draw';
    return `Result: ${pgnResult}`;
  }

  return null;
}
