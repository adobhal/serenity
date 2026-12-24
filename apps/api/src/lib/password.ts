import crypto from 'node:crypto';
import argon2 from 'argon2';

export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export interface PasswordVerifyResult {
  valid: boolean;
  needsRehash: boolean;
}

/**
 * Verifies Argon2id hashes AND legacy Django pbkdf2_sha256$<iterations>$<salt>$<base64hash>.
 * Flags needsRehash=true for legacy Django hashes so first login upgrades seamlessly to Argon2id.
 */
export async function verifyPassword(
  storedHash: string,
  plain: string,
): Promise<PasswordVerifyResult> {
  if (storedHash.startsWith('pbkdf2_sha256$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return { valid: false, needsRehash: false };
    const iterations = Number(parts[1]);
    const salt = parts[2]!;
    const expectedB64 = parts[3]!;
    if (!Number.isInteger(iterations) || iterations <= 0) {
      return { valid: false, needsRehash: false };
    }
    const derived = crypto.pbkdf2Sync(plain, salt, iterations, 32, 'sha256');
    const expectedBuf = Buffer.from(expectedB64, 'base64');
    if (derived.length !== expectedBuf.length) {
      return { valid: false, needsRehash: false };
    }
    const valid = crypto.timingSafeEqual(derived, expectedBuf);
    return { valid, needsRehash: valid };
  }

  try {
    const valid = await argon2.verify(storedHash, plain);
    return { valid, needsRehash: false };
  } catch {
    return { valid: false, needsRehash: false };
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
