import { Errors } from './errors.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(?::\d{2})?$/;

export function parsePositiveIntId(raw: unknown, label = 'ID'): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const n = Number(raw.trim());
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  throw Errors.badRequest(`Invalid ${label}: must be a positive integer.`);
}

export function parseOptionalPositiveIntQuery(raw: string | undefined, label: string): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  return parsePositiveIntId(raw, label);
}

export function parseOptionalDateQuery(raw: string | undefined, label: string): string | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  if (!DATE_RE.test(trimmed)) {
    throw Errors.badRequest(`Invalid ${label}: must be YYYY-MM-DD.`);
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m! - 1 || dt.getUTCDate() !== d) {
    throw Errors.badRequest(`Invalid ${label}: calendar date does not exist.`);
  }
  return trimmed;
}

export function parseOptionalTimeQuery(raw: string | undefined, label: string): string | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const trimmed = raw.trim();
  if (!TIME_RE.test(trimmed)) {
    throw Errors.badRequest(`Invalid ${label}: must be HH:MM or HH:MM:SS.`);
  }
  const [hh, mm, ss = '00'] = trimmed.split(':');
  if (Number(hh) > 23 || Number(mm) > 59 || Number(ss) > 59) {
    throw Errors.badRequest(`Invalid ${label}: out of 24-hour range.`);
  }
  return trimmed.slice(0, 5);
}

export function parseRequiredDateQuery(raw: string | undefined, label: string): string {
  const parsed = parseOptionalDateQuery(raw, label);
  if (!parsed) throw Errors.badRequest(`${label} is required (YYYY-MM-DD).`);
  return parsed;
}

export function parseRequiredTimeQuery(raw: string | undefined, label: string): string {
  const parsed = parseOptionalTimeQuery(raw, label);
  if (!parsed) throw Errors.badRequest(`${label} is required (HH:MM).`);
  return parsed;
}
