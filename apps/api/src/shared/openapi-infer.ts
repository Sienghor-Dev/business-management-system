/**
 * Infer JSON Schemas from observed API responses (the integration test suite
 * exercises nearly every endpoint against a real database). Only schemas are
 * kept — never the sample data.
 */
export type Schema = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const DECIMAL = /^-?\d+\.\d+$/;

export function inferSchema(value: unknown, depth = 0): Schema {
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    const items = value.slice(0, 50).map((v) => inferSchema(v, depth + 1));
    return { type: 'array', items: items.length ? items.reduce(mergeSchemas) : {} };
  }
  switch (typeof value) {
    case 'boolean':
      return { type: 'boolean' };
    case 'number':
      return { type: Number.isInteger(value) ? 'integer' : 'number' };
    case 'string':
      if (UUID.test(value)) return { type: 'string', format: 'uuid' };
      if (DATE.test(value)) return { type: 'string', format: 'date' };
      if (DATETIME.test(value)) return { type: 'string', format: 'date-time' };
      // Money, quantities and rates travel as exact decimal strings.
      if (DECIMAL.test(value)) return { type: 'string', format: 'decimal' };
      return { type: 'string' };
    case 'object': {
      if (depth > 8) return { type: 'object' };
      const entries = Object.entries(value as Record<string, unknown>);
      return { type: 'object', properties: Object.fromEntries(entries.map(([k, v]) => [k, inferSchema(v, depth + 1)])), required: entries.map(([k]) => k).sort() };
    }
    default:
      return {};
  }
}

const isEmpty = (s: Schema) => Object.keys(s).length === 0;
const variants = (s: Schema): Schema[] => (Array.isArray(s.anyOf) ? (s.anyOf as Schema[]) : [s]);

/** Combine two observations of the same field. */
export function mergeSchemas(a: Schema, b: Schema): Schema {
  if (isEmpty(a)) return b;
  if (isEmpty(b)) return a;
  if (a.anyOf || b.anyOf) return mergeVariants([...variants(a), ...variants(b)]);
  if (a.type !== b.type) {
    if ((a.type === 'integer' && b.type === 'number') || (a.type === 'number' && b.type === 'integer')) return { type: 'number' };
    return mergeVariants([a, b]);
  }
  if (a.type === 'object') {
    const pa = (a.properties ?? {}) as Record<string, Schema>;
    const pb = (b.properties ?? {}) as Record<string, Schema>;
    const keys = [...new Set([...Object.keys(pa), ...Object.keys(pb)])].sort();
    const properties = Object.fromEntries(keys.map((k) => [k, pa[k] && pb[k] ? mergeSchemas(pa[k], pb[k]) : (pa[k] ?? pb[k])!]));
    const ra = new Set((a.required as string[] | undefined) ?? []);
    const required = ((b.required as string[] | undefined) ?? []).filter((k) => ra.has(k));
    return { type: 'object', properties, ...(required.length ? { required } : {}) };
  }
  if (a.type === 'array') return { type: 'array', items: mergeSchemas((a.items ?? {}) as Schema, (b.items ?? {}) as Schema) };
  if (a.type === 'string' && a.format !== b.format) return { type: 'string' };
  return a;
}

function mergeVariants(list: Schema[]): Schema {
  const out: Schema[] = [];
  for (const v of list) {
    const i = out.findIndex((o) => o.type === v.type);
    if (i >= 0) out[i] = mergeSchemas(out[i]!, v);
    else out.push(v);
  }
  return out.length === 1 ? out[0]! : { anyOf: out };
}
