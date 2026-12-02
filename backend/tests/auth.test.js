const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const {
    hashUsername,
    parseBasicAuthHeader,
    verifyCredentials,
    createUserStore
} = require('../lib/auth');

describe('backend/lib/auth', () => {
    it('hashes usernames deterministically with SHA-256', () => {
        const hash1 = hashUsername('alice');
        const hash2 = hashUsername('alice');
        const hash3 = hashUsername('bob');

        assert.equal(hash1.length, 64);
        assert.match(hash1, /^[a-f0-9]{64}$/);
        assert.equal(hash1, hash2);
        assert.notEqual(hash1, hash3);
    });

    it('parses valid Basic auth headers including passwords containing colons', () => {
        const token = Buffer.from('alice:p@ss:word:123', 'utf8').toString('base64');
        const creds = parseBasicAuthHeader(`Basic ${token}`);
        assert.deepEqual(creds, { username: 'alice', password: 'p@ss:word:123' });
    });

    it('returns null for missing or malformed auth headers', () => {
        assert.equal(parseBasicAuthHeader(undefined), null);
        assert.equal(parseBasicAuthHeader('Bearer some-token'), null);
        assert.equal(parseBasicAuthHeader('Basic'), null);
        const noColon = Buffer.from('justusername', 'utf8').toString('base64');
        assert.equal(parseBasicAuthHeader(`Basic ${noColon}`), null);
    });

    it('verifies credentials asynchronously against bcrypt hashes', async () => {
        const userHash = hashUsername('alice');
        const passHash = await bcrypt.hash('secret:pass', 4);
        const users = { [userHash]: passHash };

        assert.equal(await verifyCredentials('alice', 'secret:pass', users), true);
        assert.equal(await verifyCredentials('alice', 'wrong', users), false);
        assert.equal(await verifyCredentials('unknown', 'secret:pass', users), false);
    });

    it('hot-reloads users.json when file mtime changes and keeps last valid snapshot on corruption', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gaffbuster-auth-'));
        const usersFile = path.join(tmpDir, 'users.json');

        try {
            const aliceHash = hashUsername('alice');
            const bobHash = hashUsername('bob');
            const alicePass = await bcrypt.hash('pass1', 4);
            const bobPass = await bcrypt.hash('pass2', 4);

            fs.writeFileSync(usersFile, JSON.stringify({ [aliceHash]: alicePass }), 'utf8');
            const store = createUserStore(usersFile, () => {});

            assert.equal(await verifyCredentials('alice', 'pass1', store.getUsers()), true);
            assert.equal(await verifyCredentials('bob', 'pass2', store.getUsers()), false);

            // Update file with a new user and advance mtime to trigger reload
            fs.writeFileSync(
                usersFile,
                JSON.stringify({ [aliceHash]: alicePass, [bobHash]: bobPass }),
                'utf8'
            );
            const future = new Date(Date.now() + 5000);
            fs.utimesSync(usersFile, future, future);

            assert.equal(await verifyCredentials('bob', 'pass2', store.getUsers()), true);

            // Write corrupted JSON and ensure previous valid map is preserved
            fs.writeFileSync(usersFile, '{broken-json', 'utf8');
            const furtherFuture = new Date(Date.now() + 10000);
            fs.utimesSync(usersFile, furtherFuture, furtherFuture);

            assert.equal(await verifyCredentials('bob', 'pass2', store.getUsers()), true);
        } finally {
            fs.rmSync(tmpDir, { recursive: true, force: true });
        }
    });
});
