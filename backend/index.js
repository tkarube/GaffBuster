const express = require('express');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const { createProxyMiddleware } = require('http-proxy-middleware');
const basicAuth = require('express-basic-auth');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const { parseBasicAuthHeader, verifyCredentials } = require('./lib/auth');
const {
    calculateResourceSplit,
    spawnStockfish,
    configureUciEngine,
    killStockfish,
    attachLineReader,
    cleanupOrphanedStockfish
} = require('./lib/stockfish-process');
const {
    isValidGameId,
    ensureDir,
    readJsonSafe,
    atomicWriteJson,
    loadLocalGames
} = require('./lib/storage');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const PORT = 5000;
const RESULTS_DIR = path.join(__dirname, 'results');
const PGNS_DIR = path.join(__dirname, 'pgns');
const PAUSE_FILE = path.join(RESULTS_DIR, 'bot_pause.signal');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Log basic info for every request except Vite HMR internal traffic
app.use((req, res, next) => {
    if (!req.path.startsWith('/_')) {
        console.log(`[Backend] HTTP ${req.method} ${req.path}`);
    }
    next();
});

const totalCores = (() => {
    try {
        return os.cpus().length || 1;
    } catch {
        return 1;
    }
})();
console.log(`[Backend] Detected ${totalCores} CPU cores`);

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: { error: 'Too many requests' }
});
app.use('/api/', limiter);

const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const users = JSON.parse(fs.readFileSync(path.join(__dirname, 'users.json'), 'utf8'));

const tlsOptions = {
    key: fs.readFileSync(path.join(__dirname, '../certs/key.pem')),
    cert: fs.readFileSync(path.join(__dirname, '../certs/cert.pem'))
};

const server = https.createServer(tlsOptions, app);

const authMiddleware = basicAuth({
    authorizer: (username, password, cb) => {
        verifyCredentials(username, password, users)
            .then((ok) => cb(null, ok))
            .catch((err) => cb(err, false));
    },
    authorizeAsync: true,
    challenge: true,
    realm: 'Chess Analysis Tool'
});

app.use((req, res, next) => {
    if (req.path === '/ws') return next();
    authMiddleware(req, res, next);
});

app.get('/api/config', (req, res) => {
    res.json({
        chessComUsername: config.chessComUsername || '',
        timezone: config.timezone || 'Asia/Tokyo',
        scanDepth: config.scanDepth || 22,
        analysisDepth: config.analysisDepth || 30
    });
});

app.post('/api/save-analysis', (req, res) => {
    const { gameId, evaluations, pgn, white, black, endTime, analysisDepth } = req.body || {};
    if (!isValidGameId(gameId) || !Array.isArray(evaluations)) {
        return res.status(400).json({ error: 'Invalid data' });
    }

    console.log(`[Backend] Saving frontend analysis: ${gameId} (${evaluations.length} positions)`);
    const filePath = path.join(RESULTS_DIR, `${gameId}.json`);
    const pgnPath = path.join(PGNS_DIR, `${gameId}.pgn`);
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
            ensureDir(PGNS_DIR);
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

        // Merge new evaluations while preserving non-placeholder existing entries
        const evMap = new Map();
        data.evaluations.forEach((entry) => evMap.set(entry.move, entry));
        evaluations.forEach((entry) => {
            const existingEntry = evMap.get(entry.move);
            if (!existingEntry || existingEntry.quality === 'normal') {
                evMap.set(entry.move, entry);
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

app.get('/api/analysis/:gameId', (req, res) => {
    const { gameId } = req.params;
    if (!isValidGameId(gameId)) {
        return res.status(400).json({ error: 'Invalid ID' });
    }

    const filePath = path.join(RESULTS_DIR, `${gameId}.json`);
    if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'Not found' });
    }

    const data = readJsonSafe(filePath, null);
    if (!data) {
        return res.status(500).json({ error: 'Corrupted analysis file' });
    }
    res.json(data);
});

app.get('/api/analyzed-ids', (req, res) => {
    if (!fs.existsSync(RESULTS_DIR)) return res.json([]);
    try {
        const files = fs.readdirSync(RESULTS_DIR).filter((f) => f.endsWith('.json'));
        const analyzed = [];
        for (const file of files) {
            const gameId = file.replace(/\.json$/, '');
            const data = readJsonSafe(path.join(RESULTS_DIR, file), null);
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

app.get('/api/local-games', (req, res) => {
    const games = loadLocalGames(PGNS_DIR, (file, err) => {
        console.warn(`[Backend] Skipping corrupted PGN file ${file}: ${err.message}`);
    });
    res.json(games);
});

const wss = new WebSocketServer({ noServer: true, path: '/ws' });
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://localhost:5173';
const proxy = createProxyMiddleware({
    target: FRONTEND_URL,
    changeOrigin: true,
    secure: false,
    ws: false
});

server.on('upgrade', async (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws') {
        proxy.upgrade(req, socket, head);
        return;
    }

    const creds = parseBasicAuthHeader(req.headers.authorization);
    if (!creds) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="Chess Analysis Tool"\r\n\r\n');
        socket.destroy();
        return;
    }

    try {
        const isAuthorized = await verifyCredentials(creds.username, creds.password, users);
        if (socket.destroyed) return;

        if (isAuthorized) {
            wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
        } else {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            socket.destroy();
        }
    } catch (err) {
        console.error('[Backend] WebSocket auth error:', err.message);
        if (!socket.destroyed) {
            socket.write('HTTP/1.1 500 Internal Server Error\r\n\r\n');
            socket.destroy();
        }
    }
});

app.use('/', proxy);

let activeWs = null;
let stockfishMain = null;
let stockfishScan = null;

const removePauseFile = () => {
    if (fs.existsSync(PAUSE_FILE)) {
        try {
            fs.unlinkSync(PAUSE_FILE);
        } catch (err) {
            console.warn('[Backend] Failed to remove pause file:', err.message);
        }
    }
};

const createPauseFile = () => {
    try {
        ensureDir(RESULTS_DIR);
        if (!fs.existsSync(PAUSE_FILE)) {
            fs.writeFileSync(PAUSE_FILE, 'paused', 'utf8');
        }
    } catch (err) {
        console.warn('[Backend] Failed to create pause file:', err.message);
    }
};

const killEngines = () => {
    console.log('[Backend] Killing engine processes...');
    killStockfish(stockfishMain);
    killStockfish(stockfishScan);
    stockfishMain = null;
    stockfishScan = null;
};

removePauseFile();
cleanupOrphanedStockfish(console.log, '[Backend]');

wss.on('connection', (ws) => {
    if (activeWs) {
        console.log('[Backend] Closing previous connection');
        activeWs.close();
    }
    activeWs = ws;

    killEngines();
    console.log('[Backend] Frontend connected - Bot PAUSED');
    createPauseFile();

    stockfishMain = spawnStockfish(0);
    stockfishScan = spawnStockfish(10);

    let currentScanIndex = null;

    const setupEngine = (engine, label) => {
        if (!engine) return;
        engine.on('error', (err) => console.error(`[Engine ${label}] Error:`, err));
        engine.on('exit', (code, signal) => {
            console.log(`[Engine ${label}] Exited with code ${code}, signal ${signal}`);
            if (label === 'main' && stockfishMain === engine) stockfishMain = null;
            if (label === 'scan' && stockfishScan === engine) stockfishScan = null;
        });

        attachLineReader(
            engine.stdout,
            (line) => {
                if (ws.readyState !== 1) return;

                if (line === 'readyok') {
                    engine.ignoreUntilReady = false;
                    return;
                }

                if (engine.ignoreUntilReady) return;

                if (label === 'scan') {
                    if (line.startsWith('bestmove')) {
                        ws.send(JSON.stringify({ type: 'scan_complete', engine: label, index: currentScanIndex }));
                    } else if (line.includes('score')) {
                        ws.send(JSON.stringify({ type: 'info', engine: label, index: currentScanIndex, data: line }));
                    }
                } else if (label === 'main' && line.includes('score')) {
                    ws.send(JSON.stringify({ type: 'info', engine: label, data: line }));
                }
            },
            (rawChunk) => {
                const trimmed = rawChunk.trim();
                if (trimmed) console.log(`[Engine ${label}] ${trimmed}`);
            }
        );
    };

    const ensureScanEngineAndPartition = (stopMainFirst, logContext) => {
        if (!stockfishScan || !stockfishScan.stdin || !stockfishScan.stdin.writable) {
            console.log(`[Backend] Respawning scan engine (${logContext})`);
            stockfishScan = spawnStockfish(10);
            setupEngine(stockfishScan, 'scan');
        }

        const split = calculateResourceSplit(config);
        console.log(
            `[Backend] ${logContext} - Main: ${split.mainThreads}T/${split.mainHash}MB, Scan: ${split.scanThreads}T/${split.scanHash}MB (Total: ${split.totalThreads}T)`
        );

        configureUciEngine(stockfishMain, {
            threads: split.mainThreads,
            hash: split.mainHash,
            multipv: 3,
            stopFirst: stopMainFirst,
            isNewGame: true
        });
        configureUciEngine(stockfishScan, {
            threads: split.scanThreads,
            hash: split.scanHash,
            stopFirst: false,
            isNewGame: true
        });
    };

    setupEngine(stockfishMain, 'main');
    setupEngine(stockfishScan, 'scan');

    ws.on('message', (msg) => {
        try {
            const cmd = JSON.parse(msg.toString());
            console.log(`[Backend] Received command: ${cmd.type}`);

            switch (cmd.type) {
                case 'respawn_scan_engine': {
                    currentScanIndex = null;
                    if (stockfishScan) {
                        console.log('[Backend] Force respawning scan engine due to timeout');
                        killStockfish(stockfishScan);
                        stockfishScan = null;
                    }
                    break;
                }
                case 'uci': {
                    currentScanIndex = null;
                    ensureScanEngineAndPartition(false, 'UCI Setup');
                    break;
                }
                case 'position': {
                    if (!stockfishMain || !stockfishMain.stdin.writable) return;
                    stockfishMain.ignoreUntilReady = true;

                    if (cmd.fen === START_FEN) {
                        stockfishMain.stdin.write('stop\n');
                    } else if (cmd.fen) {
                        stockfishMain.stdin.write(`stop\nposition fen ${cmd.fen}\nisready\ngo movetime 300000\n`);
                    }
                    break;
                }
                case 'scan_position': {
                    currentScanIndex = cmd.index;
                    if (!cmd.fen) return;

                    if (!stockfishScan || !stockfishScan.stdin || !stockfishScan.stdin.writable) {
                        ensureScanEngineAndPartition(true, 'UCI Setup on Demand');
                    }

                    if (stockfishScan && stockfishScan.stdin.writable) {
                        const depth = config.scanDepth || 22;
                        stockfishScan.ignoreUntilReady = true;
                        stockfishScan.stdin.write(`stop\nposition fen ${cmd.fen}\nisready\ngo depth ${depth}\n`);
                    }
                    break;
                }
                case 'stop': {
                    if (stockfishMain && stockfishMain.stdin.writable) {
                        stockfishMain.stdin.write('stop\n');
                    }
                    break;
                }
                case 'stop_scan': {
                    currentScanIndex = null;
                    if (stockfishScan && stockfishScan.stdin.writable) {
                        stockfishScan.stdin.write('stop\n');
                    }
                    break;
                }
                case 'upgrade_main_engine': {
                    currentScanIndex = null;
                    const { totalThreads, totalHash } = calculateResourceSplit(config);

                    if (stockfishScan) {
                        console.log('[Backend] Terminating scan engine for full-power upgrade');
                        killStockfish(stockfishScan);
                        stockfishScan = null;
                    }

                    if (stockfishMain && stockfishMain.stdin.writable) {
                        console.log(`[Backend] Upgrading Main Engine to Full Power: ${totalThreads}T/${totalHash}MB`);
                        configureUciEngine(stockfishMain, {
                            threads: totalThreads,
                            hash: totalHash,
                            multipv: 3,
                            stopFirst: true,
                            isNewGame: false
                        });
                    }
                    break;
                }
                default:
                    console.warn(`[Backend] Unknown WebSocket command: ${cmd.type}`);
            }
        } catch (err) {
            console.error('[Backend] Failed to handle WebSocket message:', err.message);
        }
    });

    ws.on('close', () => {
        if (activeWs === ws) {
            console.log('[Backend] Frontend disconnected - Bot RESUMED');
            activeWs = null;
            removePauseFile();
            killEngines();
        }
    });
});

server.listen(PORT, '0.0.0.0', () => console.log(`[Backend] Listening on port ${PORT}`));

const shutdown = () => {
    console.log('[Backend] Shutting down...');
    if (activeWs) activeWs.close();
    killEngines();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
