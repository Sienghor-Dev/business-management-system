import { ref, watch } from 'vue';
import { applyTheme, DEFAULT_THEME, type ThemeConfig } from '@bms/design-tokens';

export type ColorModePref = 'light' | 'dark' | 'system';
const MODE_KEY = 'bms.colorMode';
const media = window.matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

export const colorMode = ref<ColorModePref>((localStorage.getItem(MODE_KEY) as ColorModePref) || 'system');
export const themeConfig = ref<ThemeConfig>(DEFAULT_THEME);

function resolved(): 'light' | 'dark' {
  return colorMode.value === 'system' ? (media.matches ? 'dark' : 'light') : colorMode.value;
}
function apply() {
  applyTheme(themeConfig.value, resolved());
  document.documentElement.style.background = '';
}

/** Where the user last tapped: a light/dark switch spreads out from that point. */
let origin = { x: window.innerWidth - 80, y: 30 };

/**
 * Switch light ↔ dark with a circular reveal (View Transitions API). Falls back to an instant swap
 * where the API is missing, under reduced motion, or when the visible mode doesn't actually change.
 */
function applyWithReveal() {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } };
  if (!doc.startViewTransition || reducedMotion.matches || document.documentElement.dataset.theme === resolved()) return apply();
  const { x, y } = origin;
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  doc
    .startViewTransition(apply)
    .ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', pseudoElement: '::view-transition-new(root)' },
      );
    })
    .catch(() => undefined);
}

/** Centralized theme state: business branding + the user's color mode preference. */
export function initTheme() {
  document.addEventListener('pointerdown', (e) => (origin = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
  watch(themeConfig, apply, { deep: true, immediate: true });
  watch(colorMode, applyWithReveal);
  watch(colorMode, (m) => localStorage.setItem(MODE_KEY, m));
  media.addEventListener('change', () => colorMode.value === 'system' && applyWithReveal());
}
