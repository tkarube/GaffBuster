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
});
