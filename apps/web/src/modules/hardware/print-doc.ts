import type { Pixels } from './escpos';

/**
 * A printout as lines: text, two-column rows ("Croissant ........ 5,000 ៛") and rules. It is drawn on a canvas
 * the width of the paper, so any script the device has a font for prints (Khmer included).
 */
export type Size = 'normal' | 'large' | 'xl';
export type Block =
  | { t: 'text'; text: string; align?: 'left' | 'center' | 'right'; size?: Size; bold?: boolean; invert?: boolean }
  | { t: 'row'; left: string; right: string; size?: Size; bold?: boolean }
  | { t: 'rule' }
  | { t: 'gap'; px?: number };
export type PrintDoc = Block[];

// Latin from the system font (it has a bold); Khmer letters fall through to a Khmer font.
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans Khmer", "Khmer OS System", "Khmer Sangam MN", "Khmer UI", sans-serif';
const SCALE: Record<Size, number> = { normal: 1, large: 1.35, xl: 1.9 };

interface Ctx { measureText(s: string): { width: number }; font: string }

type Seg = { segment: string };
const segmenter = (granularity: 'word' | 'grapheme') =>
  typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new (Intl as unknown as { Segmenter: new (l?: string, o?: object) => { segment(s: string): Iterable<Seg> } }).Segmenter(undefined, { granularity }) : null;
const words = segmenter('word');
const letters = segmenter('grapheme');
/** Words and the spaces between them (Khmer, written without spaces, is split into words by the browser). */
const tokens = (s: string) => (words ? [...words.segment(s)].map((x) => x.segment) : s.split(/(\s+)/));
/** Letters as written: a consonant and its vowel signs stay together. */
const graphemes = (s: string) => (letters ? [...letters.segment(s)].map((x) => x.segment) : [...s]);

/** Split text into lines no wider than `max`: between words, and inside a word only if it is wider than a line. */
export function wrap(ctx: Ctx, text: string, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of tokens(para)) {
      const next = line + word;
      if (ctx.measureText(next).width <= max || !line.trim()) {
        line = next;
      } else {
        out.push(line.trimEnd());
        line = word.trimStart();
      }
      // A single word wider than the line: break it between letters.
      while (ctx.measureText(line).width > max) {
        const g = graphemes(line);
        if (g.length < 2) break;
        let n = g.length - 1;
        while (n > 1 && ctx.measureText(g.slice(0, n).join('')).width > max) n--;
        out.push(g.slice(0, n).join(''));
        line = g.slice(n).join('');
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** Draw the printout `width` dots wide; returns its pixels (white paper, black ink). */
export function render(doc: PrintDoc, width: number): Pixels & { canvas: HTMLCanvasElement } {
  const base = width >= 576 ? 24 : 19;
  const pad = width >= 576 ? 8 : 4;
  const inner = width - pad * 2;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = (size: Size = 'normal', bold = false) => `${bold ? 700 : 500} ${Math.round(base * SCALE[size])}px ${FONT}`;
  const lineH = (size: Size = 'normal') => Math.round(base * SCALE[size] * 1.32);

  // Lay out first (to know the height), then draw.
  type Op = { y: number; draw: (c: CanvasRenderingContext2D) => void };
  const ops: Op[] = [];
  let y = pad;
  for (const b of doc) {
    if (b.t === 'gap') {
      y += b.px ?? Math.round(base * 0.6);
    } else if (b.t === 'rule') {
      const at = y + Math.round(base * 0.5);
      ops.push({ y: at, draw: (c) => { c.setLineDash([6, 4]); c.lineWidth = 2; c.beginPath(); c.moveTo(pad, at); c.lineTo(width - pad, at); c.stroke(); c.setLineDash([]); } });
      y += base;
    } else if (b.t === 'text') {
      ctx.font = font(b.size, b.bold);
      const f = ctx.font;
      const h = lineH(b.size);
      for (const line of wrap(ctx, b.text, inner - (b.invert ? 16 : 0))) {
        const top = y;
        ops.push({
          y: top,
          draw: (c) => {
            c.font = f;
            const w = c.measureText(line).width;
            const x = b.align === 'center' ? (width - w) / 2 : b.align === 'right' ? width - pad - w : pad;
            if (b.invert) {
              c.fillRect(pad, top, inner, h);
              c.fillStyle = '#fff';
              c.fillText(line, b.align ? x : pad + 8, top + h * 0.78);
              c.fillStyle = '#000';
            } else c.fillText(line, x, top + h * 0.78);
          },
        });
        y += h;
      }
    } else {
      ctx.font = font(b.size, b.bold);
      const f = ctx.font;
      const h = lineH(b.size);
      const rw = ctx.measureText(b.right).width;
      const room = inner - rw - base * 0.6;
      // The amount stays on the first line; the name wraps under it (or takes its own lines if there is no room).
      const left = room > inner * 0.35 ? wrap(ctx, b.left, room) : wrap(ctx, b.left, inner);
      const ownLine = room <= inner * 0.35;
      left.forEach((line, i) => {
        const top = y;
        ops.push({ y: top, draw: (c) => { c.font = f; c.fillText(line, pad, top + h * 0.78); if (i === 0 && !ownLine) c.fillText(b.right, width - pad - rw, top + h * 0.78); } });
        y += h;
      });
      if (ownLine) {
        const top = y;
        ops.push({ y: top, draw: (c) => { c.font = f; c.fillText(b.right, width - pad - rw, top + h * 0.78); } });
        y += h;
      }
    }
  }
  const height = Math.ceil(y + pad);
  canvas.width = width;
  canvas.height = height;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  for (const op of ops) op.draw(ctx);
  const img = ctx.getImageData(0, 0, width, height);
  return { width, height, data: img.data, canvas };
}
