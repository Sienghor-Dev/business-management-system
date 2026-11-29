import * as fontkit from 'fontkit';
import { PDFDocument, PDFHexString, beginText, endText, popGraphicsState, pushGraphicsState, rgb, setFillingRgbColor, setFontAndSize, setTextMatrix, showText, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import { currencyDecimals, dec, type DecimalInput } from '@bms/shared';
import { NOTO_SANS_KHMER_BOLD, NOTO_SANS_KHMER_REGULAR } from './fonts.generated';

/**
 * Server-generated PDF reports (A4). One font family (Noto Sans Khmer) covers
 * English, Khmer (shaped by fontkit: subscripts, reordering) and the riel sign.
 */
export interface PdfMeta {
  title: string;
  subtitle?: string;
  businessName: string;
  businessLines?: (string | null | undefined)[];
  generatedAt: Date;
  timezone: string;
  landscape?: boolean;
  /** Printed under the footer of every page. */
  disclaimer?: string;
}
export interface PdfColumn { label: string; width: number; align?: 'left' | 'right' }
export type RowStyle = 'normal' | 'section' | 'subtotal' | 'total' | 'muted';
export interface PdfRow { cells: string[]; style?: RowStyle }

const INK = rgb(0.06, 0.09, 0.16);
const MUTED = rgb(0.39, 0.45, 0.55);
const RULE = rgb(0.85, 0.88, 0.92);
const BAND = rgb(0.95, 0.96, 0.98);
const ACCENT = rgb(0.26, 0.22, 0.79);
const M = 40; // page margin (pt)

const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));

interface ShapedFont {
  unitsPerEm: number;
  layout(text: string): { glyphs: { id: number }[]; positions: { xAdvance: number; xOffset: number; yOffset: number }[] };
}
interface Face { pdf: PDFFont; shaper: ShapedFont }
let fonts: { regular: Uint8Array; bold: Uint8Array; regularShaper: ShapedFont; boldShaper: ShapedFont } | null = null;
function loadFonts() {
  if (!fonts) {
    const regular = b64ToBytes(NOTO_SANS_KHMER_REGULAR);
    const bold = b64ToBytes(NOTO_SANS_KHMER_BOLD);
    fonts = { regular, bold, regularShaper: fontkit.create(regular) as ShapedFont, boldShaper: fontkit.create(bold) as ShapedFont };
  }
  return fonts;
}

/**
 * Draw text glyph by glyph at the positions the shaper computed (advances plus
 * mark offsets). pdf-lib's own drawText ignores GPOS offsets, which detaches
 * Khmer subscripts and vowels from their base consonants.
 */
function drawShaped(page: PDFPage, face: Face, text: string, x: number, y: number, size: number, color: RGB) {
  face.pdf.encodeText(text); // registers glyphs for the widths table and the ToUnicode map (copy & paste)
  const run = face.shaper.layout(text);
  const scale = size / face.shaper.unitsPerEm;
  const key = page.node.newFontDictionary(face.pdf.name, face.pdf.ref);
  const ops = [pushGraphicsState(), beginText(), setFillingRgbColor(color.red, color.green, color.blue), setFontAndSize(key, size)];
  let cx = x;
  run.glyphs.forEach((g, i) => {
    const p = run.positions[i]!;
    ops.push(setTextMatrix(1, 0, 0, 1, cx + p.xOffset * scale, y + p.yOffset * scale), showText(PDFHexString.of(g.id.toString(16).padStart(4, '0'))));
    cx += p.xAdvance * scale;
  });
  ops.push(endText(), popGraphicsState());
  page.pushOperators(...ops);
}

function shapedWidth(face: Face, text: string, size: number) {
  const run = face.shaper.layout(text);
  return (run.positions.reduce((s, p) => s + p.xAdvance, 0) * size) / face.shaper.unitsPerEm;
}

/** Format an amount with grouping; negatives in parentheses (accounting style). */
export function fmtAmount(value: DecimalInput | null | undefined, decimals = 2, opts: { parens?: boolean; blankZero?: boolean } = {}): string {
  if (value === null || value === undefined || value === '') return '';
  const v = dec(value);
  if (opts.blankZero && v.eq(0)) return '–';
  const [int, frac] = v.abs().toFixed(decimals).split('.') as [string, string | undefined];
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
  return v.lt(0) ? ((opts.parens ?? true) ? `(${grouped})` : `-${grouped}`) : grouped;
}
export const moneyFormatter = (currency: string) => (v: DecimalInput | null | undefined, o?: { parens?: boolean; blankZero?: boolean }) => fmtAmount(v, currencyDecimals(currency), o);
export const fmtQty = (v: DecimalInput | null | undefined) => (v === null || v === undefined ? '' : dec(v).toFixed(6).replace(/\.?0+$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','));

export class PdfReport {
  private pages: PDFPage[] = [];
  private page!: PDFPage;
  private y = 0;
  private header?: () => void;

  private constructor(
    private readonly doc: PDFDocument,
    private readonly regular: Face,
    private readonly bold: Face,
    private readonly meta: PdfMeta,
  ) {}

  static async create(meta: PdfMeta) {
    const doc = await PDFDocument.create();
    // Upstream fontkit (maintained) shapes Khmer correctly; pdf-lib's subsetter needs the legacy fork, so fonts embed whole (~105 KB each).
    doc.registerFontkit(fontkit as never);
    const f = loadFonts();
    const [regularPdf, boldPdf] = await Promise.all([doc.embedFont(f.regular), doc.embedFont(f.bold)]);
    const regular: Face = { pdf: regularPdf, shaper: f.regularShaper };
    const bold: Face = { pdf: boldPdf, shaper: f.boldShaper };
    doc.setTitle(`${meta.title} — ${meta.businessName}`);
    doc.setProducer('Business Management System');
    doc.setCreationDate(meta.generatedAt);
    const r = new PdfReport(doc, regular, bold, meta);
    r.newPage(true);
    return r;
  }

  private get width() {
    return this.page.getWidth();
  }
  private get contentWidth() {
    return this.width - 2 * M;
  }

  private newPage(first = false) {
    this.page = this.doc.addPage(this.meta.landscape ? [841.89, 595.28] : [595.28, 841.89]);
    this.pages.push(this.page);
    this.y = this.page.getHeight() - M;
    if (first) this.drawTitleBlock();
    else {
      this.text(`${this.meta.businessName} · ${this.meta.title}`, M, this.y, { size: 8, color: MUTED });
      this.y -= 18;
    }
  }

  private drawTitleBlock() {
    const { meta } = this;
    this.text(meta.businessName, M, this.y, { size: 10, bold: true, color: MUTED });
    const lines = (meta.businessLines ?? []).filter(Boolean) as string[];
    // Business details right-aligned on the first page.
    lines.forEach((l, i) => this.text(l, this.width - M - this.measure(l, 8), this.y - i * 11, { size: 8, color: MUTED }));
    this.y -= Math.max(28, lines.length * 11 + 8);
    this.text(meta.title, M, this.y, { size: 18, bold: true });
    this.y -= 24;
    if (meta.subtitle) {
      this.text(meta.subtitle, M, this.y, { size: 10, color: MUTED });
      this.y -= 14;
    }
    this.y -= 4;
    this.page.drawRectangle({ x: M, y: this.y, width: 36, height: 2.5, color: ACCENT });
    this.y -= 18;
  }

  private measure(s: string, size: number, bold = false) {
    return shapedWidth(bold ? this.bold : this.regular, s, size);
  }

  private text(s: string, x: number, y: number, o: { size?: number; bold?: boolean; color?: RGB } = {}) {
    if (!s) return;
    drawShaped(this.page, o.bold ? this.bold : this.regular, s, x, y, o.size ?? 9, o.color ?? INK);
  }

  /** Word-wrap text into lines that fit a width. */
  private wrap(s: string, width: number, size: number, bold: boolean) {
    if (this.measure(s, size, bold) <= width) return [s];
    const words = s.split(/\s+/);
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (this.measure(next, size, bold) <= width || !line) line = next;
      else {
        lines.push(line);
        line = w;
      }
    }
    if (line) lines.push(line);
    // A single unbreakable word that is still too long is truncated.
    return lines.map((l) => {
      if (this.measure(l, size, bold) <= width) return l;
      let t = l;
      while (t.length > 1 && this.measure(`${t}…`, size, bold) > width) t = t.slice(0, -1);
      return `${t}…`;
    });
  }

  private ensure(height: number) {
    if (this.y - height < M + 28) {
      this.newPage();
      this.header?.();
    }
  }

  heading(s: string) {
    this.header = undefined;
    this.ensure(30);
    this.y -= 8;
    this.text(s, M, this.y, { size: 11, bold: true });
    this.y -= 22;
    return this;
  }

  paragraph(s: string, o: { muted?: boolean; size?: number } = {}) {
    const size = o.size ?? 9;
    for (const line of this.wrap(s, this.contentWidth, size, false)) {
      this.ensure(size * 1.6);
      this.text(line, M, this.y, { size, color: o.muted ? MUTED : INK });
      this.y -= size * 1.6;
    }
    this.y -= 4;
    return this;
  }

  /** Label/value pairs (summary block). */
  keyValues(pairs: [string, string, RowStyle?][]) {
    return this.table([{ label: '', width: 3 }, { label: '', width: 1.4, align: 'right' }], pairs.map(([k, v, style]) => ({ cells: [k, v], style: style ?? 'normal' })), { headerless: true });
  }

  table(columns: PdfColumn[], rows: PdfRow[], opts: { headerless?: boolean; emptyText?: string } = {}) {
    const total = columns.reduce((s, c) => s + c.width, 0);
    const widths = columns.map((c) => (c.width / total) * this.contentWidth);
    const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((s, w) => s + w, 0));
    const PAD = 4;
    const drawHeader = () => {
      if (opts.headerless) return;
      this.page.drawRectangle({ x: M, y: this.y - 6, width: this.contentWidth, height: 18, color: BAND });
      columns.forEach((c, i) => {
        const label = c.label.toUpperCase();
        const w = this.measure(label, 7, true);
        this.text(label, c.align === 'right' ? xs[i]! + widths[i]! - PAD - w : xs[i]! + PAD, this.y, { size: 7, bold: true, color: MUTED });
      });
      this.y -= 18;
    };
    this.ensure(40);
    drawHeader();
    this.header = drawHeader;
    if (!rows.length) {
      this.text(opts.emptyText ?? 'No data for this period.', M + PAD, this.y, { color: MUTED });
      this.y -= 16;
    }
    for (const row of rows) {
      const style = row.style ?? 'normal';
      const strong = style === 'section' || style === 'subtotal' || style === 'total';
      const size = style === 'total' ? 9.5 : 8.5;
      const cellLines = row.cells.map((cell, i) => this.wrap(cell ?? '', widths[i]! - 2 * PAD, size, strong));
      const lineCount = Math.max(1, ...cellLines.map((l) => l.length));
      const lh = size * 1.55; // room for Khmer subscripts
      const h = lineCount * lh + 4;
      this.ensure(h + 4);
      if (style === 'total') this.page.drawRectangle({ x: M, y: this.y - h + size, width: this.contentWidth, height: h, color: BAND });
      cellLines.forEach((lines, i) => {
        lines.forEach((line, li) => {
          const w = this.measure(line, size, strong);
          const x = columns[i]!.align === 'right' ? xs[i]! + widths[i]! - PAD - w : xs[i]! + PAD;
          this.text(line, x, this.y - li * lh, { size, bold: strong, color: style === 'muted' ? MUTED : INK });
        });
      });
      const ruleY = this.y - h + size;
      if (style === 'subtotal' || style === 'total') this.page.drawLine({ start: { x: M, y: this.y + size }, end: { x: M + this.contentWidth, y: this.y + size }, thickness: 0.8, color: INK });
      else this.page.drawLine({ start: { x: M, y: ruleY }, end: { x: M + this.contentWidth, y: ruleY }, thickness: 0.4, color: RULE });
      this.y -= h;
    }
    this.y -= 10;
    this.header = undefined;
    return this;
  }

  async bytes(): Promise<Uint8Array> {
    const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: this.meta.timezone }).format(this.meta.generatedAt);
    this.pages.forEach((p, i) => {
      this.page = p;
      const footer = `Generated ${stamp} · Page ${i + 1} of ${this.pages.length}`;
      p.drawLine({ start: { x: M, y: M + 6 }, end: { x: p.getWidth() - M, y: M + 6 }, thickness: 0.4, color: RULE });
      this.text(this.meta.businessName, M, M - 6, { size: 7, color: MUTED });
      this.text(footer, p.getWidth() - M - this.measure(footer, 7), M - 6, { size: 7, color: MUTED });
      if (this.meta.disclaimer) this.text(this.meta.disclaimer, M, M - 16, { size: 6.5, color: MUTED });
    });
    return this.doc.save();
  }
}
