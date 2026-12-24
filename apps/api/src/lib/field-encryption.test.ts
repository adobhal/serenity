import { describe, expect, it } from 'vitest';
import { decryptSecretAtRest, encryptSecretAtRest } from './field-encryption.js';

describe('field encryption at rest', () => {
  const key = 'test-session-secret-minimum-32-characters';

  it('round-trips webhook signing secrets', () => {
    const plain = 'whsec_live_rotation_candidate_9f3a';
    const enc = encryptSecretAtRest(plain, key);
    expect(enc.startsWith('enc:v1:')).toBe(true);
    expect(decryptSecretAtRest(enc, key)).toBe(plain);
  });

  it('reads legacy plaintext values', () => {
    const legacy = 'legacy-plaintext-webhook-secret';
    expect(decryptSecretAtRest(legacy, key)).toBe(legacy);
  });
});