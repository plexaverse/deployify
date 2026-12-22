import { afterEach, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import { decrypt, encrypt, reencrypt } from './crypto';

const KEYS = ['ENCRYPTION_KEY', 'ENCRYPTION_KEY_PREVIOUS', 'JWT_SECRET'];
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
beforeEach(() => { KEYS.forEach((key) => delete process.env[key]); process.env.JWT_SECRET = 'old-session-secret'; });
afterEach(() => { for (const key of KEYS) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; });

describe('changing the encryption key', () => {
    test('a value written before the change stays readable at every step', () => {
        const stored = encrypt('gho_token');

        process.env.ENCRYPTION_KEY = 'new-key'; // 1. a key of its own
        assert.strictEqual(decrypt(stored), 'gho_token');

        process.env.ENCRYPTION_KEY_PREVIOUS = 'old-session-secret'; // 2. then a new session secret
        process.env.JWT_SECRET = 'new-session-secret';
        assert.strictEqual(decrypt(stored), 'gho_token');

        const moved = reencrypt(stored)!; // 3. then write the values again
        delete process.env.ENCRYPTION_KEY_PREVIOUS;
        assert.strictEqual(decrypt(moved), 'gho_token');
        assert.throws(() => decrypt(stored));
    });

    test('new values use the new key only', () => {
        process.env.ENCRYPTION_KEY = 'new-key';
        const stored = encrypt('x');
        delete process.env.JWT_SECRET;
        assert.strictEqual(decrypt(stored), 'x');
        assert.strictEqual(reencrypt(stored), null);
    });

    test('a value no key can read is reported, not replaced', () => {
        const stored = encrypt('x');
        process.env.JWT_SECRET = 'other';
        assert.throws(() => decrypt(stored));
        assert.throws(() => reencrypt(stored));
    });

    test('a changed value is refused', () => {
        const parts = encrypt('hello').split(':');
        parts[3] = (parts[3][0] === '0' ? '1' : '0') + parts[3].slice(1);
        assert.throws(() => decrypt(parts.join(':')));
    });

    test('plain values are left alone', () => {
        for (const plain of ['', 'plain', 'enc:not-ours', 'a:b:c:d']) {
            assert.strictEqual(decrypt(plain), plain);
            assert.strictEqual(reencrypt(plain), null);
        }
    });
});
