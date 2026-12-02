const { spawn, execSync } = require('child_process');
const os = require('os');

/**
 * Calculate 50/50 CPU thread and hash allocation for main and scan engines.
 * @param {{ threads?: number, hash?: number }} config
 */
function calculateResourceSplit(config = {}) {
    const totalThreads = Math.max(1, Number(config.threads) || 8);
    const totalHash = Math.max(64, Number(config.hash) || 8192);

    const mainThreads = Math.max(1, Math.floor(totalThreads * 0.5));
    const scanThreads = Math.max(1, totalThreads - mainThreads);

    const mainHash = Math.max(32, Math.floor(totalHash * 0.5));
    const scanHash = Math.max(32, totalHash - mainHash);

    return {
        totalThreads,
        totalHash,
        mainThreads,
        scanThreads,
        mainHash,
        scanHash
    };
}

/**
 * Spawn a Stockfish child process and optionally set its OS scheduling priority.
 * @param {number} [priority]
 */
function spawnStockfish(priority) {
    const proc = spawn('stockfish');
    if (typeof priority === 'number' && proc.pid) {
        try {
            os.setPriority(proc.pid, priority);
        } catch {
            // Priority adjustment may fail under restricted permissions; safe to ignore.
        }
    }
    return proc;
}

/**
 * Send UCI configuration commands to a running Stockfish engine.
 * @param {import('child_process').ChildProcess | null} engine
 * @param {{ threads: number, hash: number, multipv?: number | null, analyseMode?: boolean, stopFirst?: boolean, isNewGame?: boolean }} options
 */
function configureUciEngine(engine, options) {
    if (!engine || !engine.stdin || !engine.stdin.writable) return;

    const {
        threads,
        hash,
        multipv = null,
        analyseMode = false,
        stopFirst = false,
        isNewGame = false
    } = options;

    if (stopFirst) engine.stdin.write('stop\n');
    engine.stdin.write('uci\n');
    engine.stdin.write(`setoption name Threads value ${threads}\n`);
    engine.stdin.write(`setoption name Hash value ${hash}\n`);
    if (multipv) engine.stdin.write(`setoption name MultiPV value ${multipv}\n`);
    if (analyseMode) engine.stdin.write('setoption name UCI_AnalyseMode value true\n');
    if (isNewGame) engine.stdin.write('ucinewgame\n');
    engine.stdin.write('isready\n');
}

/**
 * Gracefully ask a Stockfish process to quit, then force-kill it.
 * @param {import('child_process').ChildProcess | null} engine
 */
function killStockfish(engine) {
    if (!engine) return;
    try {
        if (engine.stdin && engine.stdin.writable) {
            engine.stdin.write('quit\n');
        }
        engine.kill('SIGKILL');
    } catch {
        // Process may already be exited.
    }
}

/**
 * Attach a newline-buffered reader to a readable stream.
 * @param {NodeJS.ReadableStream} stream
 * @param {(line: string, rawChunk: string) => void} onLine
 * @param {(rawChunk: string) => void} [onRaw]
 */
function attachLineReader(stream, onLine, onRaw) {
    let buffer = '';
    stream.on('data', (data) => {
        const chunk = data.toString();
        if (onRaw) onRaw(chunk);

        buffer += chunk;
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed) {
                onLine(trimmed, chunk);
            }
        }
    });
}

/**
 * Clean up any orphaned Stockfish processes on startup unless skipped via env var.
 * @param {(msg: string) => void} logFn
 * @param {string} prefix
 */
function cleanupOrphanedStockfish(logFn, prefix) {
    if (process.env.SKIP_STOCKFISH_PKILL === 'true') return;
    try {
        execSync('pkill -9 stockfish || true');
        logFn(`${prefix} Cleaned up orphaned Stockfish processes`);
    } catch (err) {
        logFn(`${prefix} Skipped orphaned Stockfish cleanup: ${err.message}`);
    }
}

module.exports = {
    calculateResourceSplit,
    spawnStockfish,
    configureUciEngine,
    killStockfish,
    attachLineReader,
    cleanupOrphanedStockfish
};
