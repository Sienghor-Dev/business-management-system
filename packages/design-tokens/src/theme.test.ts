import { describe, expect, it } from 'vitest';
import { contrastRatio, generatePalette, hexToRgb, oklchToHex, rgbToOklch } from './color';
import { DEFAULT_THEME, themeVariables, themeWarnings } from './theme';

describe('color math', () => {
  it('round-trips sRGB through OKLCH', () => {
    for (const hex of ['#4f46e5', '#0ea5e9', '#16a34a', '#facc15', '#111111']) {
      expect(oklchToHex(rgbToOklch(hexToRgb(hex)))).toBe(hex);
    }
  });
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 0);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
  it('generates a monotonic palette', () => {
    const p = generatePalette('#4f46e5');
    expect(contrastRatio(p[50], '#ffffff')).toBeLessThan(contrastRatio(p[500], '#ffffff'));
    expect(contrastRatio(p[500], '#ffffff')).toBeLessThan(contrastRatio(p[900], '#ffffff'));
  });
});

describe('themeVariables', () => {
  it.each(['#4f46e5', '#facc15', '#22d3ee', '#be123c', '#a3e635'])('keeps button labels and links accessible for %s', (primary) => {
    for (const mode of ['light', 'dark'] as const) {
      const v = themeVariables({ ...DEFAULT_THEME, primary }, mode);
      expect(contrastRatio(v['--primary']!, v['--on-primary']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v['--primary-text']!, v['--surface']!)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(v['--text']!, v['--surface']!)).toBeGreaterThanOrEqual(7);
      expect(contrastRatio(v['--text-muted']!, v['--surface']!)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it.each(['slate', 'zinc', 'stone', 'gray'] as const)('keeps secondary text and status colors readable on %s', (neutral) => {
    for (const mode of ['light', 'dark'] as const) {
      const v = themeVariables({ ...DEFAULT_THEME, neutral }, mode);
      expect(contrastRatio(v['--text-subtle']!, v['--surface']!)).toBeGreaterThanOrEqual(4.5);
      for (const s of ['success', 'warning', 'danger', 'info']) expect(contrastRatio(v[`--${s}-text`]!, v[`--${s}-soft`]!)).toBeGreaterThanOrEqual(4.5);
      // Cards stand apart from the page, and hovered rows from cards.
      expect(v['--surface']).not.toBe(v['--bg']);
      expect(v['--surface-hover']).not.toBe(v['--surface']);
    }
  });
  it('warns about light primaries', () => {
    expect(themeWarnings({ ...DEFAULT_THEME, primary: '#fde047' }).length).toBeGreaterThan(0);
    expect(themeWarnings(DEFAULT_THEME)).toEqual([]);
  });
});
