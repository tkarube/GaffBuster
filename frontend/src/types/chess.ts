export type PlayerColor = 'w' | 'b';
export type BoardOrientation = 'white' | 'black';
export type WsStatus = 'connecting' | 'open' | 'closed';

export type MoveQuality =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'mistake'
  | 'miss'
  | 'blunder'
  | 'normal';

export type StatCategory = Exclude<MoveQuality, 'normal'>;

export interface GraphPoint {
  move: number;
  eval: number;
  depth?: number;
  quality?: MoveQuality;
  analyzed?: boolean;
}

export interface LiveEvaluation {
  fen: string;
  score: number;
  label: string;
  depth: number;
}

export interface MoveStats {
  brilliant: number;
  great: number;
  best: number;
  mistake: number;
  miss: number;
  blunder: number;
}

export interface CandidateMove {
  rank: number;
  score: string;
  move: string;
}

export interface LastMoveSquare {
  from: string;
  to: string;
}

export interface ScanTask {
  fen: string;
  index: number;
}

export interface PlayersInfo {
  white: string;
  black: string;
}

export interface OriginalGameSnapshot {
  allFens: string[];
  moveHistory: string[];
  lastMoveSquares: Array<LastMoveSquare | null>;
  pgnResult: string | null;
}

export interface AnalyzedGameSummary {
  id: string;
  depth: number;
}

export interface ChessComGame {
  url: string;
  pgn: string;
  end_time: number;
  rules?: string;
  white: {
    username: string;
  };
  black: {
    username: string;
  };
}

export interface LocalGame {
  id: string;
  white: string;
  black: string;
  result: string;
  date: string;
  time: string;
  pgn: string;
}

export interface SavedEvaluation {
  move: number;
  eval: number | string;
  fen?: string;
  depth?: number;
  quality?: MoveQuality;
}

export interface LocalAnalysisCache {
  evaluations: SavedEvaluation[];
  completed?: boolean;
  analysisDepth?: number;
}

export interface BackendAnalysisResponse {
  gameId?: string;
  url?: string;
  pgn?: string;
  white?: string;
  black?: string;
  endTime?: number;
  analysisDepth?: number;
  evaluations: SavedEvaluation[];
}

export interface AppConfig {
  chessComUsername: string;
  timezone: string;
  scanDepth: number;
  analysisDepth: number;
}

export type GameStatusClass = 'backend' | 'analyzing-local' | 'local' | 'incomplete' | '';

export interface EngineWsMessage {
  type: 'info' | 'scan_complete';
  engine?: 'main' | 'scan';
  index?: number | null;
  data?: string;
}
