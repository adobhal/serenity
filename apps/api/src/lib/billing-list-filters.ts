export type SentToBillQuery = 'true' | 'false' | undefined;

export function parseSentToBillQuery(raw: string | undefined): SentToBillQuery {
  if (raw === 'true' || raw === 'false') return raw;
  return undefined;
}