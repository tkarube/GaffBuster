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

const { parseBasicAuthHeader, verifyCredentials, createUserStore } = require('./lib/auth');
const { cleanupOrphanedStockfish } = require('./lib/stockfish-process');
const { createApiRouter } = require('./routes/api');
const { attachEngineWebSocket } = require('./ws/engine-session');

const PORT = 5000;
const RESULTS_DIR = path.join(__dirname, 'results');
const PGNS_DIR = path.join(__dirname, 'pgns');
const PAUSE_FILE = path.join(RESULTS_DIR, 'bot_pause.signal');
const FRONTEND_URL = process.env.FRONTEND_URL || 'https://localhost:5173';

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
const userStore = createUserStore(path.join(__dirname, 'users.json'));

const tlsOptions = {
    key: fs.readFileSync(path.join(__dirname, '../certs/key.pem')),
    cert: fs.readFileSync(path.join(__dirname, '../certs/cert.pem'))
};

const server = https.createServer(tlsOptions, app);

const authMiddleware = basicAuth({
    authorizer: (username, password, cb) => {
        verifyCredentials(username, password, userStore.getUsers())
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

app.use(
    '/api',
    createApiRouter({
        config,
        resultsDir: RESULTS_DIR,
        pgnsDir: PGNS_DIR
    })
);

const wss = new WebSocketServer({ noServer: true, path: '/ws' });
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
        const isAuthorized = await verifyCredentials(creds.username, creds.password, userStore.getUsers());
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

cleanupOrphanedStockfish(console.log, '[Backend]');
const engineSession = attachEngineWebSocket(wss, {
    config,
    resultsDir: RESULTS_DIR,
    pauseFile: PAUSE_FILE
});

server.listen(PORT, '0.0.0.0', () => console.log(`[Backend] Listening on port ${PORT}`));

const shutdown = () => {
    console.log('[Backend] Shutting down...');
    engineSession.closeActiveSession();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
