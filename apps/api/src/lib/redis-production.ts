/** Production Redis URL must not be anonymous localhost. */
export function assertProductionRedisUrl(redisUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error('REDIS_URL is not a valid URL.');
  }

  const hasAuth = Boolean(parsed.password || parsed.username);
  const usesTls = parsed.protocol === 'rediss:';

  if (!hasAuth && !usesTls) {
    throw new Error(
      'Production REDIS_URL must use TLS (rediss://) and/or authentication credentials.',
    );
  }
}