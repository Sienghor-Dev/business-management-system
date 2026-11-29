import { describe, expect, it } from 'vitest';
import { REDACTED, isSensitiveKey, scrubMonitoringEvent, scrubText, scrubUrl, scrubValue } from './monitoring';

describe('monitoring redaction', () => {
  it('treats credentials, PINs and personal financial fields as sensitive', () => {
    for (const k of ['password', 'newPassword', 'currentPassword', 'token', 'access_token', 'Authorization', 'cookie', 'set-cookie', 'better-auth.session_token', 'pin', 'managerPin', 'bankAccountNumber', 'iban', 'salary', 'baseSalary', 'employeeCode', 'employee_id', 'nssfNumber', 'taxId', 'vatNumber', 'amount', 'balanceDue', 'email']) {
      expect(isSensitiveKey(k), k).toBe(true);
    }
    for (const k of ['route', 'method', 'status', 'requestId', 'organizationId', 'environment', 'release']) expect(isSensitiveKey(k), k).toBe(false);
  });

  it('never transmits request bodies, cookies or non-allow-listed headers; redacts query strings and user details', () => {
    const e = scrubMonitoringEvent({
      request: {
        url: 'https://app.example.com/api/v1/auth/reset?token=abc123&page=2',
        query_string: 'token=abc123&page=2',
        headers: { cookie: 'better-auth.session_token=xyz', authorization: 'Bearer abc.def.ghi', 'x-request-id': 'r-1', 'content-type': 'application/json' },
        cookies: { 'better-auth.session_token': 'xyz' },
        data: { email: 'a@b.c', password: 'hunter2', pin: '1234' },
      },
      user: { id: 'u1', email: 'a@b.c', ip_address: '1.2.3.4', username: 'dara' },
    });
    expect(e.request).toEqual({
      url: `https://app.example.com/api/v1/auth/reset?token=${REDACTED}&page=2`,
      query_string: `token=${REDACTED}&page=2`,
      headers: { 'x-request-id': 'r-1', 'content-type': 'application/json' },
      cookies: undefined,
      data: REDACTED,
    });
    expect(e.user).toEqual({ id: 'u1' });
    expect(JSON.stringify(e)).not.toMatch(/hunter2|1234|xyz|abc123|a@b\.c|1\.2\.3\.4/);
  });

  it('deep-scrubs extra data, contexts and breadcrumbs', () => {
    const e = scrubMonitoringEvent({
      extra: { payslip: { netPay: '1500000' }, employees: [{ employeeCode: 'E01', name: 'x' }], route: '/payroll' },
      contexts: { state: { tenant: { taxId: 'K001-1' } } },
      breadcrumbs: [{ category: 'fetch', data: { url: '/api/v1/sales?customerEmail=a@b.c', method: 'POST' } }, { message: 'login password=hunter2' }],
    });
    expect(e.extra).toEqual({ payslip: REDACTED, employees: [{ employeeCode: REDACTED, name: 'x' }], route: '/payroll' });
    expect(e.contexts).toEqual({ state: { tenant: { taxId: REDACTED } } });
    expect(e.breadcrumbs![0]!.data).toEqual({ url: `/api/v1/sales?customerEmail=${REDACTED}`, method: 'POST' });
    expect(e.breadcrumbs![1]!.message).toBe(`login password=${REDACTED}`);
  });

  it('removes credential-looking substrings from exception messages', () => {
    const e = scrubMonitoringEvent({ exception: { values: [{ type: 'Error', value: 'upstream rejected Bearer sk_live_abcdefgh12345 with {"token":"t-1"}' }] } });
    expect(e.exception!.values![0]!.value).toBe(`upstream rejected Bearer ${REDACTED} with {"token":${REDACTED}}`);
    expect(scrubText('jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc')).toBe(`jwt ${REDACTED}`);
  });

  it('leaves harmless values alone and handles odd input', () => {
    expect(scrubUrl('/api/v1/products?page=2&search=tea')).toBe('/api/v1/products?page=2&search=tea');
    expect(scrubValue({ a: [1, 'two', null], b: { c: true } })).toEqual({ a: [1, 'two', null], b: { c: true } });
    expect(scrubValue('Bearer abcdef')).toBe(REDACTED);
  });
});
