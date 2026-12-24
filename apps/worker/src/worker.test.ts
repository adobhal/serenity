import { describe, expect, it } from 'vitest';
import { formatNightlyCsvRow } from '@whrep/contracts';
import { dateOnlyToEpochMs } from './jobs/async-export.js';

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

  it('computes business-timezone day boundaries accurately in async exports', () => {
    const startWinter = dateOnlyToEpochMs('2026-12-23', 'America/Los_Angeles', false);
    const endWinter = dateOnlyToEpochMs('2026-12-23', 'America/Los_Angeles', true);
    expect(new Date(startWinter).toISOString()).toBe('2026-12-23T08:00:00.000Z');
    expect(endWinter - startWinter).toBe(24 * 60 * 60 * 1000 - 1);

    const startSummer = dateOnlyToEpochMs('2026-07-15', 'America/Los_Angeles', false);
    expect(new Date(startSummer).toISOString()).toBe('2026-07-15T07:00:00.000Z');
  });
});
