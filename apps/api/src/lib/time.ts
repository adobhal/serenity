import { DEFAULT_BUSINESS_TIMEZONE } from '@whrep/contracts';

/**
 * Returns YYYY-MM-DD for "today" in the given IANA timezone (default America/Los_Angeles).
 */
export function getTodayDateString(timeZone = DEFAULT_BUSINESS_TIMEZONE, now = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now);
}

export function getCurrentMonthRange(
  timeZone = DEFAULT_BUSINESS_TIMEZONE,
  now = new Date(),
): { from: string; to: string } {
  const today = getTodayDateString(timeZone, now);
  const [y, m] = today.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  return {
    from: `${y}-${String(m).padStart(2, '0')}-01`,
    to: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

/**
 * Converts a YYYY-MM-DD date in an IANA business timezone to UTC epoch milliseconds
 * (start of day 00:00:00.000 or end of day 23:59:59.999).
 */
export function dateOnlyToEpochMs(
  dateStr: string,
  timeZone = DEFAULT_BUSINESS_TIMEZONE,
  endOfDay = false,
): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const probeUtc = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(probeUtc);
  const offsetPart = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT-8';
  const match = offsetPart.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  let offsetMinutes = -480;
  if (match) {
    const sign = match[1] === '+' ? 1 : -1;
    const hours = Number(match[2] ?? 0);
    const mins = Number(match[3] ?? 0);
    offsetMinutes = sign * (hours * 60 + mins);
  }
  const baseMs = Date.UTC(
    y!,
    m! - 1,
    d!,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0,
  );
  return baseMs - offsetMinutes * 60 * 1000;
}
