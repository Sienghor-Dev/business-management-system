import { z, type ZodType } from 'zod';
import { PERMISSIONS } from '@bms/contracts';
import type { ValidatorMeta } from './validation';
import RESPONSES from './openapi-responses.generated.json';

/** Per-operation response schemas inferred from the API test suite (scripts/build-openapi-responses.ts). */
const OBSERVED = RESPONSES as Record<string, Record<string, Record<string, unknown>>>;

interface RouteEntry {
  method: string;
  path: string;
  handler: { openapi?: ValidatorMeta; permissions?: readonly string[] };
}

/** Endpoints reachable without a business context. */
/** Telegram's webhook is public too: it is checked with the bot's secret header, not a session. */
const PUBLIC = new Set(['/api/v1/health', '/api/v1/registration', '/api/v1/openapi.json', '/api/v1/telegram/webhook/:orgId']);
const NO_TENANT = [/^\/api\/v1\/(me|organizations|platform|auth)(\/|$)/];
const FEATURE_OF = new Map(PERMISSIONS.map((p) => [p.code, p.feature]));

function jsonSchema(schema: ZodType): Record<string, unknown> {
  const { $schema: _s, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  return rest;
}

function tagOf(path: string) {
  const seg = path.replace('/api/v1/', '').split('/').filter((s) => s && !s.startsWith(':'));
  const first = seg[0] === 'finance' || seg[0] === 'reports' || seg[0] === 'stock' || seg[0] === 'payroll' ? `${seg[0]}/${seg[1] ?? ''}` : seg[0];
  return first ?? 'misc';
}

/**
 * Build an OpenAPI 3.1 document from the live route table. Request schemas come
 * from the same Zod contracts that validate requests, so the document cannot
 * drift from the implementation. Response schemas are inferred from real
 * responses recorded while the API test suite runs (format: decimal marks exact
 * money/quantity strings); any operation not yet observed uses the shared envelope.
 */
const FILE_RESPONSES: Record<string, { type: string; description: string }> = {
  'GET /api/v1/attachments/:id/download': { type: '*/*', description: 'The stored file (PDF or image shown inline; others as attachment)' },
  'GET /api/v1/products/export': { type: 'text/csv', description: 'Products as CSV' },
};

function successResponses(method: string, path: string) {
  const key = `${method} ${path}`;
  const observed = OBSERVED[key];
  const pdfOrCsv = /\/(reports|trial-balance|payslips|summary)/.test(path) && method === 'GET';
  const extra = pdfOrCsv ? { 'text/csv': { schema: { type: 'string' } }, 'application/pdf': { schema: { type: 'string', format: 'binary' } } } : {};
  if (FILE_RESPONSES[key]) return { '200': { description: FILE_RESPONSES[key]!.description, content: { [FILE_RESPONSES[key]!.type]: { schema: { type: 'string', format: 'binary' } } } } };
  if (observed && Object.keys(observed).length) {
    return Object.fromEntries(
      Object.entries(observed).map(([status, schema]) => [status, { description: status === '201' ? 'Created' : 'Success', content: { 'application/json': { schema }, ...extra } }]),
    );
  }
  return {
    '200': { description: 'Success', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } }, ...extra } },
    ...(method === 'POST' ? { '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '#/components/schemas/Success' } } } } } : {}),
  };
}

export function generateOpenApi(routes: readonly RouteEntry[]) {
  const ops = new Map<string, { method: string; path: string; validators: ValidatorMeta[]; permissions: string[] }>();
  for (const r of routes) {
    if (r.method === 'ALL' || r.path.includes('*')) continue;
    const key = `${r.method} ${r.path}`;
    const op = ops.get(key) ?? { method: r.method, path: r.path, validators: [], permissions: [] };
    if (r.handler.openapi) op.validators.push(r.handler.openapi);
    if (r.handler.permissions) op.permissions.push(...r.handler.permissions);
    ops.set(key, op);
  }
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of ops.values()) {
    const path = op.path.replace(/:([A-Za-z]+)/g, '{$1}');
    const params: Record<string, unknown>[] = [...op.path.matchAll(/:([A-Za-z]+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    const query = op.validators.find((v) => v.target === 'query');
    if (query) {
      const s = jsonSchema(query.schema) as { properties?: Record<string, unknown>; required?: string[] };
      for (const [name, schema] of Object.entries(s.properties ?? {})) params.push({ name, in: 'query', required: s.required?.includes(name) ?? false, schema });
    }
    const tenant = !PUBLIC.has(op.path) && !NO_TENANT.some((re) => re.test(op.path));
    if (tenant) params.push({ $ref: '#/components/parameters/OrganizationId' });
    const body = op.validators.find((v) => v.target === 'json');
    const features = [...new Set(op.permissions.map((p) => FEATURE_OF.get(p as never)).filter(Boolean))];
    paths[path] ??= {};
    paths[path]![op.method.toLowerCase()] = {
      tags: [tagOf(op.path)],
      operationId: `${op.method.toLowerCase()}_${op.path.replace('/api/v1/', '').replace(/[/:{}-]+/g, '_').replace(/_+$/, '')}`,
      ...(op.permissions.length ? { description: `Requires any of: ${op.permissions.join(', ')}. Feature: ${features.join(', ')}.`, 'x-permissions': op.permissions, 'x-features': features } : {}),
      ...(params.length ? { parameters: params } : {}),
      ...(body ? { requestBody: { required: true, content: { 'application/json': { schema: jsonSchema(body.schema) } } } } : {}),
      ...(PUBLIC.has(op.path) ? { security: [] } : {}),
      responses: {
        ...successResponses(op.method, op.path),
        '4XX': { description: 'Client error (401 unauthenticated, 402 feature locked, 403 forbidden, 404, 409 conflict, 422 validation / business rule, 429 rate limited)', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Business Management System API',
      version: '1.0.0',
      description: 'Multi-tenant REST API. Money and quantities are decimal strings. Business endpoints require the X-Organization-Id header; every endpoint enforces permission and module entitlement on the server.',
    },
    servers: [{ url: '/' }],
    security: [{ session: [] }],
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
    components: {
      securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'better-auth.session_token', description: 'Session cookie issued by POST /api/v1/auth/sign-in/email' } },
      parameters: { OrganizationId: { name: 'X-Organization-Id', in: 'header', required: true, schema: { type: 'string', format: 'uuid' }, description: 'The business to act in; membership is verified on every request.' } },
      schemas: {
        Success: { type: 'object', required: ['data'], properties: { data: {}, meta: { type: 'object', properties: { page: { type: 'integer' }, pageSize: { type: 'integer' }, total: { type: 'integer' }, totalPages: { type: 'integer' } } } } },
        Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } } } } },
      },
    },
  };
}
