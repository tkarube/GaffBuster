const fs = require('fs');

const {
    calculateResourceSplit,
    spawnStockfish,
    configureUciEngine,
    killStockfish,
    attachLineReader
} = require('../lib/stockfish-process');
const { ensureDir } = require('../lib/storage');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/**
 * Attach interactive Stockfish engine session management to a WebSocketServer.
 * @param {import('ws').WebSocketServer} wss
 * @param {{ config: Record<string, any>, resultsDir: string, pauseFile: string }} options
 */
function attachEngineWebSocket(wss, { config, resultsDir, pauseFile }) {
    let activeWs = null;
    let stockfishMain = null;
    let stockfishScan = null;

    const removePauseFile = () => {
        if (fs.existsSync(pauseFile)) {
            try {
                fs.unlinkSync(pauseFile);
            } catch (err) {
                console.warn('[Backend] Failed to remove pause file:', err.message);
            }
        }
    };

    const createPauseFile = () => {
        try {
            ensureDir(resultsDir);
            if (!fs.existsSync(pauseFile)) {
                fs.writeFileSync(pauseFile, 'paused', 'utf8');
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
                            ws.send(
                                JSON.stringify({
                                    type: 'scan_complete',
                                    engine: label,
                                    index: currentScanIndex
                                })
                            );
                        } else if (line.includes('score')) {
                            ws.send(
                                JSON.stringify({
                                    type: 'info',
                                    engine: label,
                                    index: currentScanIndex,
                                    data: line
                                })
                            );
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
                            stockfishMain.stdin.write(
                                `stop\nposition fen ${cmd.fen}\nisready\ngo movetime 300000\n`
                            );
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
                            stockfishScan.stdin.write(
                                `stop\nposition fen ${cmd.fen}\nisready\ngo depth ${depth}\n`
                            );
                        }
                        break;
                    }
                    case 'stop': {
                        if (stockfishMain && stockfishMain.stdin.writable) {
                            stockfishMain.ignoreUntilReady = true;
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
                            console.log(
                                `[Backend] Upgrading Main Engine to Full Power: ${totalThreads}T/${totalHash}MB`
                            );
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

    return {
        closeActiveSession: () => {
            if (activeWs) activeWs.close();
            removePauseFile();
            killEngines();
        }
    };
}

module.exports = {
    attachEngineWebSocket
};
