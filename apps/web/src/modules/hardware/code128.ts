/**
 * Code 128 barcodes for labels, drawn in the browser (no font or library). Digits-only text of even length
 * uses code set C (two digits per symbol, shorter); anything else code set B (printable ASCII).
 */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
] as const;
export const CODE128_PATTERNS = PATTERNS;
const START_B = 104;
const START_C = 105;
const STOP = 106;

/** Text a label barcode can hold: printable ASCII, up to 40 characters. */
export const encodable = (text: string) => text.length > 0 && text.length <= 40 && /^[\x20-\x7e]+$/.test(text);

/** The symbol values of a barcode: start, data, check symbol, stop. */
export function code128Symbols(text: string): number[] {
  if (!encodable(text)) throw new Error(`"${text}" cannot be printed as a barcode`);
  const useC = /^\d+$/.test(text) && text.length % 2 === 0 && text.length >= 4;
  const data = useC ? text.match(/\d\d/g)!.map(Number) : [...text].map((ch) => ch.charCodeAt(0) - 32);
  const start = useC ? START_C : START_B;
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), start) % 103;
  return [start, ...data, check, STOP];
}

/** Bar and space widths in modules, bar first, with the quiet zones left out. */
export const code128Widths = (text: string) => code128Symbols(text).flatMap((s) => [...PATTERNS[s]!].map(Number));

/** An SVG of the barcode, `height` modules tall, with 10-module quiet zones (scale it with CSS). */
export function code128Svg(text: string, height = 40) {
  const widths = code128Widths(text);
  const quiet = 10;
  let x = quiet;
  const bars: string[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${w}" height="${height}"/>`);
    x += w;
  });
  const total = x + quiet;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${height}" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Barcode ${text.replace(/[<&"]/g, '')}">${bars.join('')}</svg>`;
}
