const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { createApiRouter } = require('../routes/api');

describe('backend/routes/api integration', () => {
    let server;
    let baseUrl;
    let tmpRoot;

    before(async () => {
        tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gaffbuster-api-'));
        const app = express();
        app.use(express.json());
        app.use(
            '/api',
            createApiRouter({
                config: {
                    chessComUsername: 'tester',
                    timezone: 'UTC',
                    scanDepth: 20,
                    analysisDepth: 30
                },
                resultsDir: path.join(tmpRoot, 'results'),
                pgnsDir: path.join(tmpRoot, 'pgns')
            })
        );

        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        if (tmpRoot) {
            fs.rmSync(tmpRoot, { recursive: true, force: true });
        }
    });

    it('returns sanitized config from GET /api/config', async () => {
        const res = await fetch(`${baseUrl}/api/config`);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.deepEqual(body, {
            chessComUsername: 'tester',
            timezone: 'UTC',
            scanDepth: 20,
            analysisDepth: 30
        });
    });

    it('rejects invalid payloads on POST /api/save-analysis', async () => {
        const badId = await fetch(`${baseUrl}/api/save-analysis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gameId: '../escape', evaluations: [] })
        });
        assert.equal(badId.status, 400);

        const nonArray = await fetch(`${baseUrl}/api/save-analysis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ gameId: 'game-1', evaluations: 'not-an-array' })
        });
        assert.equal(nonArray.status, 400);
    });

    it('saves, retrieves, and lists analyses and local PGNs', async () => {
        const samplePgn = [
            '[Event "Live"]',
            '[White "Alice"]',
            '[Black "Bob"]',
            '[Result "1-0"]',
            '[Date "2026.02.01"]',
            '',
            '1. e4 e5 1-0'
        ].join('\n');

        const saveRes = await fetch(`${baseUrl}/api/save-analysis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                gameId: 'game-100',
                evaluations: [
                    { move: 0, eval: 0.2, quality: 'normal' },
                    { move: 1, eval: 0.4, quality: 'best' }
                ],
                pgn: samplePgn,
                white: 'Alice',
                black: 'Bob',
                analysisDepth: 22
            })
        });
        assert.equal(saveRes.status, 200);

        const getRes = await fetch(`${baseUrl}/api/analysis/game-100`);
        assert.equal(getRes.status, 200);
        const saved = await getRes.json();
        assert.equal(saved.analysisDepth, 22);
        assert.equal(saved.evaluations.length, 2);

        const idsRes = await fetch(`${baseUrl}/api/analyzed-ids`);
        assert.equal(idsRes.status, 200);
        const ids = await idsRes.json();
        assert.deepEqual(ids, [{ id: 'game-100', depth: 22 }]);

        const localRes = await fetch(`${baseUrl}/api/local-games`);
        assert.equal(localRes.status, 200);
        const localGames = await localRes.json();
        assert.equal(localGames.length, 1);
        assert.equal(localGames[0].id, 'game-100');
        assert.equal(localGames[0].white, 'Alice');

        const notFound = await fetch(`${baseUrl}/api/analysis/does-not-exist`);
        assert.equal(notFound.status, 404);
    });

    it('keeps deeper per-move evaluations and refuses shallower overwrites on POST /api/save-analysis', async () => {
        // Initial save at depth 22
        const firstRes = await fetch(`${baseUrl}/api/save-analysis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                gameId: 'game-depth',
                evaluations: [
                    { move: 1, eval: 0.3, depth: 22, quality: 'best' },
                    { move: 2, eval: -0.5, depth: 22, quality: 'mistake' }
                ],
                analysisDepth: 22
            })
        });
        assert.equal(firstRes.status, 200);

        // Upgrade move 1 to depth 36, while sending a shallower depth 15 for move 2
        const secondRes = await fetch(`${baseUrl}/api/save-analysis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                gameId: 'game-depth',
                evaluations: [
                    { move: 1, eval: 1.45, depth: 36, quality: 'great' },
                    { move: 2, eval: 0.1, depth: 15, quality: 'best' }
                ],
                analysisDepth: 22
            })
        });
        assert.equal(secondRes.status, 200);

        const getRes = await fetch(`${baseUrl}/api/analysis/game-depth`);
        assert.equal(getRes.status, 200);
        const saved = await getRes.json();

        assert.equal(saved.analysisDepth, 22);
        assert.equal(saved.evaluations[0].move, 1);
        assert.equal(saved.evaluations[0].eval, 1.45);
        assert.equal(saved.evaluations[0].depth, 36);
        assert.equal(saved.evaluations[0].quality, 'great');

        // Move 2 must retain its deeper depth-22 evaluation
        assert.equal(saved.evaluations[1].move, 2);
        assert.equal(saved.evaluations[1].eval, -0.5);
        assert.equal(saved.evaluations[1].depth, 22);
        assert.equal(saved.evaluations[1].quality, 'mistake');
    });

    it('upgrades legacy entries missing both depth and fen even when file analysisDepth is 30', async () => {
        const legacyPath = path.join(tmpRoot, 'results', 'game-legacy.json');
        fs.writeFileSync(
            legacyPath,
            JSON.stringify({
                gameId: 'game-legacy',
                analysisDepth: 30,
                evaluations: [
                    { move: 1, fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', eval: 0.29 },
                    { move: 16, eval: 6.38, quality: 'blunder' }
                ]
            }),
            'utf8'
        );

        const res = await fetch(`${baseUrl}/api/save-analysis`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                gameId: 'game-legacy',
                evaluations: [
                    { move: 1, eval: 0.1, depth: 20, quality: 'best' },
                    { move: 16, eval: 1.39, depth: 24, quality: 'normal' }
                ],
                analysisDepth: 30
            })
        });
        assert.equal(res.status, 200);

        const getRes = await fetch(`${baseUrl}/api/analysis/game-legacy`);
        const saved = await getRes.json();
        // Move 1 had fen (legacy bot depth 30), so depth 20 must not overwrite it
        assert.equal(saved.evaluations[0].eval, 0.29);
        // Move 16 lacked both depth and fen (legacy untrusted scan), so depth 24 upgrades it
        assert.equal(saved.evaluations[1].eval, 1.39);
        assert.equal(saved.evaluations[1].depth, 24);
    });
});
