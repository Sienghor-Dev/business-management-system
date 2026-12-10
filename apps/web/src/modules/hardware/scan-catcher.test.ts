import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScanCatcher } from './scan-catcher';

let t = 0;
const now = () => t;
/** Press keys on the focused element, `gap` ms apart, the way the browser would (default actions included). */
function type(text: string, gap: number, enter = true) {
  const keys = [...text, ...(enter ? ['Enter'] : [])];
  for (const key of keys) {
    t += gap;
    const target = (document.activeElement ?? document.body) as HTMLElement;
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    const go = target.dispatchEvent(e);
    if (go && key.length === 1 && target instanceof HTMLInputElement) {
      target.value += key;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (go && key === 'Enter' && target instanceof HTMLButtonElement) target.click();
  }
}

describe('scan catcher', () => {
  let scans: string[];
  let stop: () => void;
  let enabled = true;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<button id="b">Coke</button><input id="q" value="2">';
    scans = [];
    enabled = true;
    stop = createScanCatcher(window, { onScan: (c) => scans.push(c), now, enabled: () => enabled });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it('catches a scan with the focus on a button, without pressing it', () => {
    const b = document.getElementById('b') as HTMLButtonElement;
    const clicked = vi.fn();
    b.addEventListener('click', clicked);
    b.focus();
    type('8850001112223', 5);
    expect(scans).toEqual(['8850001112223']);
    expect(clicked).not.toHaveBeenCalled();
  });

  it('keeps a scan out of a text box', () => {
    const q = document.getElementById('q') as HTMLInputElement;
    q.focus();
    type('8850001112223', 5);
    expect(scans).toEqual(['8850001112223']);
    expect(q.value).toBe('2');
  });

  it('leaves typing alone, even quick typing', () => {
    const q = document.getElementById('q') as HTMLInputElement;
    q.focus();
    q.value = '';
    type('12', 120, false);
    type('34', 20, false);
    vi.advanceTimersByTime(500);
    expect(q.value).toBe('1234');
    type('', 200);
    expect(scans).toEqual([]);
  });

  it('ignores short codes and slow Enter', () => {
    document.getElementById('b')!.focus();
    type('123', 5);
    type('12345', 5, false);
    t += 500;
    type('', 0);
    expect(scans).toEqual([]);
  });

  it('reads the keys as a US keyboard, so a Khmer keyboard setting does not garble the code', () => {
    document.getElementById('b')!.focus();
    for (const [key, code] of [['២', 'Digit2'], ['០', 'Digit0'], ['០', 'Digit0'], ['១', 'Digit1'], ['ា', 'KeyA'], ['Enter', 'Enter']] as const) {
      t += 5;
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }));
    }
    expect(scans).toEqual(['2001a']);
  });

  it('does nothing while turned off', () => {
    enabled = false;
    const q = document.getElementById('q') as HTMLInputElement;
    q.focus();
    type('8850001112223', 5);
    expect(scans).toEqual([]);
    expect(q.value).toBe('28850001112223');
  });
});
