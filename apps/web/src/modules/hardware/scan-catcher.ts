/**
 * USB and Bluetooth barcode scanners act as a keyboard: they type the code very fast and press Enter. This
 * catches a scan wherever the focus is, so it is not lost when the cursor is not in the search box:
 *
 * - outside text boxes (after tapping a product or a button), the keys go nowhere and the Enter does not
 *   press the focused button;
 * - in a text box (a quantity, a name), the scanned characters are kept out of it, and put back if it turns
 *   out to be someone typing quickly rather than a scan.
 *
 * A scan is at least `minLength` characters, each within `gapMs` of the one before, then Enter. People do not
 * type that fast for long.
 */
export interface ScanCatcherOptions {
  onScan: (code: string) => void;
  /** Off while false (for example while a dialog is open). */
  enabled?: () => boolean;
  /** Elements that handle scans themselves (the till's search box). */
  skip?: (el: Element) => boolean;
  gapMs?: number;
  minLength?: number;
  now?: () => number;
}

type Editable = HTMLInputElement | HTMLTextAreaElement;

const US: Record<string, [string, string]> = {
  Minus: ['-', '_'], Equal: ['=', '+'], BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'], Semicolon: [';', ':'],
  Quote: ["'", '"'], Comma: [',', '<'], Period: ['.', '>'], Slash: ['/', '?'], Backquote: ['`', '~'], Space: [' ', ' '],
  NumpadDecimal: ['.', '.'], NumpadSubtract: ['-', '-'], NumpadAdd: ['+', '+'], NumpadMultiply: ['*', '*'], NumpadDivide: ['/', '/'],
};
const SHIFTED_DIGITS = ')!@#$%^&*(';
/**
 * The character a key is on a US keyboard, which is what scanners send: with the computer's keyboard set to
 * Khmer, a scanned 1 arrives as ១ (and letters as Khmer letters), so the physical key is what counts.
 */
export function usChar(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>): string {
  const c = e.code ?? '';
  let m = /^Digit(\d)$/.exec(c);
  if (m) return e.shiftKey ? SHIFTED_DIGITS[Number(m[1])]! : m[1]!;
  m = /^Numpad(\d)$/.exec(c);
  if (m) return m[1]!;
  m = /^Key([A-Z])$/.exec(c);
  if (m) return e.shiftKey ? m[1]! : m[1]!.toLowerCase();
  const p = US[c];
  if (p) return e.shiftKey ? p[1] : p[0];
  return e.key;
}
const TEXT_TYPES = new Set(['text', 'search', 'tel', 'number', 'email', 'url', 'password', '']);
function editable(el: EventTarget | null): Editable | null {
  if (el instanceof HTMLTextAreaElement && !el.readOnly && !el.disabled) return el;
  if (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type) && !el.readOnly && !el.disabled) return el;
  return null;
}

/** Put text into a box where the cursor is, the way typing would, and tell Vue. */
function insert(el: Editable, text: string) {
  try {
    const at = el.selectionStart ?? el.value.length;
    el.setRangeText(text, at, el.selectionEnd ?? at, 'end');
  } catch {
    // number inputs have no selection
    el.value += text;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function createScanCatcher(target: Window | HTMLElement, o: ScanCatcherOptions) {
  const gap = o.gapMs ?? 35;
  const min = o.minLength ?? 4;
  const now = o.now ?? (() => performance.now());
  let chars: string[] = [];
  let last = -Infinity;
  /** The text box the burst started in, and what it held before. */
  let box: { el: Editable; before: string } | null = null;
  /** Characters kept out of `box` (all but the first) while it might be a scan. */
  let held = '';
  let flushTimer: ReturnType<typeof setTimeout> | undefined;

  const reset = () => {
    chars = [];
    box = null;
    held = '';
    clearTimeout(flushTimer);
  };
  /** Not a scan after all: give the text box what was typed. */
  const flush = () => {
    if (box && held && document.activeElement === box.el) insert(box.el, held);
    reset();
  };

  function onKey(e: KeyboardEvent) {
    if (o.enabled && !o.enabled()) return reset();
    const el = e.target as Element | null;
    if (el && o.skip?.(el)) return reset();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = now();
    const fast = t - last <= gap;
    if (e.key === 'Enter') {
      const scanned = chars.join('');
      const isScan = fast && chars.length >= min;
      if (isScan) {
        e.preventDefault();
        e.stopPropagation();
        if (box && document.activeElement === box.el && box.el.value !== box.before) {
          box.el.value = box.before;
          box.el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        reset();
        last = -Infinity;
        o.onScan(scanned);
        return;
      }
      flush();
      last = -Infinity;
      return;
    }
    if (e.key.length !== 1) {
      // Shift, arrows, Backspace: not part of a code.
      if (e.key !== 'Shift') {
        flush();
        last = -Infinity;
      }
      return;
    }
    const input = editable(el);
    if (!fast) {
      flush();
      chars = [usChar(e)];
      box = input ? { el: input, before: input.value } : null;
    } else {
      chars.push(usChar(e));
      if (box) {
        // Keep the rest of a likely scan out of the box; it goes back in if no Enter follows.
        e.preventDefault();
        held += e.key;
      }
    }
    last = t;
    clearTimeout(flushTimer);
    if (box) flushTimer = setTimeout(flush, gap * 4);
  }

  target.addEventListener('keydown', onKey as EventListener, true);
  return () => {
    clearTimeout(flushTimer);
    target.removeEventListener('keydown', onKey as EventListener, true);
  };
}
