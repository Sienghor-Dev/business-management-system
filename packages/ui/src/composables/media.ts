import { onBeforeUnmount, ref, type Ref } from 'vue';

/** Reactive `matchMedia`. False where there is no window (tests, SSR). */
export function useMediaQuery(query: string): Ref<boolean> {
  const mql = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query) : null;
  const matches = ref(mql?.matches ?? false);
  const onChange = (e: MediaQueryListEvent) => (matches.value = e.matches);
  mql?.addEventListener('change', onChange);
  onBeforeUnmount(() => mql?.removeEventListener('change', onChange));
  return matches;
}

/** Layout breakpoints shared by the shell: phones get a drawer, tablets an icon rail, desktops the full sidebar. */
export const PHONE_QUERY = '(max-width: 720px)';
export const TABLET_QUERY = '(min-width: 721px) and (max-width: 1024px)';
/** Fingers, not a mouse: skip hover effects and don't pop the on-screen keyboard uninvited. */
export const TOUCH_QUERY = '(pointer: coarse)';
