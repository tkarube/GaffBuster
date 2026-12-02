import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectRecentChessComGames,
  extractGameId,
  getGameAnalysisStatus,
  getQualityDisplayInfo,
  playUciMoveOnFen
} from '../src/utils/game.ts';
import type { ChessComGame } from '../src/types/chess.ts';
import { START_FEN } from '../src/utils/evaluation.ts';

describe('frontend/src/utils/game', () => {
  it('extracts game IDs from Chess.com and local URLs', () => {
    assert.equal(extractGameId('https://www.chess.com/game/live/123456'), '123456');
    assert.equal(extractGameId('local/my-game-1'), 'my-game-1');
    assert.equal(extractGameId(''), '');
  });

  it('determines game status badges in priority order', () => {
    const deep = getGameAnalysisStatus('g1', [{ id: 'g1', depth: 30 }], null, null);
    assert.equal(deep.statusClass, 'backend');

    const active = getGameAnalysisStatus('g2', [], 'g2', null);
    assert.equal(active.statusClass, 'analyzing-local');

    const localDone = getGameAnalysisStatus('g3', [], null, {
      evaluations: [{ move: 1, eval: 0.2 }],
      completed: true
    });
    assert.equal(localDone.statusClass, 'local');

    const localPartial = getGameAnalysisStatus('g4', [], null, {
      evaluations: [{ move: 1, eval: 0.2 }]
    });
    assert.equal(localPartial.statusClass, 'incomplete');
    assert.equal(localPartial.symbol, '▲');
  });

  it('formats quality display info with opponent color prefix when appropriate', () => {
    assert.deepEqual(getQualityDisplayInfo('brilliant', 1, 'w'), {
      label: 'Brilliant!!',
      icon: '!!'
    });
    assert.deepEqual(getQualityDisplayInfo('blunder', 2, 'w'), {
      label: '(B) Blunder',
      icon: '??'
    });
    assert.equal(getQualityDisplayInfo('normal', 1, 'w'), null);
  });

  it('executes valid UCI moves including promotions and rejects illegal moves', () => {
    const opening = playUciMoveOnFen(START_FEN, 'e2e4');
    assert.ok(opening);
    assert.equal(opening.san, 'e4');
    assert.equal(opening.from, 'e2');
    assert.equal(opening.to, 'e4');

    const promoFen = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
    const promoted = playUciMoveOnFen(promoFen, 'a7a8n');
    assert.ok(promoted);
    assert.equal(promoted.san, 'a8=N');

    assert.equal(playUciMoveOnFen(START_FEN, 'e2e5'), null);
    assert.equal(playUciMoveOnFen(START_FEN, 'bad'), null);
  });

  it('collects recent games across previous monthly archives when latest month has fewer than limit', async () => {
    const makeGame = (id: number, endTime: number, pgn = '1. e4 e5'): ChessComGame => ({
      url: `https://www.chess.com/game/live/${id}`,
      pgn,
      end_time: endTime,
      white: { username: 'mebukichi' },
      black: { username: 'opponent' }
    });

    const archivesByUrl: Record<string, ChessComGame[]> = {
      'https://api.chess.com/pub/player/u/games/2026/09': [makeGame(1, 100), makeGame(2, 200)],
      'https://api.chess.com/pub/player/u/games/2026/10': [
        makeGame(3, 300),
        makeGame(4, 400),
        makeGame(5, 500, '') // unfinished / missing PGN
      ],
      'https://api.chess.com/pub/player/u/games/2026/11': [makeGame(6, 600)]
    };

    const fetched: string[] = [];
    const games = await collectRecentChessComGames(
      Object.keys(archivesByUrl),
      async (url) => {
        fetched.push(url);
        return archivesByUrl[url] || [];
      },
      4
    );

    assert.deepEqual(
      games.map((g) => extractGameId(g.url)),
      ['6', '4', '3', '2']
    );
    assert.equal(fetched.length, 3);
  });

  it('stops fetching older archives once enough recent games are found', async () => {
    const makeGame = (id: number, endTime: number): ChessComGame => ({
      url: `https://www.chess.com/game/live/${id}`,
      pgn: '1. e4 e5',
      end_time: endTime,
      white: { username: 'mebukichi' },
      black: { username: 'opponent' }
    });

    const fetched: string[] = [];
    const games = await collectRecentChessComGames(
      ['2026/10', '2026/11'],
      async (url) => {
        fetched.push(url);
        return url === '2026/11'
          ? [makeGame(1, 100), makeGame(2, 200), makeGame(3, 300)]
          : [makeGame(0, 50)];
      },
      2
    );

    assert.deepEqual(fetched, ['2026/11']);
    assert.deepEqual(
      games.map((g) => extractGameId(g.url)),
      ['3', '2']
    );
  });
});
