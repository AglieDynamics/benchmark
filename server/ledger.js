/**
 * Trust ledger crypto — identity blobs are AES-256-GCM encrypted at field
 * level before they touch the database (BUSINESS_RULES §8). The benchmark
 * store itself only ever holds pseudonymised records.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

let KEY = null;
export function setLedgerKey(secret) {
  KEY = createHash('sha256').update(String(secret)).digest();
}

export function encryptPii(obj) {
  if (!obj || !Object.values(obj).some(v => v)) return null;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', KEY, iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);      // iv(12) | tag(16) | ciphertext
}

export function decryptPii(buf) {
  if (!buf) return null;
  const b = Buffer.from(buf);
  const d = createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
