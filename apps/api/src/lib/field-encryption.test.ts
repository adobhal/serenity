import { describe, expect, it } from 'vitest';
import { decryptSecretAtRest, encryptSecretAtRest } from './field-encryption.js';
import { decryptWebhookSecret, encryptWebhookSecret } from './webhook-encryption.js';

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

  it('falls back to SESSION_SECRET when decrypting a pre-rotation webhook secret', () => {
    const legacySessionSecret = 'old-session-secret-minimum-32-chars';
    const newWebhookKey = 'new-dedicated-webhook-key-32-chars';
    const plain = 'whsec_rotated_secret_value_1234';
    const encWithOldKey = encryptSecretAtRest(plain, legacySessionSecret);
    const encWithNewKey = encryptWebhookSecret(plain, {
      SESSION_SECRET: legacySessionSecret,
      WMS_WEBHOOK_ENCRYPTION_KEY: newWebhookKey,
    });

    expect(
      decryptWebhookSecret(encWithOldKey, {
        SESSION_SECRET: legacySessionSecret,
        WMS_WEBHOOK_ENCRYPTION_KEY: newWebhookKey,
      }),
    ).toBe(plain);
    expect(
      decryptWebhookSecret(encWithNewKey, {
        SESSION_SECRET: legacySessionSecret,
        WMS_WEBHOOK_ENCRYPTION_KEY: newWebhookKey,
      }),
    ).toBe(plain);
  });
});