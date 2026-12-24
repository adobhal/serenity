import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';
const IV_LEN = 12;
const TAG_LEN = 16;

function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`whrep:field-enc:${secret}`, 'utf8').digest();
}

/**
 * Encrypts integration secrets at rest (e.g. WMS webhook signing keys).
 * Legacy plaintext values (no prefix) remain readable via decryptSecretAtRest.
 */
export function encryptSecretAtRest(plaintext: string, encryptionSecret: string): string {
  const key = deriveKey(encryptionSecret);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ciphertext]).toString('base64url');
}

export function decryptSecretAtRest(stored: string, encryptionSecret: string): string {
  if (!stored.startsWith(PREFIX)) {
    return stored;
  }
  const key = deriveKey(encryptionSecret);
  const buf = Buffer.from(stored.slice(PREFIX.length), 'base64url');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const ciphertext = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}