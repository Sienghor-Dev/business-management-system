import { describe, expect, it } from 'vitest';
import { nextRun } from './expense-service';

describe('recurring schedule', () => {
  it('advances by frequency and clamps month ends', () => {
    expect(nextRun('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(nextRun('2028-01-31', 'monthly')).toBe('2028-02-29');
    expect(nextRun('2026-11-15', 'quarterly')).toBe('2027-02-15');
    expect(nextRun('2026-12-31', 'yearly')).toBe('2027-12-31');
    expect(nextRun('2026-12-29', 'weekly')).toBe('2027-01-05');
  });
});
