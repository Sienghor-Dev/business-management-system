/**
 * Weighing scales (Pro): most shop scales send their reading over a serial (or USB-serial) cable as text,
 * for example "ST,GS,+  1.234kg" (stable), "US,GS,+  0.500kg" (still moving) or just "  0.750 kg".
 */
export interface Weight { grams: number; stable: boolean }

const PER_GRAM: Record<string, number> = { kg: 1000, g: 1, lb: 453.59237, oz: 28.349523125 };

/** The weight in one line from a scale; null when the line holds none. Without a unit, kilograms. */
export function parseWeight(line: string): Weight | null {
  const m = /([-+]?\s*\d+(?:[.,]\d+)?)\s*(kg|g|lb|oz)?\b/i.exec(line.replace(/^(ST|US|OL),\s*(GS|NT|TR),?/i, (x) => ' '.repeat(x.length)));
  if (!m) return null;
  const value = Number(m[1]!.replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(value)) return null;
  const unit = (m[2] ?? 'kg').toLowerCase();
  const unstable = /^\s*(US|OL)\b/i.test(line) || /\?/.test(line);
  return { grams: Math.round(value * PER_GRAM[unit]! * 1000) / 1000, stable: !unstable };
}

/** A weight in a product's unit (kg, g, lb or oz), to three decimals; null for other units. */
export function weightIn(unitCode: string | null | undefined, grams: number): string | null {
  const per = PER_GRAM[(unitCode ?? '').toLowerCase()];
  if (!per) return null;
  return (Math.round((grams / per) * 1000) / 1000).toString();
}

/** Products sold by weight: their unit is a weight. */
export const soldByWeight = (unitCode: string | null | undefined) => !!PER_GRAM[(unitCode ?? '').toLowerCase()];
