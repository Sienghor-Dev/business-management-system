/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';

/** Every component of the design system and the web app, as source text. */
const sources = {
  ...import.meta.glob<string>('./**/*.vue', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob<string>('../../../apps/web/src/**/*.vue', { query: '?raw', import: 'default', eager: true }),
};

describe('scoped styles', () => {
  /*
   * In a scoped <style>, Vue compiles `:global(A) .b { … }` to just `A { … }`: everything after
   * :global() is dropped. `:global([data-theme='dark']) .x { filter: invert(1) }` once inverted the
   * whole app in dark mode. Write `[data-theme='dark'] .x` (scoped) or `:global(A .x)` instead.
   */
  it('never put selectors after :global(…)', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(80);
    const offenders = Object.entries(sources).flatMap(([file, source]) =>
      [...source.matchAll(/<style[^>]*scoped[^>]*>([\s\S]*?)<\/style>/g)].flatMap(([, css]) =>
        (css!.match(/:global\([^)]*\)[ \t]*[^\s,{][^{]*\{/g) ?? []).map((sel) => `${file}: ${sel.trim()}`),
      ),
    );
    expect(offenders).toEqual([]);
  });
});
