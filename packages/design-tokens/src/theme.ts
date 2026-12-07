import { accessibleShade, contrastRatio, generatePalette, type Shade } from './color';

export interface ThemeConfig {
  primary: string;
  accent: string;
  neutral: 'slate' | 'zinc' | 'stone' | 'gray';
  radius: 'sharp' | 'default' | 'round';
  density: 'compact' | 'comfortable';
}
export type ColorMode = 'light' | 'dark';

export const DEFAULT_THEME: ThemeConfig = { primary: '#4f46e5', accent: '#0ea5e9', neutral: 'slate', radius: 'default', density: 'comfortable' };

export const NEUTRALS: Record<ThemeConfig['neutral'], Record<Shade, string>> = {
  slate: { 50: '#f8fafc', 100: '#f1f5f9', 200: '#e2e8f0', 300: '#cbd5e1', 400: '#94a3b8', 500: '#64748b', 600: '#475569', 700: '#334155', 800: '#1e293b', 900: '#0f172a', 950: '#020617' },
  zinc: { 50: '#fafafa', 100: '#f4f4f5', 200: '#e4e4e7', 300: '#d4d4d8', 400: '#a1a1aa', 500: '#71717a', 600: '#52525b', 700: '#3f3f46', 800: '#27272a', 900: '#18181b', 950: '#09090b' },
  stone: { 50: '#fafaf9', 100: '#f5f5f4', 200: '#e7e5e4', 300: '#d6d3d1', 400: '#a8a29e', 500: '#78716c', 600: '#57534e', 700: '#44403c', 800: '#292524', 900: '#1c1917', 950: '#0c0a09' },
  gray: { 50: '#f9fafb', 100: '#f3f4f6', 200: '#e5e7eb', 300: '#d1d5db', 400: '#9ca3af', 500: '#6b7280', 600: '#4b5563', 700: '#374151', 800: '#1f2937', 900: '#111827', 950: '#030712' },
};

const RADII = { sharp: [2, 4, 6, 8], default: [6, 8, 12, 16], round: [8, 12, 16, 22] } as const;

/**
 * Compute CSS custom property values for a theme + mode. Interactive colors are
 * chosen to meet WCAG AA (4.5:1) for text, whatever primary the business picks.
 */
export function themeVariables(config: ThemeConfig, mode: ColorMode): Record<string, string> {
  const n = NEUTRALS[config.neutral] ?? NEUTRALS.slate;
  const p = generatePalette(config.primary);
  const a = generatePalette(config.accent);
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(n)) vars[`--neutral-${k}`] = v;
  for (const [k, v] of Object.entries(p)) vars[`--primary-${k}`] = v;
  for (const [k, v] of Object.entries(a)) vars[`--accent-${k}`] = v;

  const light = mode === 'light';
  // Dark mode is built in layers (page → card → raised) from the business's neutral, so every
  // neutral family gets the same depth; borders and hovers sit between them.
  const surface = light ? '#ffffff' : mix(n[900], n[950], 0.2);
  const bg = light ? n[50] : mix(n[950], n[900], 0.22);
  vars['--bg'] = bg;
  vars['--surface'] = surface;
  vars['--surface-raised'] = light ? '#ffffff' : mix(n[900], n[800], 0.5);
  vars['--surface-sunken'] = light ? n[100] : mix(n[950], n[900], 0.55);
  vars['--surface-hover'] = light ? n[100] : mix(n[800], n[900], 0.3);
  vars['--border'] = light ? n[200] : mix(n[800], n[900], 0.2);
  vars['--border-strong'] = light ? n[300] : mix(n[700], n[800], 0.25);
  vars['--text'] = light ? n[900] : n[50];
  vars['--text-muted'] = light ? n[600] : mix(n[300], n[400], 0.55);
  vars['--text-subtle'] = light ? n[500] : mix(n[400], n[500], 0.35);
  vars['--overlay'] = light ? 'rgb(15 23 42 / 0.38)' : 'rgb(0 0 0 / 0.62)';

  // Solid primary (buttons) — needs 4.5:1 with its label. Dark mode starts a step brighter so
  // buttons don't sink into the page.
  const solidOrder: Shade[] = light ? [600, 700, 800, 900] : [500, 600, 700, 800, 900];
  const solid = accessibleShade(p, '#ffffff', 4.5, solidOrder);
  const onPrimary = contrastRatio(p[solid], '#ffffff') >= 4.5 ? '#ffffff' : n[950];
  const solidIdx = solidOrder.indexOf(solid);
  vars['--primary'] = p[solid];
  vars['--primary-hover'] = light ? p[solidOrder[Math.min(solidIdx + 1, solidOrder.length - 1)]!] : p[solidOrder[Math.max(solidIdx - 1, 0)]!];
  vars['--on-primary'] = onPrimary;
  // Primary-colored text/links on surfaces.
  vars['--primary-text'] = light ? p[accessibleShade(p, surface, 4.5, [600, 700, 800, 900])] : p[accessibleShade(p, surface, 4.5, [300, 200, 100, 50])];
  vars['--primary-soft'] = light ? p[50] : mix(p[500], surface, 0.84);
  vars['--primary-soft-border'] = light ? p[200] : mix(p[400], surface, 0.62);
  vars['--accent'] = light ? a[accessibleShade(a, surface, 3, [500, 600, 700])] : a[400];
  vars['--accent-soft'] = light ? a[50] : mix(a[500], surface, 0.84);
  vars['--focus-ring'] = light ? `${p[500]}66` : `${p[400]}80`;

  const status = {
    success: ['#16a34a', '#15803d', '#f0fdf4', '#4ade80'],
    warning: ['#d97706', '#b45309', '#fffbeb', '#fbbf24'],
    danger: ['#dc2626', '#b91c1c', '#fef2f2', '#f87171'],
    info: ['#2563eb', '#1d4ed8', '#eff6ff', '#60a5fa'],
  } as const;
  for (const [name, [base, strong, softLight, textDark]] of Object.entries(status)) {
    vars[`--${name}`] = base;
    vars[`--${name}-strong`] = strong;
    vars[`--${name}-text`] = light ? strong : textDark;
    // Dark: a tint of the status color over the card, so alerts read as colored glass, not mud.
    vars[`--${name}-soft`] = light ? softLight : mix(base, surface, 0.86);
  }

  const [r1, r2, r3, r4] = RADII[config.radius] ?? RADII.default;
  vars['--radius-sm'] = `${r1}px`;
  vars['--radius-md'] = `${r2}px`;
  vars['--radius-lg'] = `${r3}px`;
  vars['--radius-xl'] = `${r4}px`;
  const compact = config.density === 'compact';
  vars['--control-h'] = compact ? '34px' : '40px';
  vars['--control-h-sm'] = compact ? '28px' : '32px';
  vars['--row-h'] = compact ? '40px' : '48px';
  vars['--density-gap'] = compact ? '12px' : '16px';
  // Light: soft, layered shadows. Dark: shadows barely show, so surfaces get a faint top highlight instead.
  vars['--shadow-sm'] = light ? '0 1px 2px rgb(15 23 42 / 0.05), 0 1px 3px rgb(15 23 42 / 0.04)' : '0 1px 2px rgb(0 0 0 / 0.45), inset 0 1px 0 rgb(255 255 255 / 0.035)';
  vars['--shadow-md'] = light ? '0 2px 4px -1px rgb(15 23 42 / 0.05), 0 10px 24px -6px rgb(15 23 42 / 0.1)' : '0 10px 28px -6px rgb(0 0 0 / 0.6), inset 0 1px 0 rgb(255 255 255 / 0.05)';
  vars['--shadow-lg'] = light ? '0 24px 48px -12px rgb(15 23 42 / 0.2), 0 8px 16px -8px rgb(15 23 42 / 0.08)' : '0 28px 56px -12px rgb(0 0 0 / 0.75), inset 0 1px 0 rgb(255 255 255 / 0.06)';
  return vars;
}

function mix(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${pa.map((v, i) => Math.round(v * (1 - t) + pb[i]! * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Apply a theme to the document root. */
export function applyTheme(config: ThemeConfig, mode: ColorMode, root: HTMLElement = document.documentElement): void {
  const vars = themeVariables(config, mode);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  root.dataset.theme = mode;
  root.dataset.density = config.density;
  root.style.colorScheme = mode;
}

/** Warn the admin when a chosen color would be hard to read. */
export function themeWarnings(config: ThemeConfig): string[] {
  const warnings: string[] = [];
  // The palette normalizes lightness; tell the admin when buttons will look darker than the picked color.
  if (contrastRatio(config.primary, '#ffffff') < 3) warnings.push('Your primary color is light, so buttons use a deeper shade of it to keep labels readable.');
  if (contrastRatio(config.primary, '#ffffff') < 1.6 && contrastRatio(config.primary, '#0f172a') < 1.6) warnings.push('This primary color has very low contrast in both themes.');
  return warnings;
}
