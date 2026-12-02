const fs = require('fs');
const path = require('path');
const { Chess } = require('chess.js');
const axios = require('axios');

const { parseUciInfoLine, toWhitePovScore, postProcessEvaluations } = require('./lib/eval-utils');
const {
    spawnStockfish,
    configureUciEngine,
    killStockfish,
    attachLineReader,
    cleanupOrphanedStockfish
} = require('./lib/stockfish-process');
const { ensureDir, readJsonSafe, atomicWriteJson } = require('./lib/storage');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const ANALYZED_GAMES_PATH = path.join(__dirname, 'analyzed_games.json');
const RESULTS_DIR = path.join(__dirname, 'results');
const PGNS_DIR = path.join(__dirname, 'pgns');
const PAUSE_FILE = path.join(RESULTS_DIR, 'bot_pause.signal');
const DEFAULT_POLL_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

function log(msg) {
    const ts = new Date().toLocaleString('en-US', { hour12: false });
    console.log(`[${ts}] ${msg}`);
}

/**
 * Resolve polling interval from config.analysisIntervalHours,
 * falling back to the default 10 minutes when unset or invalid.
 * @param {{ analysisIntervalHours?: number } | null} config
 * @returns {number}
 */
function getPollIntervalMs(config) {
    const hours = Number(config && config.analysisIntervalHours);
    if (Number.isFinite(hours) && hours > 0) {
        return Math.round(hours * 60 * 60 * 1000);
    }
    return DEFAULT_POLL_INTERVAL_MS;
}

function isPaused() {
    return fs.existsSync(PAUSE_FILE);
}

function loadAnalyzedGames() {
    const data = readJsonSafe(ANALYZED_GAMES_PATH, []);
    return Array.isArray(data) ? data : [];
}

function saveAnalyzedGames(games) {
    atomicWriteJson(ANALYZED_GAMES_PATH, games);
}

class Engine {
    constructor(id, threads, hash) {
        this.id = id;
        this.threads = threads;
        this.hash = hash;
        this.stockfish = null;
        this.busy = false;
        this.currentEval = 0;
        this.resolver = null;
        this.depth = 0;
        this.lastDepth = 0;
        this.lastNps = 0;
    }

    async start() {
        return new Promise((resolve) => {
            if (this.stockfish) this.stop();
            this.stockfish = spawnStockfish(10);

            attachLineReader(this.stockfish.stdout, (line) => {
                if (this.resolver) {
                    const parsed = parseUciInfoLine(line);
                    if (parsed) {
                        if (parsed.depth !== null) this.lastDepth = parsed.depth;
                        if (parsed.evalValue !== null) this.currentEval = parsed.evalValue;
                        if (parsed.nps !== null) this.lastNps = parsed.nps;
                    }
                    if (line.startsWith('bestmove')) {
                        const res = this.resolver;
                        this.resolver = null;
                        this.busy = false;
                        res(this.currentEval);
                    }
                }
                if (line.includes('readyok')) resolve();
            });

            configureUciEngine(this.stockfish, {
                threads: this.threads,
                hash: this.hash,
                analyseMode: true
            });
        });
    }

    async getEvaluation(fen, depth) {
        if (this.busy) throw new Error('Engine busy');
        this.busy = true;
        this.depth = depth;
        this.currentEval = 0;
        this.lastNps = 0;

        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                log(`[Worker ${this.id}] Timeout for FEN: ${fen}`);
                this.resolver = null;
                this.busy = false;
                clearInterval(checkPause);
                resolve(0);
            }, 300000); // 5 min timeout per move

            const checkPause = setInterval(() => {
                if (isPaused()) {
                    log(`[Worker ${this.id}] Pause detected during evaluation. Stopping...`);
                    clearInterval(checkPause);
                    this.stop();
                    this.resolver = null;
                    this.busy = false;
                    clearTimeout(timer);
                    resolve(null);
                }
            }, 1000);

            this.resolver = (val) => {
                clearInterval(checkPause);
                clearTimeout(timer);
                resolve(val);
            };
            this.stockfish.stdin.write(`position fen ${fen}\n`);
            this.stockfish.stdin.write(`go depth ${depth}\n`);
        });
    }

    stop() {
        if (this.stockfish) {
            killStockfish(this.stockfish);
            this.stockfish = null;
            this.busy = false;
        }
    }
}

let activePool = null;

class WorkerPool {
    constructor(config) {
        this.config = config;
        this.workers = [];
        this.poolSize = 2; // Analyze 2 positions in parallel
        activePool = this;
    }

    async init() {
        const totalThreads = this.config.analysisThreads || this.config.threads || 8;
        const totalHash = this.config.hash || 8192;

        const threadsPerWorker = Math.max(1, Math.floor(totalThreads / this.poolSize));
        const hashPerWorker = Math.max(32, Math.floor(totalHash / this.poolSize));

        log(`[Pool] Initializing ${this.poolSize} workers (Each: ${threadsPerWorker}T/${hashPerWorker}MB)`);

        for (let i = 0; i < this.poolSize; i++) {
            const worker = new Engine(i, threadsPerWorker, hashPerWorker);
            await worker.start();
            this.workers.push(worker);
        }
    }

    async analyze(tasks, onProgress) {
        let completed = 0;
        const results = [];
        const queue = [...tasks];

        const runWorker = async (worker) => {
            while (queue.length > 0) {
                if (isPaused()) {
                    worker.stop();
                    while (isPaused()) {
                        await new Promise((r) => setTimeout(r, 2000));
                    }
                    await worker.start();
                    continue;
                }

                const task = queue.shift();
                log(`  [Worker ${worker.id}] Starting analysis: Move ${task.moveIndex} (Depth ${task.depth})`);
                const evalValue = await worker.getEvaluation(task.fen, task.depth);
                if (evalValue === null) {
                    // Put task back in queue if paused mid-search
                    queue.unshift(task);
                    continue;
                }

                const whitePovScore = toWhitePovScore(evalValue, task.fen);
                results.push({ move: task.moveIndex, fen: task.fen, eval: whitePovScore, depth: task.depth });
                completed++;
                onProgress(completed, tasks.length, worker.lastNps, results);
            }
        };

        await Promise.all(this.workers.map((w) => runWorker(w)));
        return results.sort((a, b) => a.move - b.move);
    }

    stop() {
        this.workers.forEach((w) => w.stop());
        this.workers = [];
    }
}

/**
 * Analyze a single game and persist results.
 * Returns true if the game completed (or was already analyzed at target depth),
 * and false if loading or saving failed so callers do not mark it as analyzed.
 */
async function analyzeGame(game, config) {
    const depth = config.analysisDepth || 30;
    const gameId = game.url.split('/').pop();
    const filePath = path.join(RESULTS_DIR, `${gameId}.json`);

    const chess = new Chess();
    try {
        chess.loadPgn(game.pgn);
    } catch (err) {
        log(`[Bot] Failed to load PGN for ${game.url}: ${err.message}`);
        return false;
    }

    const headers = chess.header();
    const whiteName = (game.white && game.white.username) || headers.White || 'White';
    const blackName = (game.black && game.black.username) || headers.Black || 'Black';
    const endTime = game.end_time || headers.EndTime || Math.floor(Date.now() / 1000);

    const history = chess.history({ verbose: true });
    const tempChess = new Chess();
    if (headers.FEN) {
        tempChess.load(headers.FEN);
    }

    const fens = [tempChess.fen()];
    for (const move of history) {
        tempChess.move(move);
        fens.push(tempChess.fen());
    }

    let evaluations = [];
    let existingDepth = 0;
    const existing = readJsonSafe(filePath, null);
    if (existing) {
        evaluations = Array.isArray(existing.evaluations) ? existing.evaluations : [];
        existingDepth = existing.analysisDepth || 0;
    }

    // Preserve any per-move evaluations that already meet or exceed target depth
    const preservedEvaluations = evaluations.filter((entry) => {
        const entryDepth =
            typeof entry.depth === 'number'
                ? entry.depth
                : entry.fen
                  ? existingDepth
                  : 0;
        return entryDepth >= depth;
    });
    const coveredMoves = new Set(preservedEvaluations.map((entry) => entry.move));

    if (coveredMoves.size >= fens.length && existingDepth >= depth) {
        log(`[Bot] Already analyzed at depth ${existingDepth}: ${game.url}`);
        return true;
    }

    const tasks = [];
    for (let i = 0; i < fens.length; i++) {
        if (!coveredMoves.has(i)) {
            tasks.push({ moveIndex: i, fen: fens[i], depth });
        }
    }

    evaluations = preservedEvaluations;

    if (existingDepth < depth) {
        log(`[Bot] Starting/Resuming analysis: ${game.url} (Target Depth ${depth}, Current Depth ${existingDepth}, Remaining ${tasks.length} positions)`);
    } else {
        log(`[Bot] Continuing analysis: ${game.url} (Depth ${depth}, Remaining ${tasks.length} positions)`);
    }

    const pool = new WorkerPool(config);
    try {
        if (tasks.length > 0) {
            await pool.init();
        }

        const newResults =
            tasks.length === 0
                ? []
                : await pool.analyze(tasks, (done, total, nps, currentBatch) => {
            const latestDepth = pool.workers.map((w) => w.lastDepth).filter((d) => d > 0);
            const avgDepth =
                latestDepth.length > 0
                    ? (latestDepth.reduce((a, b) => a + b, 0) / latestDepth.length).toFixed(1)
                    : 'N/A';
            log(
                `  [Progress] ${done}/${total} positions completed. (Avg Depth: ${avgDepth}/${depth}, Total NPS: ${((nps * pool.poolSize) / 1000000).toFixed(1)}M)`
            );

            const combinedEvals = [...evaluations, ...currentBatch].sort((a, b) => a.move - b.move);
            postProcessEvaluations(combinedEvals, fens, (msg) => log(`[Bot] ${msg}`));
            const partialResult = {
                url: game.url,
                pgn: game.pgn,
                white: whiteName,
                black: blackName,
                endTime,
                analysisDepth: combinedEvals.length >= fens.length ? depth : existingDepth,
                evaluations: combinedEvals
            };
            try {
                atomicWriteJson(filePath, partialResult);
            } catch (err) {
                log(`  [Bot] Error saving periodic result: ${err.message}`);
            }
        });

        evaluations = [...evaluations, ...newResults].sort((a, b) => a.move - b.move);
        postProcessEvaluations(evaluations, fens, (msg) => log(`[Bot] ${msg}`));
        const finalResult = {
            url: game.url,
            pgn: game.pgn,
            white: whiteName,
            black: blackName,
            endTime,
            analysisDepth: depth,
            evaluations
        };

        try {
            atomicWriteJson(filePath, finalResult);
        } catch (err) {
            log(`  [Bot] Error saving final result: ${err.message}`);
            return false;
        }

        log(`[Bot] Analysis complete: ${game.url}`);

        ensureDir(PGNS_DIR);
        try {
            fs.writeFileSync(path.join(PGNS_DIR, `${gameId}.pgn`), game.pgn, 'utf8');
        } catch (err) {
            log(`  [Bot] Error saving PGN: ${err.message}`);
        }

        return true;
    } finally {
        pool.stop();
    }
}

let isRunning = false;
let nextRunTimer = null;

async function runBot() {
    if (isRunning) return;
    isRunning = true;

    try {
        if (isPaused()) return;

        log('[Bot] Checking for new games...');
        const config = readJsonSafe(CONFIG_PATH, null);
        if (!config) {
            log('[Bot] config.json missing or unreadable');
            return;
        }

        const username = config.chessComUsername;
        if (!username || username === 'YOUR_CHESS_COM_USERNAME') {
            return;
        }

        const analyzedGames = loadAnalyzedGames();
        const targetDepth = config.analysisDepth || 30;

        // 1. Check local PGNs first
        if (fs.existsSync(PGNS_DIR)) {
            const localFiles = fs.readdirSync(PGNS_DIR).filter((f) => f.endsWith('.pgn'));
            for (const file of localFiles) {
                const gameId = file.replace(/\.pgn$/, '');
                const localUrl = `local/${gameId}`;
                const resultPath = path.join(RESULTS_DIR, `${gameId}.json`);

                let needsAnalysis = !analyzedGames.includes(localUrl);
                if (!needsAnalysis && fs.existsSync(resultPath)) {
                    const existing = readJsonSafe(resultPath, null);
                    if (existing && (existing.analysisDepth || 0) < targetDepth) {
                        needsAnalysis = true;
                    }
                }

                if (needsAnalysis) {
                    const pgn = fs.readFileSync(path.join(PGNS_DIR, file), 'utf8');
                    log(`[Bot] Found local game to analyze/upgrade: ${gameId}`);
                    const ok = await analyzeGame({ url: localUrl, pgn }, config);
                    if (ok && !analyzedGames.includes(localUrl)) {
                        analyzedGames.push(localUrl);
                        saveAnalyzedGames(analyzedGames);
                    }
                }
            }
        }

        // 2. Check Chess.com archives
        const archivesRes = await axios.get(`https://api.chess.com/pub/player/${username}/games/archives`);
        const archives = archivesRes.data && archivesRes.data.archives;
        if (archives && archives.length > 0) {
            const lastTwoArchives = archives.slice(-2).reverse();
            for (const archiveUrl of lastTwoArchives) {
                const gamesRes = await axios.get(archiveUrl);
                const games = (gamesRes.data && gamesRes.data.games ? gamesRes.data.games : []).reverse();
                for (const game of games) {
                    if (game.rules === 'chess' && !analyzedGames.includes(game.url)) {
                        const ok = await analyzeGame(game, config);
                        if (ok) {
                            analyzedGames.push(game.url);
                            saveAnalyzedGames(analyzedGames);
                        }
                    }
                }
            }
        }
    } catch (error) {
        log(`[Bot] Error in runBot: ${error.message}`);
    } finally {
        isRunning = false;
    }
}

function scheduleNextRun() {
    if (nextRunTimer) clearTimeout(nextRunTimer);
    const config = readJsonSafe(CONFIG_PATH, null);
    const intervalMs = getPollIntervalMs(config);
    log(`[Bot] Next check scheduled in ${Math.round(intervalMs / 60000)} minute(s)`);
    nextRunTimer = setTimeout(async () => {
        await runBot();
        scheduleNextRun();
    }, intervalMs);
}

function startDaemon() {
    ensureDir(RESULTS_DIR);
    cleanupOrphanedStockfish(log, '[Bot]');

    log('[Bot] Starting loop...');
    runBot().finally(() => scheduleNextRun());

    let watchTimer = null;
    if (fs.existsSync(RESULTS_DIR)) {
        fs.watch(RESULTS_DIR, () => {
            if (!isPaused() && !isRunning) {
                if (watchTimer) return;
                watchTimer = setTimeout(() => {
                    log('[Bot] Resume signal - Triggering check');
                    runBot();
                    watchTimer = null;
                }, 2000);
            }
        });
    }

    const shutdown = () => {
        log('[Bot] Shutting down bot...');
        if (activePool) activePool.stop();
        if (nextRunTimer) clearTimeout(nextRunTimer);
        process.exit(0);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}

if (require.main === module) {
    startDaemon();
}

module.exports = {
    DEFAULT_POLL_INTERVAL_MS,
    getPollIntervalMs
};
