<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { AnimatePresence, motion } from 'motion-v';
import { BadgePercent, Banknote, Clock, CreditCard, Landmark, Minus, PackageSearch, Plus, QrCode, ShoppingCart, Trash2, User, X } from 'lucide-vue-next';
import { UiButton, UiCurrencyInput, UiDecimalInput, UiEmptyState, UiFormField, UiModal, UiSearchInput, UiSelect, UiSkeleton, UiTextInput, formatMoney, formatQuantity, useToast } from '@bms/ui';
import { CURRENCIES, add, gt, mul, sub, toMoney, dec } from '@bms/shared';
import { api, errorMessage, isDefinitiveRejection, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, Product, SaleDetail } from '@/app/types';
import { useQueryClient } from '@tanstack/vue-query';
import ReceiptPanel from './ReceiptPanel.vue';

/** A manual discount is typed as an amount or a percentage; `discountAmount` holds whichever the mode says. */
type DiscountMode = 'amount' | 'percent';
interface CartLine { product: Product; quantity: string; discountAmount: string; discountMode: DiscountMode }
interface QuoteLine { productId: string; gross: string; taxAmount: string; lineTotal: string; promotionId?: string | null; promotionName?: string | null; promotionDiscount?: string; manualDiscount?: string }
interface Quote { subtotal: string; discountTotal: string; taxTotal: string; total: string; lines: QuoteLine[] }

const session = useSession();
const router = useRouter();
const toast = useToast();
const qc = useQueryClient();
const currency = computed(() => session.currency);
const canDiscount = computed(() => session.can('sales.discount'));
const cartEl = ref<HTMLElement | null>(null);

// Catalog
const search = ref('');
const categoryId = ref<string | null>(null);
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const catalogQuery = computed(() => ({ search: search.value, categoryId: categoryId.value, pageSize: 60, includeVariantParents: false, status: 'active', sort: 'name', order: 'asc' }));
const catalog = useApiQuery(computed(() => ['products', 'pos', catalogQuery.value]), () => api.get<Paged<Product>>('/products', catalogQuery.value), { keepPrevious: true });
const topCategories = computed(() => (categories.data.value ?? []).filter((c) => !c.parentId && c.active));

// Cart
const cart = ref<CartLine[]>([]);
const orderDiscount = ref('');
const orderDiscountMode = ref<DiscountMode>('amount');
const note = ref('');
const symbol = computed(() => CURRENCIES[currency.value]?.symbol ?? currency.value);
function toggleMode(line: CartLine | null) {
  if (line) {
    line.discountMode = line.discountMode === 'amount' ? 'percent' : 'amount';
    line.discountAmount = '';
  } else {
    orderDiscountMode.value = orderDiscountMode.value === 'amount' ? 'percent' : 'amount';
    orderDiscount.value = '';
  }
}

// Customer: a saved customer when Customers & receivables is available (enables "Pay later"), otherwise just a name.
const hasCustomers = computed(() => session.hasFeature('finance.receivables') && session.can('customers.view'));
const customers = useApiQuery(['finance', 'customers', 'pos'], () => api.get<{ data: { id: string; name: string; phone?: string | null }[] }>('/finance/customers').then((r) => r.data), { enabled: () => hasCustomers.value });
const customerId = ref('');
const customerName = ref('');
const customerOptions = computed(() => [{ value: '', label: 'Walk-in customer' }, ...(customers.data.value ?? []).map((c) => ({ value: c.id, label: c.phone ? `${c.name} · ${c.phone}` : c.name }))]);
const available = (p: Product) => (p.trackInventory && p.productType === 'stock' ? Number(p.onHand ?? 0) : Infinity);
function addProduct(p: Product) {
  const line = cart.value.find((l) => l.product.id === p.id);
  const nextQty = Number(line?.quantity ?? 0) + 1;
  if (nextQty > available(p) && !session.context?.settings.allowNegativeStock) return toast.warning('Not enough stock', `${p.name}: ${formatQuantity(p.onHand)} available`);
  if (line) line.quantity = String(nextQty);
  else cart.value.push({ product: p, quantity: '1', discountAmount: '', discountMode: 'amount' });
}
function setQty(line: CartLine, qty: number) {
  if (qty <= 0) return void (cart.value = cart.value.filter((l) => l !== line));
  if (qty > available(line.product) && !session.context?.settings.allowNegativeStock) return toast.warning('Not enough stock', `${formatQuantity(line.product.onHand)} available`);
  line.quantity = String(qty);
}
// Barcode scanners type fast and end with Enter: add on exact SKU/barcode match.
async function onScan() {
  const q = search.value.trim();
  if (!q) return;
  const r = await api.get<Paged<Product>>('/products', { search: q, pageSize: 5, includeVariantParents: false, status: 'active' });
  const exact = r.data.find((p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase());
  if (exact) {
    addProduct(exact);
    search.value = '';
  }
}

/** Local estimate while the server quote (the source of truth, incl. promotions and tax) is on its way. */
const manualOf = (l: CartLine) => (l.discountMode === 'percent' ? mul(mul(l.quantity, l.product.sellingPrice), dec(l.discountAmount || 0).div(100)) : dec(l.discountAmount || 0));
const estimate = computed(() => {
  const gross = cart.value.reduce((s, l) => add(s, mul(l.quantity, l.product.sellingPrice)), dec(0));
  const afterLines = cart.value.reduce((s, l) => s.minus(manualOf(l)), gross);
  const order = orderDiscountMode.value === 'percent' ? afterLines.times(dec(orderDiscount.value || 0).div(100)) : dec(orderDiscount.value || 0);
  const disc = gross.minus(afterLines).plus(order);
  return { subtotal: toMoney(gross), discountTotal: toMoney(disc), taxTotal: '0', total: toMoney(sub(gross, disc)), lines: [] as QuoteLine[] };
});
const quoteBody = computed(() => ({
  lines: cart.value.map((l) => ({ productId: l.product.id, quantity: l.quantity, ...(l.discountMode === 'percent' ? (l.discountAmount ? { discountPercent: l.discountAmount } : {}) : { discountAmount: l.discountAmount || '0' }) })),
  ...(orderDiscountMode.value === 'percent' ? (orderDiscount.value ? { orderDiscountPercent: orderDiscount.value } : {}) : { orderDiscount: orderDiscount.value || '0' }),
  ...(customerId.value ? { customerId: customerId.value } : customerName.value.trim() ? { customerName: customerName.value.trim() } : {}),
}));
const debouncedBody = ref(quoteBody.value);
let qt: ReturnType<typeof setTimeout>;
watch(quoteBody, (b) => {
  clearTimeout(qt);
  qt = setTimeout(() => (debouncedBody.value = b), 200);
}, { deep: true });
const quote = useApiQuery(computed(() => ['sales', 'quote', JSON.stringify(debouncedBody.value)]), () => api.post<{ data: Quote }>('/sales/quote', debouncedBody.value).then((r) => r.data), { enabled: () => debouncedBody.value.lines.length > 0, keepPrevious: true });
const quoteFresh = computed(() => !!cart.value.length && !!quote.data.value && JSON.stringify(debouncedBody.value) === JSON.stringify(quoteBody.value));
const totals = computed<Quote>(() => (quoteFresh.value ? quote.data.value! : estimate.value));
/** Line amount after promotion and manual discount (before the order discount). */
function lineAmount(l: CartLine, i: number) {
  const q = quoteFresh.value ? totals.value.lines[i] : undefined;
  if (q) return sub(q.gross, add(q.promotionDiscount ?? 0, q.manualDiscount ?? 0)).toString();
  return sub(mul(l.quantity, l.product.sellingPrice), manualOf(l)).toString();
}
const promoOf = (i: number) => (quoteFresh.value ? totals.value.lines[i] : undefined);
const itemCount = computed(() => cart.value.reduce((s, l) => s + Number(l.quantity), 0));

// Checkout
type Method = 'cash' | 'card' | 'bank_transfer' | 'qr' | 'credit';
const checkoutOpen = ref(false);
const method = ref<Method>('cash');
const cashBase = ref('');
const cashUsd = ref('');
const reference = ref('');
const idempotencyKey = ref('');
const submitting = ref(false);
const completed = ref<SaleDetail | null>(null);
const usdRate = useApiQuery(['exchange-rates', 'USD'], () => api.get<{ data: { rate: string | null } }>('/exchange-rates/current', { from: 'USD' }).then((r) => r.data.rate), { enabled: () => currency.value !== 'USD' });
const rate = computed(() => usdRate.data.value ?? null);
const tendered = computed(() => (method.value === 'cash' ? add(cashBase.value || 0, rate.value ? mul(cashUsd.value || 0, rate.value) : 0) : dec(totals.value.total)));
const change = computed(() => (gt(tendered.value, totals.value.total) ? sub(tendered.value, totals.value.total) : dec(0)));
const short = computed(() => sub(totals.value.total, tendered.value).gt(0));
const quickCash = computed(() => {
  const t = Number(totals.value.total);
  const notes = currency.value === 'KHR' ? [1000, 5000, 10000, 20000, 50000, 100000] : [1, 5, 10, 20, 50, 100];
  const rounded = notes.map((n) => Math.ceil(t / n) * n).filter((v, i, a) => v >= t && a.indexOf(v) === i);
  return [t, ...rounded.filter((v) => v !== t)].slice(0, 4);
});
const methods = computed<{ key: Method; label: string; icon: typeof Banknote }[]>(() => [
  { key: 'cash', label: 'Cash', icon: Banknote },
  { key: 'card', label: 'Card', icon: CreditCard },
  { key: 'bank_transfer', label: 'Transfer', icon: Landmark },
  { key: 'qr', label: 'KHQR', icon: QrCode },
  // Selling on account needs a saved customer.
  ...(customerId.value ? [{ key: 'credit' as const, label: 'Pay later', icon: Clock }] : []),
]);
function openCheckout() {
  method.value = 'cash';
  cashBase.value = '';
  cashUsd.value = '';
  reference.value = '';
  idempotencyKey.value = crypto.randomUUID();
  checkoutOpen.value = true;
}
function printReceipt(id: string) {
  window.open(`/sales/${id}/receipt?print=1`, '_blank', 'noopener');
}
async function complete() {
  submitting.value = true;
  try {
    const payments =
      method.value === 'cash'
        ? [
            ...(Number(cashBase.value) > 0 || !Number(cashUsd.value) ? [{ method: 'cash', amount: cashBase.value || totals.value.total, currency: currency.value }] : []),
            ...(Number(cashUsd.value) > 0 && rate.value ? [{ method: 'cash', amount: cashUsd.value, currency: 'USD', exchangeRate: rate.value }] : []),
          ]
        : method.value === 'credit'
          ? [{ method: 'credit', amount: totals.value.total, currency: currency.value }]
          : [{ method: method.value, amount: totals.value.total, currency: currency.value, reference: reference.value || null }];
    const res = await api.post<{ data: SaleDetail }>('/sales', { ...quoteBody.value, note: note.value || null, payments }, { 'Idempotency-Key': idempotencyKey.value });
    completed.value = res.data;
    checkoutOpen.value = false;
    cart.value = [];
    orderDiscount.value = '';
    orderDiscountMode.value = 'amount';
    note.value = '';
    customerId.value = '';
    customerName.value = '';
    qc.invalidateQueries({ queryKey: [session.organizationId, 'products'] });
    qc.invalidateQueries({ queryKey: [session.organizationId, 'dashboard'] });
    qc.invalidateQueries({ queryKey: [session.organizationId, 'sales'] });
  } catch (e) {
    if (isDefinitiveRejection(e)) {
      toast.error('Sale not completed', `${errorMessage(e)} — no stock was deducted.`);
    } else {
      // The sale may have been saved (lost response, duplicate retry). Keep the same key so pressing
      // Complete again returns the original sale instead of creating a second one.
      toast.error('Sale status unknown', 'We could not confirm this sale. Check Sales history before taking payment again — pressing Complete again is safe and will not create a duplicate.');
      qc.invalidateQueries({ queryKey: [session.organizationId, 'sales'] });
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="pos">
    <section class="pos__catalog">
      <div class="pos__search">
        <UiSearchInput v-model="search" placeholder="Search products or scan a barcode" hotkey autofocus :debounce="150" @keydown.enter="onScan" />
      </div>
      <div class="chips" role="tablist" aria-label="Categories">
        <button type="button" class="chip" :class="{ active: !categoryId }" @click="categoryId = null">All</button>
        <button v-for="c in topCategories" :key="c.id" type="button" class="chip" :class="{ active: categoryId === c.id }" @click="categoryId = c.id">{{ c.name }}</button>
      </div>
      <div class="grid">
        <template v-if="catalog.isLoading.value"><UiSkeleton v-for="i in 12" :key="i" height="112px" /></template>
        <button
          v-for="p in catalog.data.value?.data"
          :key="p.id"
          type="button"
          class="tile"
          :class="{ out: available(p) <= 0 && !session.context?.settings.allowNegativeStock }"
          @click="addProduct(p)"
        >
          <span class="tile__name">{{ p.name }}</span>
          <span class="tile__sku mono">{{ p.sku }}</span>
          <span class="tile__foot">
            <strong class="tabular">{{ formatMoney(p.sellingPrice, p.currency) }}</strong>
            <span v-if="p.trackInventory && p.productType === 'stock'" class="tile__stock" :class="{ low: Number(p.minStock) > 0 && Number(p.onHand) <= Number(p.minStock), none: Number(p.onHand) <= 0 }">{{ formatQuantity(p.onHand) }}</span>
          </span>
        </button>
      </div>
      <UiEmptyState v-if="!catalog.isLoading.value && !catalog.data.value?.data.length" :icon="PackageSearch" title="No products found" :description="search ? 'Try another search.' : 'Add products to start selling.'" />
    </section>

    <aside ref="cartEl" class="pos__cart">
      <header class="cart__head">
        <h2><ShoppingCart /> Current sale</h2>
        <UiButton v-if="cart.length" size="sm" variant="ghost" :icon="X" @click="cart = []; orderDiscount = ''; orderDiscountMode = 'amount'">Clear</UiButton>
      </header>
      <div class="cart__lines">
        <AnimatePresence>
          <motion.div v-for="(l, i) in cart" :key="l.product.id" layout class="line" :initial="{ opacity: 0, x: 12 }" :animate="{ opacity: 1, x: 0 }" :exit="{ opacity: 0, x: -12, transition: { duration: 0.12 } }" :transition="{ duration: 0.18 }">
            <div class="line__info">
              <span class="cell-title">{{ l.product.name }}</span>
              <span class="cell-sub tabular">{{ formatMoney(l.product.sellingPrice, currency) }} each</span>
              <span v-if="promoOf(i)?.promotionId" class="promo"><BadgePercent /> {{ promoOf(i)!.promotionName }} <span class="tabular">−{{ formatMoney(promoOf(i)!.promotionDiscount!, currency) }}</span></span>
              <div v-if="canDiscount" class="line__disc">
                <button type="button" class="unit" :aria-label="`Discount in ${l.discountMode === 'percent' ? 'percent' : currency}; switch`" @click="toggleMode(l)">{{ l.discountMode === 'percent' ? '%' : symbol }}</button>
                <UiDecimalInput v-if="l.discountMode === 'percent'" v-model="l.discountAmount" suffix="%" aria-label="Line discount percent" placeholder="Discount" />
                <UiCurrencyInput v-else v-model="l.discountAmount" :currency="currency" aria-label="Line discount" placeholder="Discount" />
              </div>
            </div>
            <div class="line__qty">
              <button type="button" class="qty-btn" :aria-label="`Decrease ${l.product.name}`" @click="setQty(l, Number(l.quantity) - 1)"><Minus v-if="Number(l.quantity) > 1" /><Trash2 v-else /></button>
              <input class="qty-input tabular" :value="formatQuantity(l.quantity)" inputmode="decimal" :aria-label="`Quantity of ${l.product.name}`" @change="setQty(l, Number(($event.target as HTMLInputElement).value) || 0)" />
              <button type="button" class="qty-btn" :aria-label="`Increase ${l.product.name}`" @click="setQty(l, Number(l.quantity) + 1)"><Plus /></button>
            </div>
            <strong class="line__total tabular">{{ formatMoney(lineAmount(l, i), currency) }}</strong>
          </motion.div>
        </AnimatePresence>
        <UiEmptyState v-if="!cart.length" :icon="ShoppingCart" title="Cart is empty" description="Tap a product or scan a barcode to add it." compact />
      </div>
      <footer class="cart__foot">
        <div class="customer"><User />
          <UiSelect v-if="hasCustomers" v-model="customerId" :options="customerOptions" aria-label="Customer" />
          <UiTextInput v-else v-model="customerName" placeholder="Customer name (optional)" aria-label="Customer name" />
        </div>
        <div v-if="canDiscount && cart.length" class="order-disc"><span class="muted">Order discount</span>
          <button type="button" class="unit" :aria-label="`Order discount in ${orderDiscountMode === 'percent' ? 'percent' : currency}; switch`" @click="toggleMode(null)">{{ orderDiscountMode === 'percent' ? '%' : symbol }}</button>
          <UiDecimalInput v-if="orderDiscountMode === 'percent'" v-model="orderDiscount" suffix="%" aria-label="Order discount percent" />
          <UiCurrencyInput v-else v-model="orderDiscount" :currency="currency" aria-label="Order discount" /></div>
        <dl class="sums">
          <div><dt>Subtotal · {{ formatQuantity(itemCount) }} item{{ itemCount === 1 ? '' : 's' }}</dt><dd class="tabular">{{ formatMoney(totals.subtotal, currency) }}</dd></div>
          <div v-if="Number(totals.discountTotal)"><dt>Discount</dt><dd class="tabular num-neg">−{{ formatMoney(totals.discountTotal, currency) }}</dd></div>
          <div v-if="Number(totals.taxTotal)"><dt>VAT</dt><dd class="tabular">{{ formatMoney(totals.taxTotal, currency) }}</dd></div>
          <div class="sums__total"><dt>Total</dt><dd class="tabular">{{ formatMoney(totals.total, currency) }}</dd></div>
          <div v-if="rate && currency === 'KHR' && cart.length" class="sums__alt"><dt>In USD @ {{ formatQuantity(rate) }}</dt><dd class="tabular">{{ formatMoney((Number(totals.total) / Number(rate)).toFixed(2), 'USD') }}</dd></div>
        </dl>
        <UiButton variant="primary" size="lg" block :disabled="!cart.length || quote.isError.value" @click="openCheckout">Charge {{ formatMoney(totals.total, currency) }}</UiButton>
        <p v-if="quote.isError.value" class="err">{{ errorMessage(quote.error.value) }}</p>
      </footer>
    </aside>

    <!-- Phones: the cart sits below the catalog, so keep the total and Charge always reachable. -->
    <div v-if="cart.length" class="mobile-bar">
      <button type="button" class="mobile-bar__cart" @click="cartEl?.scrollIntoView({ behavior: 'smooth' })"><ShoppingCart /> {{ formatQuantity(itemCount) }} item{{ itemCount === 1 ? '' : 's' }}</button>
      <UiButton variant="primary" :disabled="quote.isError.value" @click="openCheckout">Charge {{ formatMoney(totals.total, currency) }}</UiButton>
    </div>

    <UiModal v-model:open="checkoutOpen" title="Take payment" :description="`Amount due ${formatMoney(totals.total, currency)}`" size="md">
      <div class="ui-stack">
        <div class="methods" role="radiogroup" aria-label="Payment method">
          <button v-for="m in methods" :key="m.key" type="button" role="radio" :aria-checked="method === m.key" class="method" :class="{ active: method === m.key }" @click="method = m.key"><component :is="m.icon" />{{ m.label }}</button>
        </div>
        <template v-if="method === 'cash'">
          <div class="form-grid">
            <UiFormField :label="`Cash received (${currency})`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="cashBase" :currency="currency" autofocus /></template></UiFormField>
            <UiFormField v-if="rate && currency !== 'USD'" :label="`Cash received (USD @ ${formatQuantity(rate)})`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="cashUsd" currency="USD" /></template></UiFormField>
          </div>
          <div class="quick">
            <button v-for="v in quickCash" :key="v" type="button" class="ui-btn ui-btn--sm" @click="cashBase = String(v); cashUsd = ''">{{ formatMoney(v, currency) }}</button>
          </div>
          <div class="change" :class="{ short }">
            <span>{{ short ? 'Still due' : 'Change' }}</span>
            <strong class="tabular">{{ formatMoney(short ? sub(totals.total, tendered).toString() : change.toString(), currency) }}</strong>
          </div>
        </template>
        <p v-else-if="method === 'credit'" class="muted">The full amount is added to {{ customerOptions.find((c) => c.value === customerId)?.label }}'s balance and shows in Customers.</p>
        <UiFormField v-else label="Reference" hint="Card slip, transfer or QR transaction number (optional)"><template #default="{ id }"><UiTextInput :id="id" v-model="reference" /></template></UiFormField>
        <UiFormField label="Note"><template #default="{ id }"><UiTextInput :id="id" v-model="note" placeholder="Optional" /></template></UiFormField>
      </div>
      <template #footer>
        <UiButton @click="checkoutOpen = false">Back</UiButton>
        <UiButton variant="primary" :loading="submitting" :disabled="method === 'cash' && short && !!(cashBase || cashUsd)" @click="complete">Complete sale</UiButton>
      </template>
    </UiModal>

    <UiModal :open="!!completed" title="Sale completed" :description="completed?.saleNo" size="sm" @update:open="(v) => !v && (completed = null)">
      <ReceiptPanel v-if="completed" :sale-id="completed.id" compact />
      <template #footer>
        <UiButton @click="router.push(`/sales/${completed!.id}`)">View sale</UiButton>
        <UiButton @click="printReceipt(completed!.id)">Print receipt</UiButton>
        <UiButton variant="primary" autofocus @click="completed = null">New sale</UiButton>
      </template>
    </UiModal>
  </div>
</template>

<style scoped>
.pos { display: grid; grid-template-columns: minmax(0, 1fr) 400px; height: calc(100vh - var(--topbar-h)); }
.pos__catalog { display: flex; flex-direction: column; min-width: 0; padding: var(--space-5) var(--space-6); overflow: hidden; }
.pos__search { max-width: 560px; }
.chips { display: flex; gap: var(--space-2); overflow-x: auto; padding: var(--space-4) 0; scrollbar-width: none; flex-shrink: 0; }
.chip { height: 32px; padding: 0 14px; border-radius: 99px; border: 1px solid var(--border); background: var(--surface); color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; white-space: nowrap; transition: all var(--duration-fast); }
.chip:hover { border-color: var(--border-strong); color: var(--text); }
.chip.active { background: var(--text); color: var(--surface); border-color: var(--text); }
.grid { flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: var(--space-3); align-content: start; padding-bottom: var(--space-6); }
.tile { display: flex; flex-direction: column; gap: 2px; min-height: 112px; padding: var(--space-3) var(--space-4); text-align: left; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); cursor: pointer; box-shadow: var(--shadow-sm); transition: transform var(--duration-fast) var(--ease-out), border-color var(--duration-fast), box-shadow var(--duration-fast); }
.tile:hover { border-color: var(--primary); box-shadow: var(--shadow-md); transform: translateY(-1px); }
.tile:active { transform: scale(0.98); }
.tile.out { opacity: 0.5; }
.tile__name { font-weight: var(--weight-semibold); line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tile__sku { font-size: 11px; color: var(--text-subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tile__foot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; padding-top: var(--space-2); }
.tile__stock { font-size: 11px; padding: 2px 7px; border-radius: 99px; background: var(--success-soft); color: var(--success-text); }
.tile__stock.low { background: var(--warning-soft); color: var(--warning-text); }
.tile__stock.none { background: var(--danger-soft); color: var(--danger-text); }
.pos__cart { display: flex; flex-direction: column; border-left: 1px solid var(--border); background: var(--surface); min-height: 0; }
.cart__head { display: flex; align-items: center; justify-content: space-between; padding: var(--space-4) var(--space-5); border-bottom: 1px solid var(--border); }
.cart__head h2 { font-size: var(--text-md); display: flex; align-items: center; gap: var(--space-2); }
.cart__head h2 svg { width: 18px; height: 18px; color: var(--primary-text); }
.cart__lines { flex: 1; overflow-y: auto; padding: var(--space-2) var(--space-3); }
.line { display: grid; grid-template-columns: 1fr auto auto; gap: var(--space-3); align-items: center; padding: var(--space-3) var(--space-2); border-bottom: 1px solid var(--border); }
.line__info { display: flex; flex-direction: column; min-width: 0; }
.line__disc { display: flex; align-items: center; gap: 4px; margin-top: 6px; max-width: 180px; }
/* Amount ↔ percent switch for a manual discount. */
.unit { flex-shrink: 0; min-width: 28px; height: 28px; padding: 0 6px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-sunken); color: var(--text-muted); font-weight: var(--weight-semibold); cursor: pointer; }
.unit:hover { border-color: var(--primary); color: var(--primary-text); }
.promo { display: block; margin-top: 4px; font-size: var(--text-xs); font-weight: var(--weight-medium); color: var(--success-text); }
.promo svg { display: inline-block; width: 13px; height: 13px; vertical-align: -2px; margin-right: 2px; }
.promo .tabular { white-space: nowrap; }
.customer { display: flex; align-items: center; gap: var(--space-2); }
.customer > svg { width: 16px; height: 16px; flex-shrink: 0; color: var(--text-subtle); }
.customer > :not(svg) { flex: 1; min-width: 0; }
.customer :deep(.ui-control) { height: var(--control-h-sm); }
.line__disc svg { width: 13px; height: 13px; color: var(--text-subtle); }
.line__disc :deep(.ui-control) { height: 28px; font-size: var(--text-sm); }
.line__qty { display: flex; align-items: center; border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
.qty-btn { width: 30px; height: 30px; border: 0; background: var(--surface-sunken); display: grid; place-items: center; cursor: pointer; color: var(--text-muted); }
.qty-btn:hover { color: var(--text); background: var(--surface-hover); }
.qty-btn svg { width: 14px; height: 14px; }
.qty-input { width: 44px; height: 30px; border: 0; text-align: center; background: var(--surface); outline: none; }
.line__total { min-width: 84px; text-align: right; }
.cart__foot { padding: var(--space-4) var(--space-5) var(--space-5); border-top: 1px solid var(--border); background: var(--surface-sunken); display: flex; flex-direction: column; gap: var(--space-3); }
.order-disc { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.order-disc :deep(.ui-control) { max-width: 160px; height: var(--control-h-sm); }
.sums { margin: 0; display: flex; flex-direction: column; gap: 6px; }
.sums div { display: flex; justify-content: space-between; }
.sums dt { color: var(--text-muted); }
.sums dd { margin: 0; }
.sums__total { padding-top: var(--space-2); border-top: 1px dashed var(--border-strong); font-size: var(--text-xl); font-weight: var(--weight-bold); letter-spacing: -0.02em; }
.sums__total dt { color: var(--text); }
.sums__alt { font-size: var(--text-sm); }
.err { color: var(--danger-text); font-size: var(--text-sm); }
.methods { display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--space-2); }
.method { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); cursor: pointer; font-weight: var(--weight-medium); transition: all var(--duration-fast); }
.method svg { width: 20px; height: 20px; color: var(--text-muted); }
.method.active { border-color: var(--primary); background: var(--primary-soft); color: var(--primary-text); box-shadow: 0 0 0 3px var(--focus-ring); }
.method.active svg { color: var(--primary-text); }
.quick { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.change { display: flex; justify-content: space-between; align-items: center; padding: var(--space-4); border-radius: var(--radius-lg); background: var(--success-soft); color: var(--success-text); }
.change strong { font-size: var(--text-xl); }
.change.short { background: var(--warning-soft); color: var(--warning-text); }
@media (max-width: 1100px) { .pos { grid-template-columns: minmax(0, 1fr) 340px; } }
.mobile-bar { display: none; }
@media (max-width: 820px) {
  .pos { grid-template-columns: 1fr; height: auto; padding-bottom: 76px; }
  .mobile-bar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: var(--z-sticky); align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom)); background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(12px); border-top: 1px solid var(--border); box-shadow: 0 -8px 24px -12px rgb(15 23 42 / 0.2); }
  .mobile-bar__cart { display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; }
  .mobile-bar__cart svg { width: 18px; height: 18px; }
  .pos__catalog { padding: var(--space-4); }
  /* One page scroll on phones (the sticky bar handles checkout): no nested scroll box clipping tiles. */
  .pos__catalog { overflow: visible; }
  .grid { flex: none; overflow: visible; }
  .pos__cart { border-left: 0; border-top: 1px solid var(--border); }
}
</style>
