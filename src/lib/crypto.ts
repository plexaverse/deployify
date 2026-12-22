import * as crypto from 'crypto';
import { config } from './config';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 16;

if (!config.security.encryptionKey) {
    console.warn('WARNING: ENCRYPTION_KEY or JWT_SECRET not set. Secrets encryption will fail.');
}

/** AES needs exactly 32 bytes. */
function toKey(secret: string): Uint8Array {
    return new Uint8Array(crypto.createHash('sha256').update(secret).digest());
}

/** New values are written with this key. */
function currentKey(): string {
    const key = process.env.ENCRYPTION_KEY || process.env.JWT_SECRET || config.security.encryptionKey;
    if (!key) throw new Error('Encryption failed: ENCRYPTION_KEY not set');
    return key;
}

/**
 * Keys a stored value may have been written with, newest first.
 *
 * JWT_SECRET was the key as long as ENCRYPTION_KEY was not set. To change keys, set the new one
 * and keep the old one in ENCRYPTION_KEY_PREVIOUS until scripts/reencrypt-secrets.ts has run.
 */
function readingKeys(): string[] {
    const keys = [currentKey(), process.env.ENCRYPTION_KEY_PREVIOUS, process.env.JWT_SECRET];
    return [...new Set(keys.filter((key): key is string => !!key))];
}

/**
 * Encrypt a string using AES-256-GCM
 */
export function encrypt(text: string): string {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, toKey(currentKey()), new Uint8Array(iv));

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const tag = cipher.getAuthTag();

    // Format: enc:iv:tag:encrypted
    return `enc:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted}`;
}

function decryptWith(secret: string, [, iv, tag, data]: string[]): string {
    const decipher = crypto.createDecipheriv(ALGORITHM, toKey(secret), new Uint8Array(Buffer.from(iv, 'hex')), { authTagLength: 16 });
    decipher.setAuthTag(new Uint8Array(Buffer.from(tag, 'hex')));

    let decrypted = decipher.update(data, 'hex', 'utf8');
    decrypted += decipher.final('utf8'); // throws when the key is not the one it was written with
    return decrypted;
}

/** The parts of an encrypted value, or null for a plain one. */
function parse(text: string): string[] | null {
    const parts = text.split(':');
    return text.startsWith('enc:') && parts.length === 4 ? parts : null;
}

/**
 * Decrypt a string using AES-256-GCM
 */
export function decrypt(text: string): string {
    const parts = parse(text);
    if (!parts) return text;

    let failure: unknown;
    for (const key of readingKeys()) {
        try {
            return decryptWith(key, parts);
        } catch (error) {
            failure ??= error;
        }
    }
    throw failure;
}

/**
 * The value written again with the current key, or null when that is not needed. Throws when no
 * key can read it, so a value is never replaced by something unreadable.
 */
export function reencrypt(text: string): string | null {
    const parts = parse(text);
    if (!parts) return null;
    try {
        decryptWith(currentKey(), parts);
        return null;
    } catch {
        return encrypt(decrypt(text));
    }
}
