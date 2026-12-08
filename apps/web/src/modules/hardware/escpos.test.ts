import { describe, expect, it } from 'vitest';
import { CUT, DRAWER_PULSE, INIT, job, raster } from './escpos';
import { wrap } from './print-doc';
import { ticketDoc } from './documents';
import type { KitchenTicket } from '@/app/types';

/** A picture from rows of '#' (ink) and '.' (paper). */
function pic(rows: string[]) {
  const width = rows[0]!.length;
  const data: number[] = [];
  for (const r of rows) for (const ch of r) data.push(...(ch === '#' ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  return { width, height: rows.length, data };
}

describe('ESC/POS', () => {
  it('packs eight dots a byte, left dot in the high bit, rows padded to whole bytes', () => {
    const bytes = raster(pic(['#.........', '.#......##']));
    // GS v 0, normal size, 2 bytes a row, 2 rows.
    expect(bytes.slice(0, 8)).toEqual([0x1d, 0x76, 0x30, 0x00, 2, 0, 2, 0]);
    expect(bytes.slice(8)).toEqual([0b10000000, 0b00000000, 0b01000000, 0b11000000]);
  });

  it('treats transparent pixels as paper and splits tall pictures into bands', () => {
    expect(raster({ width: 8, height: 1, data: [0, 0, 0, 0, ...Array(28).fill(255)] }).slice(8)).toEqual([0]);
    const tall = raster(pic(Array.from({ length: 300 }, () => '#'.repeat(8))));
    const headers = tall.reduce((n, _, i) => n + (tall[i] === 0x1d && tall[i + 1] === 0x76 && tall[i + 2] === 0x30 ? 1 : 0), 0);
    expect(headers).toBe(3);
    expect(tall.length).toBe(3 * 8 + 300);
  });

  it('a job resets the printer, opens the drawer first, then prints and cuts', () => {
    const img = pic(['########']);
    expect([...job(img, { drawer: true })]).toEqual([...INIT, ...DRAWER_PULSE, ...raster(img), ...CUT]);
    // The drawer alone: no paper used.
    expect([...job(null, { drawer: true })]).toEqual([...INIT, ...DRAWER_PULSE]);
  });
});

describe('layout', () => {
  // 10 dots a character.
  const ctx = { font: '', measureText: (s: string) => ({ width: s.length * 10 }) };
  it('wraps on spaces and breaks words longer than the line', () => {
    expect(wrap(ctx, 'Iced latte with oat milk', 120)).toEqual(['Iced latte', 'with oat', 'milk']);
    // Khmer has no spaces: it breaks between letters (a consonant keeps its vowel sign), and nothing is lost.
    const km = wrap(ctx, 'សូមអរគុណច្រើន', 50);
    expect(km.join('')).toBe('សូមអរគុណច្រើន');
    expect(km.length).toBeGreaterThan(1);
    expect(km.some((l) => /^[\u17b6-\u17d3]/.test(l))).toBe(false);
    expect(wrap(ctx, 'One\nTwo', 200)).toEqual(['One', 'Two']);
  });
});

describe('kitchen ticket', () => {
  const t: KitchenTicket = {
    id: 't1', locationId: 'l', stationId: 's', stationName: 'Bar', openOrderId: 'o', saleId: null, label: 'Table 5', kind: 'order', status: 'pending', printedAt: null,
    createdAt: '2026-12-08T03:05:00Z', items: [{ key: 'k', productId: 'p', name: 'Iced latte', options: ['Large', 'Oat milk'], note: 'less ice', quantity: '2.000000' }],
  };
  const text = (d: ReturnType<typeof ticketDoc>) => d.flatMap((b) => (b.t === 'text' ? [b.text] : b.t === 'row' ? [`${b.left} | ${b.right}`] : []));
  it('names the table, station and time, then each item with its options and note', () => {
    expect(text(ticketDoc(t, 'Asia/Phnom_Penh'))).toEqual(['Table 5', 'Bar | 10:05', '2 × Iced latte', '   Large, Oat milk', '   “less ice”']);
  });
  it('says so on a void ticket and on a ticket printed again', () => {
    const d = ticketDoc({ ...t, kind: 'void' }, 'Asia/Phnom_Penh', true);
    expect(d[0]).toMatchObject({ t: 'text', text: 'VOID: DO NOT MAKE', invert: true });
    expect(text(d)).toContain('Bar | 10:05 · again');
  });
});
