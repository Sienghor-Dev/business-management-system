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
  const surface = light ? '#ffffff' : n[900];
  const bg = light ? n[50] : n[950];
  vars['--bg'] = bg;
  vars['--surface'] = surface;
  vars['--surface-raised'] = light ? '#ffffff' : n[800];
  vars['--surface-sunken'] = light ? n[100] : '#0b1120';
  vars['--surface-hover'] = light ? n[100] : n[800];
  vars['--border'] = light ? n[200] : n[800];
  vars['--border-strong'] = light ? n[300] : n[700];
  vars['--text'] = light ? n[900] : n[50];
  vars['--text-muted'] = light ? n[600] : n[400];
  vars['--text-subtle'] = light ? n[500] : n[500];
  vars['--overlay'] = light ? 'rgb(15 23 42 / 0.38)' : 'rgb(2 6 23 / 0.66)';

  // Solid primary (buttons) — needs 4.5:1 with its label.
  const solidOrder: Shade[] = [600, 700, 800, 900];
  const solid = accessibleShade(p, '#ffffff', 4.5, solidOrder);
  const onPrimary = contrastRatio(p[solid], '#ffffff') >= 4.5 ? '#ffffff' : n[950];
  const solidIdx = solidOrder.indexOf(solid);
  vars['--primary'] = p[solid];
  vars['--primary-hover'] = p[solidOrder[Math.min(solidIdx + 1, solidOrder.length - 1)]!];
  vars['--on-primary'] = onPrimary;
  // Primary-colored text/links on surfaces.
  vars['--primary-text'] = light ? p[accessibleShade(p, surface, 4.5, [600, 700, 800, 900])] : p[accessibleShade(p, surface, 4.5, [300, 200, 100, 50])];
  vars['--primary-soft'] = light ? p[50] : mix(p[900], surface, 0.55);
  vars['--primary-soft-border'] = light ? p[200] : p[800];
  vars['--accent'] = light ? a[accessibleShade(a, surface, 3, [500, 600, 700])] : a[400];
  vars['--accent-soft'] = light ? a[50] : mix(a[900], surface, 0.55);
  vars['--focus-ring'] = light ? `${p[500]}66` : `${p[400]}80`;

  const status = {
    success: ['#16a34a', '#15803d', '#f0fdf4', '#4ade80', '#052e16'],
    warning: ['#d97706', '#b45309', '#fffbeb', '#fbbf24', '#2b1704'],
    danger: ['#dc2626', '#b91c1c', '#fef2f2', '#f87171', '#2d0a0a'],
    info: ['#2563eb', '#1d4ed8', '#eff6ff', '#60a5fa', '#0b1a3a'],
  } as const;
  for (const [name, [base, strong, softLight, textDark, softDark]] of Object.entries(status)) {
    vars[`--${name}`] = base;
    vars[`--${name}-strong`] = strong;
    vars[`--${name}-text`] = light ? strong : textDark;
    vars[`--${name}-soft`] = light ? softLight : softDark;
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
  vars['--shadow-sm'] = light ? '0 1px 2px rgb(15 23 42 / 0.06)' : '0 1px 2px rgb(0 0 0 / 0.4)';
  vars['--shadow-md'] = light ? '0 4px 12px -2px rgb(15 23 42 / 0.08), 0 2px 4px -2px rgb(15 23 42 / 0.05)' : '0 4px 16px -2px rgb(0 0 0 / 0.5)';
  vars['--shadow-lg'] = light ? '0 20px 40px -12px rgb(15 23 42 / 0.18), 0 8px 16px -8px rgb(15 23 42 / 0.08)' : '0 24px 48px -12px rgb(0 0 0 / 0.65)';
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
