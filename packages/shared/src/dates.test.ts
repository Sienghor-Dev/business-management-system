import { describe, expect, it } from 'vitest';
import { businessDateRange, monthRange, startOfBusinessDay, toBusinessDate } from './dates';

describe('dates', () => {
  it('converts UTC instants to Phnom Penh business dates (UTC+7)', () => {
    expect(toBusinessDate(new Date('2026-01-01T16:59:59Z'))).toBe('2026-01-01');
    expect(toBusinessDate(new Date('2026-01-01T17:00:00Z'))).toBe('2026-01-02');
  });
  it('computes start of business day in UTC', () => {
    expect(startOfBusinessDay('2026-03-10').toISOString()).toBe('2026-03-09T17:00:00.000Z');
  });
  it('builds half-open ranges', () => {
    const r = businessDateRange('2026-03-01', '2026-03-31');
    expect(r.start.toISOString()).toBe('2026-02-28T17:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-03-31T17:00:00.000Z');
  });
  it('handles month ranges incl. leap years', () => {
    expect(monthRange(2028, 2)).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
