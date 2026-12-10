/**
 * EAN-13: the barcode on packaged goods. A shop's own codes start with 200, from the range GS1 keeps for use
 * inside one store (scales print weight and price labels with 21–29, so those are left alone).
 */

/** The check digit for the first 12 digits. */
export function ean13CheckDigit(first12: string): number {
  const sum = [...first12].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

/** A complete EAN-13 (13 digits with a right check digit); a 12-digit UPC-A counts with a leading 0. */
export function asEan13(code: string): string | null {
  const c = /^\d{12}$/.test(code) ? `0${code}` : code;
  if (!/^\d{13}$/.test(c)) return null;
  return ean13CheckDigit(c.slice(0, 12)) === Number(c[12]) ? c : null;
}

/** A new in-store barcode: 200, nine random digits, the check digit. */
export function newStoreBarcode(random: () => number = Math.random): string {
  const body = `200${Array.from({ length: 9 }, () => Math.floor(random() * 10)).join('')}`;
  return body + ean13CheckDigit(body);
}

// Digit patterns, as bar/space widths: L (odd parity), G (even parity), R (right half).
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'];
const G = L.map((p) => [...p].reverse().join(''));
// Which of L/G the six left digits use, by the first digit.
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** Module widths, bar first: start guard, six left digits, centre guard, six right digits, end guard. */
export function ean13Widths(code: string): number[] {
  const c = asEan13(code);
  if (!c) throw new Error(`"${code}" is not an EAN-13`);
  const parity = PARITY[Number(c[0])]!;
  const left = [...c.slice(1, 7)].flatMap((d, i) => [...(parity[i] === 'L' ? L : G)[Number(d)]!].map(Number));
  const right = [...c.slice(7)].flatMap((d) => [...L[Number(d)]!].map(Number));
  // The left half starts with a space after the start guard's last bar, so its first width is a space.
  return [1, 1, 1, ...left, 1, 1, 1, 1, 1, ...right, 1, 1, 1];
}

/**
 * An SVG of the barcode with its digits underneath, the usual way (first digit outside the bars, guard bars
 * longer). Scale it with CSS.
 */
export function ean13Svg(code: string) {
  const c = asEan13(code)!;
  const widths = ean13Widths(c);
  const quiet = 11;
  const bars = 40;
  const guard = 45;
  const textY = 52;
  // Guard bars: the first 3, the middle 5 and the last 3 elements.
  const isGuard = (i: number) => i < 3 || (i >= 27 && i < 32) || i >= widths.length - 3;
  let x = quiet;
  const rects: string[] = [];
  widths.forEach((w, i) => {
    // Elements alternate bar, space from the start guard; the left digits begin with a space.
    if (i % 2 === 0) rects.push(`<rect x="${x}" y="0" width="${w}" height="${isGuard(i) ? guard : bars}"/>`);
    x += w;
  });
  const total = x + 7;
  const text = (s: string, cx: number) => `<text x="${cx}" y="${textY}" text-anchor="middle" font-family="monospace" font-size="9">${s}</text>`;
  const leftStart = quiet + 3;
  const rightStart = quiet + 3 + 42 + 5;
  const digits = [
    `<text x="${quiet - 2}" y="${textY}" text-anchor="end" font-family="monospace" font-size="9">${c[0]}</text>`,
    ...[...c.slice(1, 7)].map((d, i) => text(d, leftStart + i * 7 + 3.5)),
    ...[...c.slice(7)].map((d, i) => text(d, rightStart + i * 7 + 3.5)),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 54" preserveAspectRatio="xMidYMid meet" shape-rendering="crispEdges" role="img" aria-label="Barcode ${c}">${rects.join('')}${digits.join('')}</svg>`;
}
