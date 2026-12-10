import { describe, expect, it } from 'vitest';
import { buildNavigation } from './navigation';

const flat = (s: ReturnType<typeof buildNavigation>) => s.flatMap((x) => x.items);

describe('buildNavigation', () => {
  it('locks paid modules for a Free business and routes them to an upgrade page', () => {
    const features: Record<string, string> = { 'inventory.products': 'full', 'sales.pos': 'full' };
    const items = flat(buildNavigation(() => true, (f) => features[f] ?? 'none'));
    const purchases = items.find((i) => i.label === 'Purchases')!;
    expect(purchases.locked).toBe(true);
    expect(purchases.to).toMatch(/^\/upgrade\?feature=finance\.purchasing/);
    expect(items.find((i) => i.label === 'Products')!.locked).toBe(false);
  });

  it('unlocks Finance once entitled (read-only access still navigates)', () => {
    const items = flat(buildNavigation(() => true, (f) => (f.startsWith('finance.') ? 'read_only' : 'full')));
    expect(items.find((i) => i.label === 'Purchases')!).toMatchObject({ locked: false, to: '/finance/purchases' });
  });

  it('hides items the user has no permission for, and empty sections', () => {
    const cashier = ['dashboard.view', 'sales.create', 'sales.view', 'products.view', 'stock.view'];
    const sections = buildNavigation((p) => p.some((x) => cashier.includes(x)), () => 'full');
    const labels = flat(sections).map((i) => i.label);
    expect(labels).toContain('Point of sale');
    expect(labels).not.toContain('Users & roles');
    expect(labels).not.toContain('Purchases');
    expect(sections.every((s) => s.items.length > 0)).toBe(true);
  });

  it('leaves out items the business turned off, but never Settings', () => {
    const hidden = ['/payroll', '/tables', '/reports', '/settings'];
    const sections = buildNavigation(() => true, () => 'full', hidden);
    const labels = flat(sections).map((i) => i.label);
    expect(labels).not.toContain('Payroll');
    expect(labels).not.toContain('Tables');
    expect(labels).toContain('Settings');
    expect(labels).toContain('Point of sale');
    // A section with every item turned off disappears.
    expect(sections.map((s) => s.label)).not.toContain('Insights');
  });
});
