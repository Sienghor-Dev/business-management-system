/**
 * ESC/POS, the command language of thermal receipt printers. Receipts and tickets are sent as pictures (raster
 * images) rather than text: the printers' built-in fonts cannot print Khmer or the riel sign.
 */

/** Dots across the paper at 203 dpi: 58 mm paper prints 384, 80 mm prints 576. */
export const PAPER_DOTS = { 58: 384, 80: 576 } as const;
export type PaperWidth = keyof typeof PAPER_DOTS;

/** A picture as the canvas gives it (RGBA, 4 bytes a pixel). */
export interface Pixels { width: number; height: number; data: Uint8ClampedArray | number[] }

const ESC = 0x1b;
const GS = 0x1d;
/** Reset the printer. */
export const INIT = [ESC, 0x40];
/** Pulse the drawer kick connector (pin 2): 50 ms on, 500 ms off. */
export const DRAWER_PULSE = [ESC, 0x70, 0x00, 0x19, 0xfa];
/** Feed the paper past the cutter and cut it, leaving a hinge. */
export const CUT = [GS, 0x56, 0x42, 0x00];
/** Rows per raster command: some printers refuse very tall images. */
const BAND = 128;

/** Dark enough to print: a pixel darker than mid-grey (transparent counts as paper). */
function dark(d: Pixels['data'], i: number) {
  const a = d[i + 3]! / 255;
  const lum = (0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) * a + 255 * (1 - a);
  return lum < 160;
}

/** `GS v 0` raster commands for a picture: one bit a dot, 8 dots a byte, in bands of rows. */
export function raster(img: Pixels): number[] {
  const bytesPerRow = Math.ceil(img.width / 8);
  const out: number[] = [];
  for (let top = 0; top < img.height; top += BAND) {
    const rows = Math.min(BAND, img.height - top);
    out.push(GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, bytesPerRow >> 8, rows & 0xff, rows >> 8);
    for (let y = top; y < top + rows; y++) {
      for (let bx = 0; bx < bytesPerRow; bx++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = bx * 8 + bit;
          if (x < img.width && dark(img.data, (y * img.width + x) * 4)) byte |= 0x80 >> bit;
        }
        out.push(byte);
      }
    }
  }
  return out;
}

/** A whole print job: reset, the drawer first (it opens while the receipt prints), the picture, then cut. */
export function job(img: Pixels | null, opts: { drawer?: boolean; cut?: boolean } = {}): Uint8Array {
  const bytes = [...INIT];
  if (opts.drawer) bytes.push(...DRAWER_PULSE);
  if (img) bytes.push(...raster(img));
  if (img && opts.cut !== false) bytes.push(...CUT);
  return Uint8Array.from(bytes);
}
