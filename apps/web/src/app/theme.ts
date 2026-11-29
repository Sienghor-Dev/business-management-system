import { ref, watch } from 'vue';
import { applyTheme, DEFAULT_THEME, type ThemeConfig } from '@bms/design-tokens';

export type ColorModePref = 'light' | 'dark' | 'system';
const MODE_KEY = 'bms.colorMode';
const media = window.matchMedia('(prefers-color-scheme: dark)');

export const colorMode = ref<ColorModePref>((localStorage.getItem(MODE_KEY) as ColorModePref) || 'system');
export const themeConfig = ref<ThemeConfig>(DEFAULT_THEME);

function resolved(): 'light' | 'dark' {
  return colorMode.value === 'system' ? (media.matches ? 'dark' : 'light') : colorMode.value;
}
function apply() {
  applyTheme(themeConfig.value, resolved());
  document.documentElement.style.background = '';
}

/** Centralized theme state: business branding + the user's color mode preference. */
export function initTheme() {
  watch([colorMode, themeConfig], apply, { deep: true, immediate: true });
  watch(colorMode, (m) => localStorage.setItem(MODE_KEY, m));
  media.addEventListener('change', () => colorMode.value === 'system' && apply());
}
