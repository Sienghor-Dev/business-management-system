import { onBeforeUnmount, watch, type Ref } from 'vue';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let locks = 0;
export const isTouch = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

/** Escape-to-close, focus trap, focus restore and body scroll lock for modal surfaces. */
/** Template refs on components (e.g. motion.div) give an instance; focus management needs the element. */
function elementOf(v: unknown): HTMLElement | null {
  if (v instanceof HTMLElement) return v;
  const el = (v as { $el?: unknown } | null)?.$el;
  return el instanceof HTMLElement ? el : null;
}

export function useOverlay(open: Ref<boolean>, panelRef: Ref<unknown>, close: () => void) {
  const panel = { get value() { return elementOf(panelRef.value); } };
  let restore: HTMLElement | null = null;
  const onKey = (e: KeyboardEvent) => {
    if (!open.value) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab' && panel.value) {
      const items = [...panel.value.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  const activate = () => {
    restore = document.activeElement as HTMLElement | null;
    document.addEventListener('keydown', onKey, true);
    if (locks++ === 0) document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => {
      const target = panel.value?.querySelector<HTMLElement>('[autofocus]') ?? panel.value?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.value;
      // On touch screens, focusing a text field opens the keyboard over half the sheet: focus the
      // dialog instead (screen readers still land inside it) and let the user tap the field.
      const typing = !!target && (/^(INPUT|TEXTAREA)$/.test(target.tagName) || !!target.querySelector('input, textarea'));
      if (typing && isTouch()) panel.value?.focus({ preventScroll: true });
      else target?.focus({ preventScroll: true });
    });
  };
  const deactivate = () => {
    document.removeEventListener('keydown', onKey, true);
    if (--locks <= 0) {
      locks = 0;
      document.body.style.overflow = '';
    }
    restore?.focus?.();
  };
  watch(open, (v, old) => (v ? activate() : old && deactivate()), { immediate: true });
  onBeforeUnmount(() => open.value && deactivate());
}

let idSeq = 0;
export const useId = (prefix = 'ui') => `${prefix}-${++idSeq}`;
