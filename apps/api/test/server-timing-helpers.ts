import { expect } from 'vitest';

/** The metric names the API may send, in header order (db-wait only when a query ran). */
export const METRIC_NAMES = ['io', 'session', 'tenant', 'db-wait'];

/**
 * Parse "a;dur=1.5, b;dur=2;desc=\"x\"" into { a: { dur: 1.5 }, b: { dur: 2, desc: 'x' } }.
 * Every entry must be a known metric with a finite, non-negative duration, and appear once.
 */
export function parseServerTiming(value: string | null) {
  expect(value, 'Server-Timing header').toBeTruthy();
  const out: Record<string, { dur: number; desc?: string }> = {};
  for (const entry of value!.split(',').map((s) => s.trim())) {
    const [name, ...params] = entry.split(';');
    expect(METRIC_NAMES, entry).toContain(name);
    expect(out[name!], `${name} appears once`).toBeUndefined();
    const m: { dur: number; desc?: string } = { dur: NaN };
    for (const p of params) {
      const [k, v] = p.split('=');
      if (k === 'dur') m.dur = Number(v);
      if (k === 'desc') m.desc = v!.replace(/^"|"$/g, '');
    }
    expect(Number.isFinite(m.dur), entry).toBe(true);
    expect(m.dur, entry).toBeGreaterThanOrEqual(0);
    out[name!] = m;
  }
  return out;
}
