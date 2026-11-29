import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { TEST_ENV } from './helpers';

describe('OpenAPI document', () => {
  it('is public and documents every route with its contract and permissions', async () => {
    const app = createApp({ db: {} as never });
    const res = await app.request('/api/v1/openapi.json', {}, TEST_ENV);
    expect(res.status).toBe(200);
    const doc = (await res.json()) as any;
    expect(doc.openapi).toBe('3.1.0');
    const sale = doc.paths['/api/v1/sales'].post;
    expect(sale.requestBody.content['application/json'].schema.properties.lines.type).toBe('array');
    expect(sale['x-permissions']).toEqual(['sales.create']);
    expect(sale['x-features']).toEqual(['sales.pos']);
    expect(sale.parameters.some((p: any) => p.$ref === '#/components/parameters/OrganizationId')).toBe(true);
    const list = doc.paths['/api/v1/products'].get;
    expect(list.parameters.map((p: any) => p.name)).toEqual(expect.arrayContaining(['page', 'pageSize', 'search', 'categoryId']));
    expect(doc.paths['/api/v1/finance/purchases/{id}/post'].post.parameters[0]).toMatchObject({ name: 'id', in: 'path' });
    expect(doc.paths['/api/v1/registration'].post.security).toEqual([]);
    // Every business mutation is permission-guarded.
    const unguarded = Object.entries(doc.paths).flatMap(([path, ops]: [string, any]) =>
      Object.entries(ops).filter(([m, op]: [string, any]) => m !== 'get' && op.parameters?.some((p: any) => p.$ref) && !op['x-permissions']).map(([m]) => `${m} ${path}`),
    );
    // Notifications and personal preferences are member-scoped, not permission-scoped.
    expect(unguarded.sort()).toEqual(['post /api/v1/notifications/read-all', 'post /api/v1/notifications/{id}/read']);
    expect(Object.keys(doc.paths).length).toBeGreaterThan(120);

    // Response schemas inferred from the test suite, with exact-decimal money.
    const expense = doc.paths['/api/v1/finance/expenses/{id}'].get.responses['200'].content['application/json'].schema;
    expect(expense.properties.data.properties.expenseNo).toEqual({ type: 'string' });
    expect(expense.properties.data.properties.total).toEqual({ type: 'string', format: 'decimal' });
    const ops = Object.values(doc.paths).flatMap((p: any) => Object.values(p)) as any[];
    const specific = ops.filter((o) => Object.values(o.responses).some((r: any) => Object.values(r.content ?? {}).some((c: any) => c.schema && !c.schema.$ref)));
    expect(specific.length / ops.length).toBeGreaterThan(0.95);
    // Reports also document their CSV/PDF downloads.
    expect(Object.keys(doc.paths['/api/v1/finance/reports/profit-and-loss'].get.responses['200'].content)).toEqual(['application/json', 'text/csv', 'application/pdf']);
  });
});
