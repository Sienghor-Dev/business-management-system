<script setup lang="ts">
import { computed, ref } from 'vue';
import { Download, FileText, Printer } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiDataTable, UiDatePicker, UiPageHeader, UiSelect, UiSkeleton, formatDate, formatMoney, formatQuantity, useToast } from '@bms/ui';
import { secondCurrencyFor } from '@bms/shared';
import { api, errorMessage } from '@/app/api';
import { today } from '@/app/finance';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import UncostedStockAlert from './UncostedStockAlert.vue';

type Section = { lines: { accountId: string; code: string; name: string; amount: string }[]; total: string };
const session = useSession();
const cur = computed(() => session.currency);
const REPORTS = computed(() => [
  ...(session.can('finance_reports.view')
    ? [
        { key: 'pl', label: 'Profit & loss', range: true },
        { key: 'bs', label: 'Balance sheet', range: false },
        { key: 'cf', label: 'Cash flow', range: true },
        { key: 'ar', label: 'Receivables aging', range: false, csv: '/finance/reports/receivables-aging' },
        { key: 'ap', label: 'Payables aging', range: false, csv: '/finance/reports/payables-aging' },
        { key: 'inv', label: 'Inventory valuation', range: false, csv: '/finance/reports/inventory-valuation' },
        { key: 'exp', label: 'Expense breakdown', range: true, csv: '/finance/reports/expenses' },
        { key: 'gp', label: 'Product profitability', range: true, csv: '/finance/reports/product-profitability' },
        { key: 'pur', label: 'Purchases by supplier', range: true, csv: '/finance/reports/purchases' },
        { key: 'pay', label: 'Payroll summary', range: true },
      ]
    : []),
  ...(session.can(['tax_reports.view', 'finance_reports.view']) ? [{ key: 'tax', label: 'Tax summary', range: true }] : []),
]);
const report = ref(REPORTS.value[0]?.key ?? 'tax');
const def = computed(() => REPORTS.value.find((r) => r.key === report.value));
const t = today(session.timezone);
const from = ref(`${t.slice(0, 7)}-01`);
const to = ref(t);
const ENDPOINT: Record<string, string> = {
  pl: '/finance/reports/profit-and-loss', bs: '/finance/reports/balance-sheet', cf: '/finance/reports/cash-flow', ar: '/finance/reports/receivables-aging', ap: '/finance/reports/payables-aging',
  inv: '/finance/reports/inventory-valuation', exp: '/finance/reports/expenses', gp: '/finance/reports/product-profitability', pur: '/finance/reports/purchases', tax: '/finance/reports/tax-summary', pay: '/payroll/summary',
};
/** Aging (Phase 8): FIFO applies payments to the oldest open documents; explicit uses the recorded allocations. */
const allocation = ref<'fifo' | 'explicit'>('fifo');
const isAging = computed(() => report.value === 'ar' || report.value === 'ap');
/** B6: P&L and balance sheet can be shown in the other currency (translated; the books stay in the base currency). */
const second = computed(() => secondCurrencyFor(cur.value));
const showIn = ref('');
const canTranslate = computed(() => !!second.value && (report.value === 'pl' || report.value === 'bs'));
const display = computed(() => (canTranslate.value && showIn.value ? { displayCurrency: showIn.value } : {}));
const params = computed(() => ({ ...(def.value?.range ? { from: from.value, to: to.value } : isAging.value ? { asOf: to.value, allocation: allocation.value } : { asOf: to.value }), ...display.value }));
// Each report has its own shape; every template branch reads only its own fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const q = useApiQuery(computed(() => ['finance', 'report', report.value, params.value]), () => { const key = report.value; return api.get<{ data: any }>(ENDPOINT[key]!, params.value).then((r) => ({ key, data: r.data })); }, { keepPrevious: true });
// Placeholder data from the previous report must never render in another report's layout.
const d = computed(() => (q.data.value?.key === report.value ? q.data.value.data : undefined));
const shownIn = computed(() => (d.value?.translation?.currency as string | undefined) ?? cur.value);
const m = (v: unknown) => formatMoney(v as string, shownIn.value);
const translationNote = computed(() => {
  const t = d.value?.translation;
  if (!t) return '';
  const rate = `1 ${t.from} = ${formatMoney(t.rate, t.to)}`;
  return t.method === 'average' ? `Translated at the average rate ${rate} (${t.days} day${t.days === 1 ? '' : 's'}) · books kept in ${t.baseCurrency}` : `Translated at the closing rate ${rate} (rate of ${formatDate(t.rateDate)}) · books kept in ${t.baseCurrency}`;
});
const toast = useToast();
const print = () => window.print();
const pdfBusy = ref(false);
async function downloadPdf() {
  pdfBusy.value = true;
  try {
    await api.download(ENDPOINT[report.value]!, { ...params.value, format: 'pdf' }, `${report.value}-${to.value}.pdf`);
  } catch (e) {
    toast.error('Could not create the PDF', errorMessage(e));
  } finally {
    pdfBusy.value = false;
  }
}
const AGING = [{ key: 'current', label: 'Current' }, { key: 'd1_30', label: '1–30' }, { key: 'd31_60', label: '31–60' }, { key: 'd61_90', label: '61–90' }, { key: 'over_90', label: '90+' }, { key: 'total', label: 'Total' }];
const sections = (pl: { revenue: Section; cogs: Section; expenses: Section; otherIncome: Section; otherExpenses: Section }) => [
  { title: 'Revenue', s: pl.revenue }, { title: 'Cost of sales', s: pl.cogs }, { title: 'Operating expenses', s: pl.expenses }, { title: 'Other income', s: pl.otherIncome }, { title: 'Other expenses', s: pl.otherExpenses },
];
</script>
<template>
  <div class="page">
    <UiPageHeader title="Financial reports" description="Computed from posted journal entries only. Use Print to save as PDF.">
      <template #actions>
        <UiButton v-if="def && 'csv' in def && def.csv" :icon="Download" @click="api.download(def.csv as string, { ...params, format: 'csv' }, `${report}-${to}.csv`)">CSV</UiButton>
        <UiButton :icon="Printer" @click="print">Print</UiButton>
        <UiButton variant="primary" :icon="FileText" :loading="pdfBusy" @click="downloadPdf">PDF</UiButton>
      </template>
    </UiPageHeader>
    <UncostedStockAlert />
    <div class="toolbar no-print bar">
      <UiSelect v-model="report" :options="REPORTS.map((r) => ({ value: r.key, label: r.label }))" aria-label="Report" style="min-width: 220px" />
      <template v-if="def?.range"><UiDatePicker v-model="from" aria-label="From" /><span class="muted">to</span></template>
      <span v-else class="muted">as of</span>
      <UiDatePicker v-model="to" aria-label="To" />
      <UiSelect v-if="canTranslate" v-model="showIn" :options="[{ value: '', label: `In ${cur} (books)` }, { value: second!, label: `In ${second} (translated)` }]" aria-label="Show amounts in" />
      <UiSelect v-if="isAging" v-model="allocation" :options="[{ value: 'fifo', label: 'Oldest first (FIFO)' }, { value: 'explicit', label: 'As allocated' }]" aria-label="Payment allocation" />
    </div>
    <UiCard class="statement">
      <header class="st-head">
        <h2>{{ session.organization?.legalName ?? session.organization?.name }}</h2>
        <p class="st-title">{{ def?.label }}</p>
        <p class="muted">{{ def?.range ? `${formatDate(from)} – ${formatDate(to)}` : `As of ${formatDate(to)}` }} · {{ shownIn }}<template v-if="isAging"> · {{ allocation === 'fifo' ? 'payments applied oldest first' : 'payments as allocated' }}</template></p>
      </header>
      <p v-if="translationNote" class="translated">{{ translationNote }}. For information only: tax returns and exports use {{ cur }}.</p>
      <UiAlert v-if="q.isError.value && showIn" tone="warning" class="mb">{{ errorMessage(q.error.value) }}</UiAlert>
      <UiSkeleton v-if="!d" :lines="8" />
      <template v-else-if="report === 'pl'">
        <template v-for="sec in sections(d)" :key="sec.title">
          <div v-if="sec.s.lines.length" class="st-section">
            <h3>{{ sec.title }}</h3>
            <div v-for="l in sec.s.lines" :key="l.accountId" class="st-line"><span><span class="mono subtle">{{ l.code }}</span> {{ l.name }}</span><span class="tabular">{{ m(l.amount) }}</span></div>
            <div class="st-line st-sub"><span>Total {{ sec.title.toLowerCase() }}</span><span class="tabular">{{ m(sec.s.total) }}</span></div>
          </div>
          <div v-if="sec.title === 'Cost of sales'" class="st-line st-key"><span>Gross profit <span v-if="d.grossMargin" class="muted">({{ d.grossMargin }}%)</span></span><span class="tabular">{{ m(d.grossProfit) }}</span></div>
          <div v-if="sec.title === 'Operating expenses'" class="st-line st-key"><span>Operating profit</span><span class="tabular">{{ m(d.operatingProfit) }}</span></div>
        </template>
        <div class="st-line st-total" :class="Number(d.netProfit) < 0 ? 'num-neg' : ''"><span>Net profit</span><span class="tabular">{{ m(d.netProfit) }}</span></div>
      </template>
      <template v-else-if="report === 'bs'">
        <UiAlert v-if="!d.balanced" tone="danger" class="mb">Assets do not equal liabilities + equity. Check opening balances.</UiAlert>
        <div class="st-section"><h3>Assets</h3><div v-for="l in d.assets.lines" :key="l.accountId" class="st-line"><span><span class="mono subtle">{{ l.code }}</span> {{ l.name }}</span><span class="tabular">{{ m(l.amount) }}</span></div><div class="st-line st-key"><span>Total assets</span><span class="tabular">{{ m(d.assets.total) }}</span></div></div>
        <div class="st-section"><h3>Liabilities</h3><div v-for="l in d.liabilities.lines" :key="l.accountId" class="st-line"><span><span class="mono subtle">{{ l.code }}</span> {{ l.name }}</span><span class="tabular">{{ m(l.amount) }}</span></div><div class="st-line st-sub"><span>Total liabilities</span><span class="tabular">{{ m(d.liabilities.total) }}</span></div></div>
        <div class="st-section"><h3>Equity</h3><div v-for="l in d.equity.lines" :key="l.accountId" class="st-line"><span><span class="mono subtle">{{ l.code }}</span> {{ l.name }}</span><span class="tabular">{{ m(l.amount) }}</span></div><div class="st-line"><span>Current earnings (not yet closed)</span><span class="tabular">{{ m(d.equity.currentEarnings) }}</span></div><div v-if="Number(d.translationRounding ?? 0)" class="st-line"><span>Rounding on translation</span><span class="tabular">{{ m(d.translationRounding) }}</span></div><div class="st-line st-sub"><span>Total equity</span><span class="tabular">{{ m(d.equity.total) }}</span></div></div>
        <div class="st-line st-total"><span>Total liabilities & equity</span><span class="tabular">{{ m(d.totalLiabilitiesAndEquity) }}</span></div>
      </template>
      <template v-else-if="report === 'cf'">
        <div class="st-line"><span>Opening cash & bank</span><span class="tabular">{{ m(d.openingCash) }}</span></div>
        <div class="st-line"><span>Operating activities <span class="muted">({{ d.operating.count }})</span></span><span class="tabular">{{ m(d.operating.total) }}</span></div>
        <div class="st-line"><span>Investing activities <span class="muted">({{ d.investing.count }})</span></span><span class="tabular">{{ m(d.investing.total) }}</span></div>
        <div class="st-line"><span>Financing activities <span class="muted">({{ d.financing.count }})</span></span><span class="tabular">{{ m(d.financing.total) }}</span></div>
        <div class="st-line st-key"><span>Net change in cash</span><span class="tabular">{{ m(d.netChange) }}</span></div>
        <div class="st-line st-total"><span>Closing cash & bank</span><span class="tabular">{{ m(d.closingCash) }}</span></div>
        <p class="cell-sub note">Direct method: each cash movement is classified by its main counterpart account.</p>
      </template>
      <template v-else-if="report === 'tax'">
        <div class="st-line"><span>Output VAT (sales)</span><span class="tabular">{{ m(d.outputVat) }}</span></div>
        <div class="st-line"><span>Input VAT (purchases & expenses)</span><span class="tabular">−{{ m(d.inputVat) }}</span></div>
        <div class="st-line st-total"><span>Net VAT payable</span><span class="tabular">{{ m(d.netVatPayable) }}</span></div>
        <UiDataTable :columns="[{ key: 'code', label: 'Tax code' }, { key: 'side', label: 'Type' }, { key: 'tax', label: 'Tax', align: 'right' }]" :rows="d.vat" :row-key="(r) => `${r.code}-${r.side}`" dense class="mt">
          <template #cell-side="{ row }">{{ row.side === 'liability' ? 'Output' : 'Input' }}</template>
          <template #cell-tax="{ row }">{{ m(row.tax) }}</template>
        </UiDataTable>
        <div v-for="o in d.otherTaxes" :key="o.tax" class="st-line"><span>{{ String(o.tax).replace(/_/g, ' ') }}</span><span class="tabular">{{ m(o.amount) }}</span></div>
        <h3 class="mt">VAT return bases (excluding VAT, net of refunds and returns)</h3>
        <div class="st-line"><span>Sales turnover</span><span class="tabular">{{ m(d.turnover) }}</span></div>
        <UiDataTable :columns="[{ key: 'side', label: 'Side' }, { key: 'code', label: 'Tax code' }, { key: 'treatment', label: 'Treatment' }, { key: 'base', label: 'Base', align: 'right' }, { key: 'tax', label: 'VAT', align: 'right' }]" :rows="d.bases ?? []" :row-key="(r) => `${r.side}-${r.code}`" dense class="mt" empty-title="No taxable activity">
          <template #cell-side="{ row }">{{ row.side === 'sales' ? 'Sales' : 'Purchases' }}</template>
          <template #cell-treatment="{ row }">{{ String(row.treatment).replace(/_/g, ' ') }}</template>
          <template #cell-base="{ row }">{{ m(row.base) }}</template>
          <template #cell-tax="{ row }">{{ m(row.tax) }}</template>
        </UiDataTable>
      </template>
      <template v-else-if="isAging">
      <UiDataTable :columns="[{ key: report === 'ar' ? 'customer' : 'supplier', label: report === 'ar' ? 'Customer' : 'Supplier' }, ...AGING.map((a) => ({ ...a, align: 'right' as const }))]" :rows="d" :row-key="(r) => String(r.customer_id ?? r.supplier_id ?? r.customer ?? r.supplier)" dense empty-title="Nothing outstanding">
        <template v-for="a in AGING" :key="a.key" #[`cell-${a.key}`]="{ value }"><span :class="{ subtle: !Number(value) }">{{ Number(value) ? m(value) : '—' }}</span></template>
      </UiDataTable>
      <p class="cell-sub note">{{ allocation === 'fifo' ? 'Each customer or supplier balance is aged by applying payments and credits to the oldest open documents first.' : 'Payments and credits are netted against the documents they were recorded against; unallocated amounts are applied oldest first.' }} Totals equal the {{ report === 'ar' ? 'receivables' : 'payables' }} control account as of this date.</p>
      </template>
      <UiDataTable v-else-if="report === 'inv'" :columns="[{ key: 'name', label: 'Product' }, { key: 'quantity', label: 'Qty', align: 'right' }, { key: 'average_cost', label: 'Avg cost', align: 'right' }, { key: 'value', label: 'Value', align: 'right' }]" :rows="d" :row-key="(r) => String(r.sku)" dense>
        <template #cell-name="{ row }">{{ row.name }}<div class="cell-sub mono">{{ row.sku }}</div></template>
        <template #cell-quantity="{ value }">{{ formatQuantity(value as string) }}</template>
        <template #cell-average_cost="{ value }">{{ m(value) }}</template>
        <template #cell-value="{ value }">{{ m(value) }}</template>
      </UiDataTable>
      <UiDataTable v-else-if="report === 'exp'" :columns="[{ key: 'account', label: 'Account' }, { key: 'entries', label: 'Entries', align: 'right' }, { key: 'amount', label: 'Amount', align: 'right' }]" :rows="d" :row-key="(r) => String(r.code)" dense>
        <template #cell-account="{ row }"><span class="mono subtle">{{ row.code }}</span> {{ row.account }}</template>
        <template #cell-amount="{ value }">{{ m(value) }}</template>
      </UiDataTable>
      <UiDataTable v-else-if="report === 'gp'" :columns="[{ key: 'name', label: 'Product' }, { key: 'quantity', label: 'Qty', align: 'right' }, { key: 'revenue', label: 'Revenue', align: 'right' }, { key: 'cogs', label: 'COGS', align: 'right' }, { key: 'gross_profit', label: 'Gross profit', align: 'right' }]" :rows="d" :row-key="(r) => String(r.sku)" dense>
        <template #cell-name="{ row }">{{ row.name }}<div class="cell-sub mono">{{ row.sku }}</div></template>
        <template #cell-quantity="{ value }">{{ formatQuantity(value as string) }}</template>
        <template v-for="k in ['revenue', 'cogs', 'gross_profit']" :key="k" #[`cell-${k}`]="{ value }">{{ m(value) }}</template>
      </UiDataTable>
      <UiDataTable v-else-if="report === 'pur'" :columns="[{ key: 'supplier', label: 'Supplier' }, { key: 'bills', label: 'Bills', align: 'right' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'paid', label: 'Paid', align: 'right' }, { key: 'outstanding', label: 'Outstanding', align: 'right' }]" :rows="d" :row-key="(r) => String(r.supplier)" dense>
        <template v-for="k in ['total', 'paid', 'outstanding']" :key="k" #[`cell-${k}`]="{ value }">{{ m(value) }}</template>
      </UiDataTable>
      <UiDataTable v-else-if="report === 'pay'" :columns="[{ key: 'name', label: 'Payroll' }, { key: 'employees', label: 'Staff', align: 'right' }, { key: 'gross', label: 'Gross', align: 'right' }, { key: 'salaryTax', label: 'Salary tax', align: 'right' }, { key: 'employerContributions', label: 'Employer NSSF', align: 'right' }, { key: 'netPay', label: 'Net pay', align: 'right' }]" :rows="d" :row-key="(r) => String(r.runNo)" dense>
        <template #cell-name="{ row }">{{ row.name }}<div class="cell-sub">{{ formatDate(row.periodStart) }} – {{ formatDate(row.periodEnd) }}</div></template>
        <template v-for="k in ['gross', 'salaryTax', 'employerContributions', 'netPay']" :key="k" #[`cell-${k}`]="{ row, value }">{{ formatMoney(value as string, row.currency as string) }}</template>
      </UiDataTable>
    </UiCard>
  </div>
</template>
<style scoped>
.bar { margin-bottom: var(--space-4); }
.mb { margin-bottom: var(--space-4); }
.mt { margin-top: var(--space-4); }
.statement { max-width: 920px; }
.st-head { text-align: center; padding-bottom: var(--space-4); margin-bottom: var(--space-4); border-bottom: 1px solid var(--border); }
.st-head h2 { font-size: var(--text-lg); }
.st-title { font-weight: var(--weight-semibold); margin-top: 2px; }
.st-section { margin-bottom: var(--space-5); }
.st-section h3 { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-bottom: var(--space-2); }
.st-line { display: flex; justify-content: space-between; gap: var(--space-4); padding: 6px 0; border-bottom: 1px dashed var(--border); }
.st-sub { font-weight: var(--weight-semibold); border-bottom-style: solid; }
.st-key { font-weight: var(--weight-semibold); background: var(--surface-sunken); padding: 8px var(--space-3); margin: var(--space-2) calc(-1 * var(--space-3)); border-radius: var(--radius-sm); border: 0; }
.st-total { font-weight: var(--weight-bold); font-size: var(--text-md); border-top: 2px solid var(--text); border-bottom: 3px double var(--text); margin-top: var(--space-3); padding: 8px 0; }
.note { margin-top: var(--space-4); }
@media print { .statement { max-width: none; border: 0; box-shadow: none; } }
.translated { margin: calc(-1 * var(--space-2)) 0 var(--space-4); padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--primary-soft); color: var(--primary-text); font-size: var(--text-sm); text-align: center; }
</style>
