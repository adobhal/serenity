import type { AppConfig } from '../config.js';
import { decryptSecretAtRest, encryptSecretAtRest } from './field-encryption.js';

export function webhookEncryptionMaterial(config: AppConfig): string {
  const dedicated = config.WMS_WEBHOOK_ENCRYPTION_KEY?.trim();
  if (dedicated) return dedicated;
  return config.SESSION_SECRET;
}

export function encryptWebhookSecret(plaintext: string, config: AppConfig): string {
  return encryptSecretAtRest(plaintext, webhookEncryptionMaterial(config));
}

export function decryptWebhookSecret(stored: string, config: AppConfig): string {
  const primary = webhookEncryptionMaterial(config);
  if (!stored.startsWith('enc:v1:')) {
    return stored;
  }
  try {
    return decryptSecretAtRest(stored, primary);
  } catch (primaryErr) {
    if (primary !== config.SESSION_SECRET) {
      return decryptSecretAtRest(stored, config.SESSION_SECRET);
    }
    throw primaryErr;
  }
}