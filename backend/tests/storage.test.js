const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isValidGameId, atomicWriteJson, readJsonSafe, loadLocalGames } = require('../lib/storage');

describe('backend/lib/storage', () => {
    it('validates game IDs and rejects path traversal attempts', () => {
        assert.equal(isValidGameId('123456789'), true);
        assert.equal(isValidGameId('game-abc-123'), true);
        assert.equal(isValidGameId('../secret'), false);
        assert.equal(isValidGameId('game/sub'), false);
        assert.equal(isValidGameId(''), false);
        assert.equal(isValidGameId(null), false);
    });

    it('writes JSON atomically and creates missing parent directories', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gaffbuster-storage-'));
        try {
            const target = path.join(tmpRoot, 'nested', 'result.json');
            const payload = { gameId: 'abc', evaluations: [{ move: 0, eval: 0.1 }] };

            atomicWriteJson(target, payload);
            assert.deepEqual(readJsonSafe(target, null), payload);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('falls back to in-place write when parent directory disallows temp files', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gaffbuster-ro-dir-'));
        const target = path.join(tmpRoot, 'analyzed_games.json');
        try {
            fs.writeFileSync(target, '[]', 'utf8');
            fs.chmodSync(tmpRoot, 0o555);

            const payload = ['local/123', 'https://www.chess.com/game/live/456'];
            atomicWriteJson(target, payload);
            assert.deepEqual(readJsonSafe(target, null), payload);
        } finally {
            fs.chmodSync(tmpRoot, 0o755);
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('loads valid PGNs while skipping corrupted files', () => {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gaffbuster-pgns-'));
        try {
            const validPgn = [
                '[Event "Test"]',
                '[White "Alice"]',
                '[Black "Bob"]',
                '[Result "1-0"]',
                '[Date "2026.01.02"]',
                '',
                '1. e4 e5 2. Nf3 Nc6 1-0'
            ].join('\n');

            fs.writeFileSync(path.join(tmpRoot, 'good-game.pgn'), validPgn, 'utf8');
            fs.writeFileSync(path.join(tmpRoot, 'broken-game.pgn'), '1. Zz9 ??? invalid', 'utf8');

            const skipped = [];
            const games = loadLocalGames(tmpRoot, (file) => skipped.push(file));

            assert.equal(games.length, 1);
            assert.equal(games[0].id, 'good-game');
            assert.equal(games[0].white, 'Alice');
            assert.equal(games[0].black, 'Bob');
            assert.deepEqual(skipped, ['broken-game.pgn']);
        } finally {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });
});
