const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');

const { hashUsername } = require('./lib/auth');
const { atomicWriteJson } = require('./lib/storage');

const usersPath = path.join(__dirname, 'users.json');

if (!fs.existsSync(usersPath)) {
    console.log('Error: users.json not found in backend directory.');
    process.exit(1);
}

const users = JSON.parse(fs.readFileSync(usersPath, 'utf8'));
const saltRounds = 10;

async function hashAll() {
    const newUsers = {};
    let count = 0;

    for (const [key, value] of Object.entries(users)) {
        // Assume already processed when key is a 64-char SHA-256 hex string and value is a bcrypt hash
        const isKeyHashed = /^[a-f0-9]{64}$/.test(key);
        const isValueHashed = value.startsWith('$2b$') || value.startsWith('$2a$');

        if (isKeyHashed && isValueHashed) {
            console.log(`Entry with hash starting "${key.substring(0, 8)}..." is already secured. Skipping.`);
            newUsers[key] = value;
            continue;
        }

        console.log(`Securing credentials for user: ${key}...`);
        const userHash = hashUsername(key);
        const passHash = await bcrypt.hash(value, saltRounds);
        newUsers[userHash] = passHash;
        count++;
    }

    atomicWriteJson(usersPath, newUsers);
    console.log(`\nSuccess! ${count} new user(s) secured in users.json.`);
    console.log('Usernames are now SHA-256 hashes and passwords are bcrypt hashes.');
    console.log('Changes are automatically reloaded by the backend without restarting.');
}

hashAll().catch((err) => {
    console.error('Error during hashing:', err);
    process.exit(1);
});
