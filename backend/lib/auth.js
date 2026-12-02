const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');

/**
 * Hash a username with SHA-256 to match keys stored in users.json.
 * @param {string} username
 * @returns {string}
 */
function hashUsername(username) {
    return crypto.createHash('sha256').update(username).digest('hex');
}

/**
 * Safely parse an HTTP Basic Authorization header.
 * Splits on the first colon so passwords containing ":" are preserved.
 * @param {string | undefined} authHeader
 * @returns {{ username: string, password: string } | null}
 */
function parseBasicAuthHeader(authHeader) {
    if (typeof authHeader !== 'string') return null;
    const match = authHeader.match(/^Basic\s+(.+)$/i);
    if (!match) return null;

    let decoded;
    try {
        decoded = Buffer.from(match[1].trim(), 'base64').toString('utf8');
    } catch {
        return null;
    }

    const sepIndex = decoded.indexOf(':');
    if (sepIndex === -1) return null;

    return {
        username: decoded.slice(0, sepIndex),
        password: decoded.slice(sepIndex + 1)
    };
}

/**
 * Verify username and password asynchronously against the hashed user map.
 * @param {string} username
 * @param {string} password
 * @param {Record<string, string>} users
 * @returns {Promise<boolean>}
 */
async function verifyCredentials(username, password, users) {
    if (!username || typeof password !== 'string' || !users) return false;
    const userHash = hashUsername(username);
    const hashedPassword = users[userHash];
    if (!hashedPassword) return false;
    return bcrypt.compare(password, hashedPassword);
}

/**
 * Create a live-reloading user store backed by users.json.
 * Checks file mtime on access and reloads without restarting the server,
 * keeping the last valid snapshot if the file is temporarily unreadable.
 * @param {string} usersPath
 * @param {(msg: string) => void} [logFn]
 */
function createUserStore(usersPath, logFn = console.log) {
    let cachedUsers = {};
    let lastMtimeMs = -1;

    const loadIfChanged = () => {
        try {
            const stat = fs.statSync(usersPath);
            if (stat.mtimeMs !== lastMtimeMs) {
                const parsed = JSON.parse(fs.readFileSync(usersPath, 'utf8'));
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    const isReload = lastMtimeMs !== -1;
                    cachedUsers = parsed;
                    lastMtimeMs = stat.mtimeMs;
                    if (isReload) {
                        logFn('[Backend] Reloaded users.json without restart');
                    }
                }
            }
        } catch (err) {
            if (lastMtimeMs === -1) {
                throw err;
            }
            logFn(`[Backend] Failed to reload users.json, keeping previous snapshot: ${err.message}`);
        }
        return cachedUsers;
    };

    // Perform initial synchronous load on startup to fail fast if missing/corrupt
    loadIfChanged();

    return {
        getUsers: loadIfChanged
    };
}

module.exports = {
    hashUsername,
    parseBasicAuthHeader,
    verifyCredentials,
    createUserStore
};
