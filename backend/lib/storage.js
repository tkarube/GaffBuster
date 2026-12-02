const fs = require('fs');
const path = require('path');
const { Chess } = require('chess.js');

const GAME_ID_PATTERN = /^[a-z0-9-]+$/i;

/**
 * Validate a gameId against path traversal and unexpected characters.
 * @param {unknown} gameId
 * @returns {boolean}
 */
function isValidGameId(gameId) {
    return typeof gameId === 'string' && GAME_ID_PATTERN.test(gameId);
}

/**
 * Ensure a directory exists, creating parent directories as needed.
 * @param {string} dirPath
 */
function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
}

/**
 * Safely read and parse a JSON file, returning fallback on missing/corrupt file.
 * @template T
 * @param {string} filePath
 * @param {T} fallback
 * @returns {T}
 */
function readJsonSafe(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

/**
 * Atomically write JSON to disk by writing to a temp file and renaming.
 * Prevents truncated/corrupt JSON files on abrupt process termination.
 * Falls back to in-place write when the parent directory is read-only or
 * the target is a single-file bind mount (e.g. Docker volumes).
 * @param {string} filePath
 * @param {unknown} data
 */
function atomicWriteJson(filePath, data) {
    const dir = path.dirname(filePath);
    ensureDir(dir);
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

    try {
        fs.writeFileSync(tmpPath, serialized, 'utf8');
        fs.renameSync(tmpPath, filePath);
    } catch (err) {
        try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
            // Ignore temp file cleanup errors
        }

        if (err && ['EACCES', 'EPERM', 'EBUSY', 'EXDEV', 'EROFS'].includes(err.code)) {
            fs.writeFileSync(filePath, serialized, 'utf8');
            return;
        }
        throw err;
    }
}

/**
 * Load all valid PGN files from a directory, skipping corrupted files individually.
 * @param {string} pgnsDir
 * @param {(file: string, err: Error) => void} [onError]
 */
function loadLocalGames(pgnsDir, onError) {
    if (!fs.existsSync(pgnsDir)) return [];

    const files = fs.readdirSync(pgnsDir).filter((f) => f.endsWith('.pgn'));
    const games = [];

    for (const file of files) {
        try {
            const content = fs.readFileSync(path.join(pgnsDir, file), 'utf8');
            const chess = new Chess();
            chess.loadPgn(content);
            const headers = chess.header();
            games.push({
                id: file.replace(/\.pgn$/, ''),
                white: headers.White || 'Unknown',
                black: headers.Black || 'Unknown',
                result: headers.Result || '*',
                date: headers.Date || '',
                time: headers.StartTime || headers.UTCTime || '',
                pgn: content
            });
        } catch (err) {
            if (onError) onError(file, err);
        }
    }

    return games.reverse();
}

module.exports = {
    isValidGameId,
    ensureDir,
    readJsonSafe,
    atomicWriteJson,
    loadLocalGames
};
