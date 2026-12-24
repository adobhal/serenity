import { describe, expect, it } from 'vitest';
import { escapeCsvField, formatCsvRow, formatNightlyCsvRow, neutralizeCsvCell } from './csv.js';

describe('CSV helpers', () => {
  it('neutralizes and escapes fields', () => {
    expect(neutralizeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvField('plain')).toBe('plain');
    expect(escapeCsvField('a"b', { neutralize: false })).toBe('"a""b"');
    expect(escapeCsvField('=cmd', { neutralize: true })).toBe("'=cmd");
  });

  it('formats comma and nightly rows', () => {
    expect(formatCsvRow(['a', 'b'])).toBe('a,b\r\n');
    expect(formatNightlyCsvRow(['x', null])).toBe('"x";"N/A"\r\n');
  });
});