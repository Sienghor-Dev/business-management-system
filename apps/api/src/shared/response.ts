import type { Context } from 'hono';
import type { PageMeta } from '@bms/contracts';

export const ok = <T>(c: Context, data: T, meta?: Record<string, unknown>) => c.json(meta ? { data, meta } : { data }, 200);
export const created = <T>(c: Context, data: T) => c.json({ data }, 201);
export const paginated = <T>(c: Context, data: T[], meta: PageMeta) => c.json({ data, meta }, 200);

export function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}
export const offsetOf = (page: number, pageSize: number) => (page - 1) * pageSize;

/** Escape LIKE wildcards in user-provided search text. */
export const likePattern = (search: string) => `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
