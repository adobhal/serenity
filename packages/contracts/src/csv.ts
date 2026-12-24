/**
 * Neutralizes spreadsheet formulas (CWE-1236) on interactive CSV downloads.
 */
export function neutralizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.length === 0) return '';
  const trimmedStart = str.replace(/^\s+/, '');
  const dangerous = /^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(trimmedStart);
  return dangerous ? `'${str}` : str;
}

export function escapeCsvField(value: unknown, options?: { neutralize?: boolean }): string {
  const raw = options?.neutralize ? neutralizeCsvCell(value) : value == null ? '' : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function formatCsvRow(
  values: readonly unknown[],
  options?: { neutralize?: boolean },
): string {
  return values.map((v) => escapeCsvField(v, options)).join(',') + '\r\n';
}

/**
 * Nightly Dropbox CSV format (Section 7.12):
 * semicolon-separated, double-quoted fields, CRLF endings, "N/A" for empty optional values.
 */
export function formatNightlyCsvRow(values: readonly unknown[]): string {
  return (
    values
      .map((v) => {
        const str =
          v === null || v === undefined || String(v).trim() === '' ? 'N/A' : neutralizeCsvCell(v);
        return `"${str.replace(/"/g, '""')}"`;
      })
      .join(';') + '\r\n'
  );
}
