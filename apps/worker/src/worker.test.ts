import { describe, expect, it } from 'vitest';
import { formatNightlyCsvRow } from '@whrep/contracts';

describe('@whrep/worker nightly CSV contract', () => {
  it('formats semicolon-delimited CRLF nightly rows with N/A for empty fields', () => {
    const inboundHeader = formatNightlyCsvRow([
      'Date',
      'Start Time',
      'End Time',
      'Customer',
      'PO #',
      'Carrier',
      'Container Number',
      'Container Size',
      'Load #',
      'Loading',
      'Load Type',
      'Door Number',
      'Notes',
      'Status',
    ]);
    expect(inboundHeader).toContain('"Status"');
    expect(inboundHeader).not.toContain('Pallets');
    expect(inboundHeader.endsWith('\r\n')).toBe(true);

    const row = formatNightlyCsvRow([
      '2026-12-23',
      '09:00',
      '10:00',
      'Acme LLC',
      null,
      'FedEx',
      'CONT-1',
      '40ft',
      '',
      'live_unload',
      'palletized',
      'D4',
      null,
      'Open',
    ]);
    expect(row).toBe(
      '"2026-12-23";"09:00";"10:00";"Acme LLC";"N/A";"FedEx";"CONT-1";"40ft";"N/A";"live_unload";"palletized";"D4";"N/A";"Open"\r\n',
    );
  });
});
