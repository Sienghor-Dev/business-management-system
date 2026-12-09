import type { TelegramApi } from '../src/shared/telegram';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '@bms/database/testing';
import { tables } from '@bms/database';
import { createApp } from '../src/app';
import { MemoryStorage } from '../src/shared/storage';
import { MemoryEmailSender } from '../src/shared/email';
import type { Env } from '../src/config/env';

export const TEST_ENV: Env = {
  ENVIRONMENT: 'test',
  APP_URL: 'http://localhost:5173',
  BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-better-auth-0123456789',
};

/** OPENAPI_CAPTURE_DIR: record successful JSON responses to build per-endpoint response schemas (scripts/build-openapi-responses.ts). */
const CAPTURE_DIR = process.env.OPENAPI_CAPTURE_DIR;
function captureResponse(method: string, path: string, status: number, body: string) {
  mkdirSync(CAPTURE_DIR!, { recursive: true });
  appendFileSync(join(CAPTURE_DIR!, `${process.pid}.jsonl`), `${JSON.stringify({ method, path: `/api/v1${path.split('?')[0]}`, status, body: JSON.parse(body) })}\n`);
}

export interface ApiResponse<T = any> {
  status: number;
  body: T;
  headers: Headers;
  /** Raw body (binary downloads such as PDFs). */
  bytes: Uint8Array;
}

/** Cookie-carrying API client bound to a test app. */
export class Client {
  cookies = new Map<string, string>();
  orgId: string | null = null;
  constructor(private readonly app: ReturnType<typeof createApp>) {}

  async request<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ApiResponse<T>> {
    const h: Record<string, string> = { origin: TEST_ENV.APP_URL, ...headers };
    const isForm = body instanceof FormData;
    if (body !== undefined && !isForm) h['content-type'] = 'application/json';
    if (this.cookies.size) h.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (this.orgId && !('x-organization-id' in headers)) h['x-organization-id'] = this.orgId;
    const res = await this.app.request(`/api/v1${path}`, { method, headers: h, body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body) }, TEST_ENV);
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const idx = pair!.indexOf('=');
      const name = pair!.slice(0, idx);
      const value = pair!.slice(idx + 1);
      if (!value || /max-age=0/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    const isJson = res.headers.get('content-type')?.includes('json');
    if (CAPTURE_DIR && isJson && res.status < 300 && text) captureResponse(method, path, res.status, text);
    return { status: res.status, body: text ? (isJson ? JSON.parse(text) : text) : null, headers: res.headers, bytes };
  }
  get<T = any>(path: string, headers?: Record<string, string>) {
    return this.request<T>('GET', path, undefined, headers);
  }
  post<T = any>(path: string, body?: unknown, headers?: Record<string, string>) {
    return this.request<T>('POST', path, body ?? {}, headers);
  }
  patch<T = any>(path: string, body: unknown) {
    return this.request<T>('PATCH', path, body);
  }
  put<T = any>(path: string, body: unknown) {
    return this.request<T>('PUT', path, body);
  }
  delete<T = any>(path: string) {
    return this.request<T>('DELETE', path);
  }
}

export interface TestContext {
  storage: MemoryStorage;
  email: MemoryEmailSender;
  db: TestDatabase['db'];
  app: ReturnType<typeof createApp>;
  close: () => Promise<void>;
  client: () => Client;
  /** Register a user + business and return an authenticated client scoped to it. */
  registerBusiness: (opts?: { name?: string; email?: string; businessName?: string }) => Promise<Client>;
  /** Sign in as an existing user. */
  signIn: (email: string, password: string, orgId?: string) => Promise<Client>;
  makePlatformAdmin: (email: string) => Promise<void>;
}

let counter = 0;
export const PASSWORD = 'correct-horse-battery-staple';

export async function setupTestApp(opts: { telegram?: TelegramApi } = {}): Promise<TestContext> {
  const t = await createTestDatabase();
  const storage = new MemoryStorage();
  const email = new MemoryEmailSender();
  const app = createApp({ db: t.db, storage, email, telegram: opts.telegram });
  const ctx: TestContext = {
    storage,
    email,
    db: t.db,
    app,
    close: t.close,
    client: () => new Client(app),
    async registerBusiness(opts = {}) {
      counter++;
      const c = new Client(app);
      const res = await c.post('/registration', {
        name: opts.name ?? `Owner ${counter}`,
        email: opts.email ?? `owner${counter}-${crypto.randomUUID().slice(0, 6)}@example.com`,
        password: PASSWORD,
        businessName: opts.businessName ?? `Business ${counter}`,
      });
      if (res.status !== 201) throw new Error(`registration failed: ${res.status} ${JSON.stringify(res.body)}`);
      c.orgId = res.body.data.organization.id;
      return c;
    },
    async signIn(email, password, orgId) {
      const c = new Client(app);
      const res = await c.post('/auth/sign-in/email', { email, password });
      if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
      c.orgId = orgId ?? null;
      return c;
    },
    async makePlatformAdmin(email) {
      const [u] = await t.db.select().from(tables.user).where(eq(tables.user.email, email));
      await t.db.insert(tables.platformAdmins).values({ userId: u!.id, role: 'super_admin' });
    },
  };
  return ctx;
}

/** Create a staff user with given role template keys and return a signed-in client (password already changed). */
export async function createStaff(ctx: TestContext, owner: Client, roleKeys: string[], email = `staff-${crypto.randomUUID().slice(0, 8)}@example.com`) {
  const roles = (await owner.get('/roles')).body.data as { id: string; templateKey: string | null }[];
  const roleIds = roleKeys.map((k) => roles.find((r) => r.templateKey === k)!.id);
  const temp = 'temporary-password-123';
  const res = await owner.post('/users', { name: 'Staff Member', email, temporaryPassword: temp, roleIds });
  if (res.status !== 201) throw new Error(`create staff failed: ${res.status} ${JSON.stringify(res.body)}`);
  const staff = await ctx.signIn(email, temp, owner.orgId!);
  const changed = await staff.post('/me/password', { currentPassword: temp, newPassword: PASSWORD });
  if (changed.status !== 200) throw new Error(`password change failed: ${JSON.stringify(changed.body)}`);
  return { client: staff, memberId: res.body.data.id as string, email };
}
