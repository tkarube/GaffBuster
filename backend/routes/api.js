const express = require('express');
const fs = require('fs');
const path = require('path');

const {
    isValidGameId,
    ensureDir,
    readJsonSafe,
    atomicWriteJson,
    loadLocalGames
} = require('../lib/storage');

/**
 * Create the Express router handling all /api/* endpoints.
 * @param {{ config: Record<string, any>, resultsDir: string, pgnsDir: string }} options
 */
function createApiRouter({ config, resultsDir, pgnsDir }) {
    const router = express.Router();

    router.get('/config', (req, res) => {
        res.json({
            chessComUsername: config.chessComUsername || '',
            timezone: config.timezone || 'Asia/Tokyo',
            scanDepth: config.scanDepth || 22,
            analysisDepth: config.analysisDepth || 30
        });
    });

    router.post('/save-analysis', (req, res) => {
        const { gameId, evaluations, pgn, white, black, endTime, analysisDepth } = req.body || {};
        if (!isValidGameId(gameId) || !Array.isArray(evaluations)) {
            return res.status(400).json({ error: 'Invalid data' });
        }

        console.log(`[Backend] Saving frontend analysis: ${gameId} (${evaluations.length} positions)`);
        const filePath = path.join(resultsDir, `${gameId}.json`);
        const pgnPath = path.join(pgnsDir, `${gameId}.pgn`);
        const currentDepth = analysisDepth || config.scanDepth || 22;

        let data = {
            gameId,
            url: '',
            pgn,
            white,
            black,
            endTime,
            evaluations: [],
            analysisDepth: currentDepth
        };

        try {
            if (pgn) {
                ensureDir(pgnsDir);
                fs.writeFileSync(pgnPath, pgn, 'utf8');
            }

            const existing = readJsonSafe(filePath, null);
            if (existing) {
                const mergedDepth = Math.max(existing.analysisDepth || 0, currentDepth);
                data = {
                    ...data,
                    ...existing,
                    evaluations: Array.isArray(existing.evaluations) ? existing.evaluations : [],
                    analysisDepth: mergedDepth
                };
            }

            // Merge evaluations per move, preferring entries with a deeper search depth
            const existingFallbackDepth = existing ? existing.analysisDepth || 0 : 0;
            const evMap = new Map();
            data.evaluations.forEach((entry) => evMap.set(entry.move, entry));
            evaluations.forEach((entry) => {
                const existingEntry = evMap.get(entry.move);
                if (!existingEntry) {
                    evMap.set(entry.move, {
                        ...entry,
                        depth: typeof entry.depth === 'number' ? entry.depth : currentDepth
                    });
                    return;
                }

                const existingMoveDepth =
                    typeof existingEntry.depth === 'number'
                        ? existingEntry.depth
                        : existingEntry.fen
                          ? existingFallbackDepth
                          : 0;
                const incomingMoveDepth =
                    typeof entry.depth === 'number' ? entry.depth : currentDepth;

                if (
                    incomingMoveDepth > existingMoveDepth ||
                    (incomingMoveDepth === existingMoveDepth &&
                        (!existingEntry.quality || existingEntry.quality === 'normal'))
                ) {
                    evMap.set(entry.move, {
                        ...existingEntry,
                        ...entry,
                        depth: Math.max(existingMoveDepth, incomingMoveDepth)
                    });
                }
            });
            data.evaluations = Array.from(evMap.values()).sort((a, b) => a.move - b.move);

            atomicWriteJson(filePath, data);
            res.json({ success: true });
        } catch (err) {
            console.error(`[Backend] Failed to save analysis for ${gameId}:`, err.message);
            res.status(500).json({ error: 'Failed to save analysis' });
        }
    });

    router.get('/analysis/:gameId', (req, res) => {
        const { gameId } = req.params;
        if (!isValidGameId(gameId)) {
            return res.status(400).json({ error: 'Invalid ID' });
        }

        const filePath = path.join(resultsDir, `${gameId}.json`);
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: 'Not found' });
        }

        const data = readJsonSafe(filePath, null);
        if (!data) {
            return res.status(500).json({ error: 'Corrupted analysis file' });
        }
        res.json(data);
    });

    router.get('/analyzed-ids', (req, res) => {
        if (!fs.existsSync(resultsDir)) return res.json([]);
        try {
            const files = fs.readdirSync(resultsDir).filter((f) => f.endsWith('.json'));
            const analyzed = [];
            for (const file of files) {
                const gameId = file.replace(/\.json$/, '');
                const data = readJsonSafe(path.join(resultsDir, file), null);
                if (data) {
                    analyzed.push({ id: gameId, depth: data.analysisDepth || 0 });
                }
            }
            res.json(analyzed);
        } catch (err) {
            console.error('[Backend] Failed to list analyzed IDs:', err.message);
            res.json([]);
        }
    });

    router.get('/local-games', (req, res) => {
        const games = loadLocalGames(pgnsDir, (file, err) => {
            console.warn(`[Backend] Skipping corrupted PGN file ${file}: ${err.message}`);
        });
        res.json(games);
    });

    return router;
}

module.exports = {
    createApiRouter
};
