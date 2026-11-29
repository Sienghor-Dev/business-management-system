import { describe, expect, it } from 'vitest';
import { ApiError, isDefinitiveRejection } from './api';

// Audit F-09: the POS must not tell a cashier "Sale not completed" when the outcome is unknown.
describe('isDefinitiveRejection', () => {
  it('is true for business, validation and permission refusals (nothing was saved)', () => {
    for (const status of [400, 402, 403, 404, 422]) expect(isDefinitiveRejection(new ApiError(status, 'X', 'x')), String(status)).toBe(true);
  });
  it('is false when the sale may have been saved: network failure, timeout, conflict, rate limit, server error', () => {
    for (const status of [0, 408, 409, 425, 429, 500, 502, 503]) expect(isDefinitiveRejection(new ApiError(status, 'X', 'x')), String(status)).toBe(false);
    expect(isDefinitiveRejection(new TypeError('fetch failed'))).toBe(false);
  });
});
