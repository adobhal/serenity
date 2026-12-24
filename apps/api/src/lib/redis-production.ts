/** Production Redis URL must not be anonymous localhost. */
export function assertProductionRedisUrl(redisUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error('REDIS_URL is not a valid URL.');
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const hasAuth = Boolean(parsed.password || parsed.username);
  const usesTls = parsed.protocol === 'rediss:';

  if (isLocal && !hasAuth && !usesTls) {
    throw new Error(
      'Production REDIS_URL must not point at unauthenticated local Redis. Use TLS (rediss://) and/or credentials.',
    );
  }
}