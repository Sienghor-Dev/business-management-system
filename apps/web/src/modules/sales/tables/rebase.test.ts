import { describe, expect, it } from 'vitest';
import { rebaseLines } from './rebase';

const l = (productId: string, quantity: string, extra: Record<string, unknown> = {}) => ({ productId, quantity, ...extra });

describe('rebaseLines', () => {
  it('keeps what another device added and adds what this till added', () => {
    const base = [l('beer', '1')];
    const local = [l('beer', '3')];
    const server = [l('beer', '1'), l('soup', '1')];
    expect(rebaseLines(base, local, server)).toEqual([
      { from: 'server', index: 0, quantity: '3' },
      { from: 'server', index: 1, quantity: '1' },
    ]);
  });

  it('adds a new dish from this till, and takes off what this till took off', () => {
    const base = [l('beer', '2'), l('rice', '1')];
    const local = [l('beer', '1'), l('rice', '1'), l('tea', '2', { note: 'no sugar' })];
    const server = [l('beer', '2'), l('rice', '1'), l('soup', '1')];
    expect(rebaseLines(base, local, server)).toEqual([
      { from: 'server', index: 0, quantity: '1' },
      { from: 'server', index: 1, quantity: '1' },
      { from: 'server', index: 2, quantity: '1' },
      { from: 'local', index: 2, quantity: '2' },
    ]);
  });

  it('removes a dish this till removed, even if it was the whole line; nothing goes below zero', () => {
    const base = [l('beer', '2')];
    const local: ReturnType<typeof l>[] = [];
    // Meanwhile another device paid one beer: only one left to take off.
    const server = [l('beer', '1')];
    expect(rebaseLines(base, local, server)).toEqual([]);
  });

  it('treats different options as different dishes', () => {
    const base = [l('coffee', '1', { options: ['iced'] })];
    const local = [l('coffee', '1', { options: ['iced'] }), l('coffee', '1', { options: ['hot'] })];
    const server = [l('coffee', '1', { options: ['iced'] })];
    expect(rebaseLines(base, local, server)).toEqual([
      { from: 'server', index: 0, quantity: '1' },
      { from: 'local', index: 1, quantity: '1' },
    ]);
  });
});
