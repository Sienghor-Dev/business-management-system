import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import UiDecimalInput from './components/UiDecimalInput.vue';
import UiStatusBadge from './components/UiStatusBadge.vue';
import UiDataTable from './components/UiDataTable.vue';
import UiFeatureGate from './components/UiFeatureGate.vue';
import { UI_CONFIG, type UiConfig } from './composables/config';
import { formatMoney, formatQuantity } from './format';

describe('UiDecimalInput', () => {
  it('emits exact decimal strings and rejects invalid input', async () => {
    const w = mount(UiDecimalInput, { props: { modelValue: '', decimals: 2 } });
    const input = w.get('input');
    await input.setValue('12.34');
    expect(w.emitted('update:modelValue')!.at(-1)).toEqual(['12.34']);
    await input.setValue('12.345'); // too many decimals → reverted
    expect((input.element as HTMLInputElement).value).toBe('12.34');
    await input.setValue('1,250.5'); // thousands separators are stripped
    expect(w.emitted('update:modelValue')!.at(-1)).toEqual(['1250.5']);
    await input.setValue('-3');
    expect((input.element as HTMLInputElement).value).toBe('1250.5'); // negatives not allowed by default
  });
});

describe('UiStatusBadge', () => {
  it('maps statuses to tones and humanizes labels', () => {
    const w = mount(UiStatusBadge, { props: { status: 'pending_approval' } });
    expect(w.text()).toBe('pending approval');
    expect(w.classes()).toContain('badge--warning');
    expect(mount(UiStatusBadge, { props: { status: 'voided' } }).classes()).toContain('badge--danger');
  });
});

describe('UiDataTable', () => {
  const columns = [{ key: 'name', label: 'Name', sortable: true }, { key: 'qty', label: 'Qty', align: 'right' as const }];
  it('renders rows, toggles sort and supports keyboard row activation', async () => {
    const w = mount(UiDataTable, { props: { columns, rows: [{ id: '1', name: 'Cola', qty: '3' }], clickable: true, sort: null } });
    expect(w.findAll('tbody tr')).toHaveLength(1);
    await w.get('th button').trigger('click');
    expect(w.emitted('update:sort')![0]).toEqual([{ key: 'name', order: 'asc' }]);
    await w.setProps({ sort: { key: 'name', order: 'asc' } });
    await w.get('th button').trigger('click');
    expect(w.emitted('update:sort')![1]).toEqual([{ key: 'name', order: 'desc' }]);
    await w.get('tbody tr').trigger('keydown', { key: 'Enter' });
    expect(w.emitted('row-click')![0]).toEqual([{ id: '1', name: 'Cola', qty: '3' }]);
  });
  it('lays rows out as cards on phones when 3+ columns would share the width', () => {
    const three = [{ key: 'no', label: 'Sale' }, { key: 'date', label: 'Date' }, { key: 'total', label: 'Total', align: 'right' as const }, { key: 'note', label: 'Note', hideBelow: 'md' as const }];
    const w = mount(UiDataTable, { props: { columns: three, rows: [{ id: '1', no: 'SAL-1', date: 'Dec 6', total: '5,000', note: 'x' }] } });
    expect(w.get('.table-wrap').classes()).toContain('stack');
    const cells = w.findAll('tbody td');
    expect(cells.map((c) => c.attributes('data-label'))).toEqual(['Sale', 'Date', 'Total', 'Note']);
    expect(cells[0]!.classes()).toContain('cell-primary'); // title
    expect(cells[2]!.classes()).toContain('cell-trailing'); // amount, top-right
    // Two phone-visible columns stay a plain table; the prop can force either way.
    expect(mount(UiDataTable, { props: { columns, rows: [] } }).get('.table-wrap').classes()).not.toContain('stack');
    expect(mount(UiDataTable, { props: { columns, rows: [], stackOnPhone: true } }).get('.table-wrap').classes()).toContain('stack');
  });
  it('shows an empty state when there are no rows', () => {
    const w = mount(UiDataTable, { props: { columns, rows: [], emptyTitle: 'No products' } });
    expect(w.text()).toContain('No products');
  });
});

describe('UiFeatureGate', () => {
  const withAccess = (access: 'full' | 'read_only' | 'none', level: 'read' | 'write' = 'read') =>
    mount(UiFeatureGate, {
      props: { feature: 'finance.ledger', level },
      slots: { default: '<p class="content">Ledger</p>' },
      global: { provide: { [UI_CONFIG as symbol]: { linkComponent: 'a', can: () => true, feature: () => access } satisfies UiConfig } },
    });
  it('shows content with full access', () => {
    const w = withAccess('full');
    expect(w.find('.content').exists()).toBe(true);
    expect(w.find('.readonly-note').exists()).toBe(false);
  });
  it('shows an upgrade prompt instead of a broken page when locked', () => {
    const w = withAccess('none');
    expect(w.find('.content').exists()).toBe(false);
    expect(w.text()).toContain('Upgrade to unlock');
  });
  it('allows read-only viewing of historical data, but not writes', async () => {
    expect(withAccess('read_only').find('.readonly-note').exists()).toBe(true);
    expect(withAccess('read_only', 'write').find('.content').exists()).toBe(false);
    await nextTick();
  });
});

describe('format', () => {
  it('formats currencies by their minor units without float drift', () => {
    expect(formatMoney('7500.0000', 'KHR')).toBe('7,500 ៛');
    expect(formatMoney('12.5', 'USD')).toBe('$12.50');
    expect(formatMoney('-3', 'USD')).toBe('-$3.00');
    expect(formatQuantity('17.000000')).toBe('17');
    expect(formatQuantity('0.125000')).toBe('0.125');
  });
});
