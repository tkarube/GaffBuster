const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { calculateResourceSplit } = require('../lib/stockfish-process');
const { DEFAULT_POLL_INTERVAL_MS, getPollIntervalMs } = require('../analysis-bot');

describe('backend/lib/stockfish-process & analysis-bot config', () => {
    it('splits threads and hash 50/50 with safe minimums', () => {
        assert.deepEqual(calculateResourceSplit({ threads: 8, hash: 8192 }), {
            totalThreads: 8,
            totalHash: 8192,
            mainThreads: 4,
            scanThreads: 4,
            mainHash: 4096,
            scanHash: 4096
        });

        const minimal = calculateResourceSplit({ threads: 1, hash: 64 });
        assert.equal(minimal.mainThreads, 1);
        assert.equal(minimal.scanThreads, 1);
        assert.equal(minimal.mainHash, 32);
        assert.equal(minimal.scanHash, 32);
    });

    it('resolves bot poll interval from analysisIntervalHours with 10-minute fallback', () => {
        assert.equal(getPollIntervalMs({ analysisIntervalHours: 1 }), 3600000);
        assert.equal(getPollIntervalMs({ analysisIntervalHours: 0.5 }), 1800000);
        assert.equal(getPollIntervalMs({}), DEFAULT_POLL_INTERVAL_MS);
        assert.equal(getPollIntervalMs({ analysisIntervalHours: 0 }), DEFAULT_POLL_INTERVAL_MS);
        assert.equal(getPollIntervalMs({ analysisIntervalHours: -2 }), DEFAULT_POLL_INTERVAL_MS);
        assert.equal(getPollIntervalMs(null), DEFAULT_POLL_INTERVAL_MS);
    });
});
