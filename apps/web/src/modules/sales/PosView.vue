<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { AnimatePresence, motion } from 'motion-v';
import { ArrowLeftRight, ArrowRightLeft, BadgePercent, Ban, Banknote, ChefHat, Clock, CloudOff, Coins, CreditCard, Landmark, LayoutGrid, Merge, Minus, Monitor, PackageSearch, Plus, Printer, QrCode, Receipt, RefreshCw, Scale, ScanBarcode, ShoppingCart, Split, Trash2, User, Utensils, Vault, X } from 'lucide-vue-next';
import { UiButton, UiCurrencyInput, UiDecimalInput, UiEmptyState, UiFormField, UiModal, UiSearchInput, UiSkeleton, UiSwitch, UiTextInput, UiTextarea, formatMoney, formatQuantity, useConfirm, useToast } from '@bms/ui';
import { CURRENCIES, add, currencyDecimals, gt, mul, round, roundCash, roundCashUp, sub, toMoney, dec } from '@bms/shared';
import type { OpenBillSummary } from '@/app/types';
import { ApiError, api, errorMessage, isDefinitiveRejection, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, CustomerProfile, DiningTable, KitchenStation, OpenBillLine, Product, QuoteLoyalty, SaleDetail, TillOptionGroup, TillOptions } from '@/app/types';
import CustomerPicker, { type PickedCustomer } from '@/components/CustomerPicker.vue';
import { online } from '@/app/connectivity';
import { snapshot, snapshotAge, type OfflineProduct } from './offline/snapshot';
import { priceOffline } from './offline/price';
import { enqueue, isLiveSale, nextOfflineRef, pending, pendingLabel, recentSales, rememberSale, syncPending, syncing, type OfflineReceipt } from './offline/queue';
import OfflineReceiptPanel from './offline/OfflineReceiptPanel.vue';
import DeviceSalesModal from './offline/DeviceSalesModal.vue';
import { useQueryClient } from '@tanstack/vue-query';
import ReceiptPanel from './ReceiptPanel.vue';
import OptionPicker from './OptionPicker.vue';
import { optionLabel } from './option-label';
import { useOpenBill, type BillTarget } from './tables/useOpenBill';
import TablesPane from './tables/TablesPane.vue';
import BillTargetModal from './tables/BillTargetModal.vue';
import PayPartModal from './tables/PayPartModal.vue';
import { usePrinters } from '../hardware/printers';
import OpenDrawerModal from '../hardware/OpenDrawerModal.vue';
import { openDisplayChannel, openDisplayWindow, type DisplayMessage } from '../hardware/customer-display';
import { readWeight } from '../hardware/scale';
import { soldByWeight, weightIn } from '../hardware/scale-parse';
import { createScanCatcher } from '../hardware/scan-catcher';
import { findByCode, matchesCode } from '../hardware/find-by-code';
import { cameraSupported } from '../hardware/camera-scan';
import CameraScanModal from '../hardware/CameraScanModal.vue';

/** A manual discount is typed as an amount or a percentage; `discountAmount` holds whichever the mode says. */
type DiscountMode = 'amount' | 'percent';
/** One cart line: a product with the same options and note (a different choice is another line). */
interface CartLine { key: string; product: Product; quantity: string; discountAmount: string; discountMode: DiscountMode; options: string[]; note: string }
interface QuoteLine { productId: string; kind?: 'item' | 'service_charge'; gross: string; taxAmount: string; lineTotal: string; promotionId?: string | null; promotionName?: string | null; promotionDiscount?: string; manualDiscount?: string }
interface Quote { subtotal: string; discountTotal: string; taxTotal: string; total: string; lines: QuoteLine[]; secondCurrency?: string | null; secondRate?: string | null; totalInSecond?: string | null; loyalty?: QuoteLoyalty | null; serviceCharge?: { percent: string; amount: string } | null }
interface TodayRate { base: string; second: string | null; from: string | null; to: string | null; rate: string | null; rateDate: string | null; isToday: boolean; today: string; canSet: boolean }

const session = useSession();
const router = useRouter();
const route = useRoute();
const toast = useToast();
const confirm = useConfirm();
const qc = useQueryClient();
const currency = computed(() => session.currency);
const canDiscount = computed(() => session.can('sales.discount'));
const cartEl = ref<HTMLElement | null>(null);

// Catalog
const search = ref('');
const categoryId = ref<string | null>(null);
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const catalogQuery = computed(() => ({ search: search.value, categoryId: categoryId.value, pageSize: 60, includeVariantParents: false, forSale: 'true', status: 'active', sort: 'name', order: 'asc' }));
// Offline selling (Advanced POS): without a connection the till sells from the catalogue saved on this device.
const offlineAllowed = computed(() => session.hasFeature('pos_advanced.offline'));
const offline = computed(() => !online.value && offlineAllowed.value && !!snapshot.value);
const catalog = useApiQuery(computed(() => ['products', 'pos', catalogQuery.value]), () => api.get<Paged<Product>>('/products', catalogQuery.value), { keepPrevious: true, enabled: () => !offline.value });
/** Units of each product in sales still waiting on this device (taken off the saved stock figure). */
const waitingQty = computed(() => {
  const m = new Map<string, number>();
  for (const q of pending.value.filter(isLiveSale)) for (const l of (q.body.lines as { productId: string; quantity: string }[]) ?? []) m.set(l.productId, (m.get(l.productId) ?? 0) + Number(l.quantity));
  return m;
});
const asProduct = (p: OfflineProduct): Product => ({
  id: p.id, name: p.name, sku: p.sku, barcode: p.barcode, description: null, productType: p.productType, sellingPrice: p.sellingPrice, currency: p.currency,
  trackInventory: p.trackInventory, minStock: p.minStock, status: 'active', parentId: p.parentId, hasVariants: false, variantAttributes: null,
  categoryId: p.categoryId, unitId: null, taxCodeId: p.taxCodeId, onHand: String(Number(p.onHand) - (waitingQty.value.get(p.id) ?? 0)),
});
const offlineCatalog = computed(() => {
  if (!offline.value || !snapshot.value) return [];
  const cats = snapshot.value.categories;
  const within = new Set<string>();
  if (categoryId.value) {
    within.add(categoryId.value);
    for (let grew = true; grew; ) {
      grew = false;
      for (const c of cats) {
        if (c.parentId && within.has(c.parentId) && !within.has(c.id)) {
          within.add(c.id);
          grew = true;
        }
      }
    }
  }
  const q = search.value.trim().toLowerCase();
  return snapshot.value.products
    .filter((p) => (!categoryId.value || (p.categoryId && within.has(p.categoryId))) && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || p.barcode === q))
    .slice(0, 60)
    .map(asProduct);
});
const products = computed(() => (offline.value ? offlineCatalog.value : catalog.data.value?.data));
const catalogLoading = computed(() => !offline.value && catalog.isLoading.value);
const topCategories = computed(() => (offline.value ? (snapshot.value?.categories ?? []) : (categories.data.value ?? [])).filter((c) => !c.parentId && c.active));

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

// Customer: a saved customer profile (CRM), found by name or phone; otherwise just a name on the receipt.
const hasCustomers = computed(() => session.hasFeature('crm.customers') && session.can('customers.view'));
const loyaltyOn = computed(() => session.hasFeature('crm.loyalty'));
const customer = ref<PickedCustomer | null>(null);
const customerId = computed(() => customer.value?.id ?? '');
const customerName = ref('');
/** "Use points": the quote uses as many as the sale allows; the sale then asks for exactly that many. */
const usePoints = ref(false);
watch(customerId, () => (usePoints.value = false));
// "New sale" from a customer's profile opens the till with them chosen.
if (typeof route.query.customerId === 'string' && hasCustomers.value) {
  api.get<{ data: CustomerProfile }>(`/customers/${route.query.customerId}`).then(({ data: { customer: c } }) => {
    if (!customer.value) customer.value = { id: c.id, name: c.name, phone: c.phone, loyaltyPoints: c.loyaltyPoints };
  }, () => undefined);
}
// Item options (Advanced POS): Size, Sugar, Toppings… chosen per item; offline from the saved catalogue.
const optionsOn = computed(() => session.hasFeature('pos_advanced.options'));
const tillOptionsQ = useApiQuery(['option-groups', 'till'], () => api.get<{ data: TillOptions }>('/option-groups/till').then((r) => r.data), { enabled: () => optionsOn.value && !offline.value });
const tillOptions = computed<TillOptions | null>(() => {
  if (!optionsOn.value) return null;
  const s = snapshot.value;
  if (offline.value && s) return { groups: s.optionGroups ?? [], byProduct: Object.fromEntries(s.products.filter((p) => p.optionGroupIds?.length).map((p) => [p.id, p.optionGroupIds!])) };
  return tillOptionsQ.data.value ?? null;
});
const optionById = computed(() => new Map((tillOptions.value?.groups ?? []).flatMap((g) => g.options.map((o) => [o.id, { ...o, label: optionLabel(g.name, o.name) }] as const))));
function groupsFor(productId: string): TillOptionGroup[] {
  const t = tillOptions.value;
  if (!t) return [];
  const byId = new Map(t.groups.map((g) => [g.id, g]));
  return (t.byProduct[productId] ?? []).map((id) => byId.get(id)).filter((g): g is TillOptionGroup => !!g);
}
const optionsExtra = (l: CartLine) => l.options.reduce((s, id) => s.plus(optionById.value.get(id)?.priceDelta ?? 0), dec(0));
const optionsLabel = (l: CartLine) => l.options.map((id) => optionById.value.get(id)?.label).filter(Boolean).join(' · ');
const lineKey = (productId: string, options: string[], note: string) => `${productId}|${[...options].sort().join(',')}|${note}`;

const available = (p: Product) => (p.trackInventory && p.productType === 'stock' ? Number(p.onHand ?? 0) : Infinity);
/** Quantity of a product already in the sale, all its lines together (shown on its tile). */
const productQty = (id: string) => cart.value.filter((l) => l.product.id === id).reduce((s, l) => s + Number(l.quantity), 0);
const inCart = (p: Product) => productQty(p.id);
function addLine(p: Product, options: string[], note: string) {
  if (productQty(p.id) + 1 > available(p) && !session.context?.settings.allowNegativeStock) return toast.warning('Not enough stock', `${p.name}: ${formatQuantity(p.onHand)} available`);
  const key = lineKey(p.id, options, note);
  const line = cart.value.find((l) => l.key === key);
  // Sold by weight with a scale here: what is on the scale is the quantity (another bag adds its weight).
  const weighed = scaleOn.value && soldByWeight(p.unitCode);
  if (line) {
    if (weighed) return void weigh(line, true);
    line.quantity = String(Number(line.quantity) + 1);
  } else {
    cart.value.push({ key, product: p, quantity: '1', discountAmount: '', discountMode: 'amount', options, note });
    if (weighed) void weigh(cart.value[cart.value.length - 1]!);
  }
}
/** A product with options opens the picker; a scan adds it with its default choices when they suffice. */
async function addProduct(p: Product, viaScan = false) {
  // A tap before the till's options have loaded waits for them, so the item doesn't go in without its choices.
  if (optionsOn.value && !offline.value && !tillOptions.value) {
    const r = await tillOptionsQ.refetch();
    if (!r.data) return toast.warning('Item options did not load', 'Check the connection and tap the item again.');
  }
  const groups = groupsFor(p.id);
  if (!groups.length) return addLine(p, [], '');
  const defaults = groups.flatMap((g) => g.options.filter((o) => o.isDefault).map((o) => o.id));
  const enough = groups.every((g) => g.options.filter((o) => defaults.includes(o.id)).length >= g.minSelect);
  if (viaScan && enough) return addLine(p, defaults, '');
  picker.value = { product: p, line: null };
}
const picker = ref<{ product: Product; line: CartLine | null } | null>(null);
const pickerGroups = computed(() => (picker.value ? groupsFor(picker.value.product.id) : []));
function onPicked(choice: { options: string[]; note: string }) {
  const { product, line } = picker.value!;
  if (!line) return addLine(product, choice.options, choice.note);
  const key = lineKey(product.id, choice.options, choice.note);
  const same = cart.value.find((l) => l !== line && l.key === key);
  if (same) {
    same.quantity = String(Number(same.quantity) + Number(line.quantity));
    cart.value = cart.value.filter((l) => l !== line);
  } else Object.assign(line, { key, options: choice.options, note: choice.note });
}
/** Take the whole product out of the cart (customer changed their mind), whatever the quantity. */
function removeLine(line: CartLine) {
  cart.value = cart.value.filter((l) => l !== line);
}
function setQty(line: CartLine, qty: number) {
  if (qty <= 0) return void (cart.value = cart.value.filter((l) => l !== line));
  if (productQty(line.product.id) - Number(line.quantity) + qty > available(line.product) && !session.context?.settings.allowNegativeStock) return toast.warning('Not enough stock', `${formatQuantity(line.product.onHand)} available`);
  line.quantity = String(qty);
}
/**
 * A barcode or SKU, from a scanner, the camera or typed with Enter: the product goes into the sale. A scan
 * that matches nothing says so; typed text that matches nothing stays a search.
 */
async function addByCode(code: string, scanned: boolean) {
  const q = code.trim();
  if (!q) return false;
  let found: Product | null;
  try {
    found = offline.value
      ? ((snapshot.value?.products ?? []).filter((p) => matchesCode(p, q)).map(asProduct)[0] ?? null)
      : await findByCode(q, { includeVariantParents: false, forSale: 'true', status: 'active' });
  } catch (e) {
    if (scanned) toast.error('Item not added', errorMessage(e));
    return false;
  }
  if (found) {
    void addProduct(found, true);
    return true;
  }
  if (scanned) toast.warning('No product with this barcode', `${q}. Add it to the product, or check the item is for sale.`);
  return false;
}
// Enter in the search box (a SKU typed in, or a scanner when its burst is too slow to be caught as a scan).
async function onSearchEnter(e: KeyboardEvent) {
  const box = e.target as HTMLInputElement;
  if (await addByCode(box.value, false)) search.value = '';
}
// A scanner anywhere on the page (the cursor in a quantity, or nowhere): not while a dialog is open.
const stopScan = createScanCatcher(window, {
  onScan: (code) => void addByCode(code, true),
  enabled: () => !document.querySelector('[role="dialog"][aria-modal="true"]'),
});
onBeforeUnmount(stopScan);
const camera = cameraSupported();
const cameraOpen = ref(false);
// An item whose options must be chosen opens its picker: the camera steps aside for it.
watch(() => picker.value, (p) => p && (cameraOpen.value = false));

/**
 * Unit price in the sale currency (B4: a $2.50 item in a riel shop costs 10,250 ៛ at 4,100), converted with
 * the saved rate in its own direction like the server. Null while no rate is known.
 */
function unitOf(p: Product): string | null {
  if (p.currency === currency.value) return p.sellingPrice;
  const f = fx.value;
  if (!f?.rate || !f.from) return null;
  const v = f.from === p.currency ? mul(p.sellingPrice, f.rate) : dec(p.sellingPrice).div(f.rate);
  return toMoney(round(v, currencyDecimals(currency.value)));
}
const unitOrList = (p: Product) => unitOf(p) ?? p.sellingPrice;
/** A cart line's unit price: the product's price plus its options' (estimate until the quote answers). */
const lineUnit = (l: CartLine) => toMoney(dec(unitOrList(l.product)).plus(optionsExtra(l)));

/** Local estimate while the server quote (the source of truth, incl. promotions and tax) is on its way. */
const manualOf = (l: CartLine) => (l.discountMode === 'percent' ? mul(mul(l.quantity, lineUnit(l)), dec(l.discountAmount || 0).div(100)) : dec(l.discountAmount || 0));
const estimate = computed(() => {
  const gross = cart.value.reduce((s, l) => add(s, mul(l.quantity, lineUnit(l))), dec(0));
  const afterLines = cart.value.reduce((s, l) => s.minus(manualOf(l)), gross);
  const order = orderDiscountMode.value === 'percent' ? afterLines.times(dec(orderDiscount.value || 0).div(100)) : dec(orderDiscount.value || 0);
  const disc = gross.minus(afterLines).plus(order);
  return { subtotal: toMoney(gross), discountTotal: toMoney(disc), taxTotal: '0', total: toMoney(sub(gross, disc)), lines: [] as QuoteLine[] };
});
const quoteBody = computed(() => ({
  lines: cart.value.map((l) => ({
    productId: l.product.id, quantity: l.quantity,
    ...(l.discountMode === 'percent' ? (l.discountAmount ? { discountPercent: l.discountAmount } : {}) : { discountAmount: l.discountAmount || '0' }),
    ...(l.options.length ? { options: l.options } : {}),
    ...(l.note ? { note: l.note } : {}),
  })),
  ...(orderDiscountMode.value === 'percent' ? (orderDiscount.value ? { orderDiscountPercent: orderDiscount.value } : {}) : { orderDiscount: orderDiscount.value || '0' }),
  ...(customerId.value ? { customerId: customerId.value } : customerName.value.trim() ? { customerName: customerName.value.trim() } : {}),
  ...(customerId.value && usePoints.value ? { redeemPoints: 100_000_000 } : {}),
}));
// Tables and open bills (Advanced POS): the bill being served is the cart, saved to the server as it changes.
const billing = useOpenBill<CartLine>({
  cart,
  withQuantity: (l, quantity) => ({ ...l, quantity: String(Number(quantity)) }),
  body: computed(() => quoteBody.value.lines),
  toLine: (l: OpenBillLine, product: Product) => ({
    key: lineKey(product.id, l.options, l.note ?? ''), product, quantity: String(Number(l.quantity)), options: l.options, note: l.note ?? '',
    discountMode: l.discountPercent !== null ? 'percent' : 'amount',
    discountAmount: l.discountPercent !== null ? l.discountPercent : Number(l.discountAmount) ? String(Number(l.discountAmount)) : '',
  }),
});
const bill = billing.bill;
const view = ref<'products' | 'tables'>('products');
/** The Tables view: with the add-on, or while bills opened before it ended are still open. */
const showTables = computed(() => !offline.value && (billing.tablesOn.value || !!billing.bills.data.value?.length));
const canOpenBills = computed(() => billing.tablesOn.value && online.value);
/**
 * Service charge (tables): added to bills, or to every sale, at the business's rate. A cashier who may give
 * discounts can take it off a sale; anyone can add it to a counter sale. Not offline.
 */
const scPercent = computed(() => (billing.tablesOn.value ? Number(session.context?.settings.serviceChargePercent ?? 0) : 0));
const scChoice = ref<boolean | null>(null);
const scByRule = computed(() => scPercent.value > 0 && (session.context?.settings.serviceChargeScope === 'all' || !!bill.value));
const scPart = computed<{ serviceCharge?: boolean }>(() =>
  offline.value || scPercent.value <= 0 ? {} : scChoice.value !== null ? { serviceCharge: scChoice.value } : bill.value ? { serviceCharge: true } : {},
);
watch(() => bill.value?.id, () => (scChoice.value = null));
/** Paying part of the bill (by item): the items chosen, priced by the server for the checkout. */
const part = ref<{ lineId: string; quantity: string }[] | null>(null);
const partBody = computed(() => (bill.value && part.value ? {
  lines: [], openOrder: { id: bill.value.id, version: bill.value.version, lines: part.value },
  ...(customerId.value ? { customerId: customerId.value } : customerName.value.trim() ? { customerName: customerName.value.trim() } : {}),
  ...(customerId.value && usePoints.value ? { redeemPoints: 100_000_000 } : {}),
  ...scPart.value,
} : null));
const partQuote = useApiQuery(computed(() => ['sales', 'quote', 'part', JSON.stringify(partBody.value)]), () => api.post<{ data: Quote }>('/sales/quote', partBody.value).then((r) => r.data), { enabled: () => !!partBody.value });
/** A bill is charged once its latest change is saved, and only online. */
const billBlocked = computed(() => !!bill.value && (offline.value || !online.value || billing.dirty.value || billing.saving.value || billing.saveFailed.value));

const debouncedBody = ref(quoteBody.value);
let qt: ReturnType<typeof setTimeout>;
watch(quoteBody, (b) => {
  clearTimeout(qt);
  qt = setTimeout(() => (debouncedBody.value = b), 200);
}, { deep: true });
const quoteRequest = computed(() => ({ ...debouncedBody.value, ...scPart.value }));
const quote = useApiQuery(computed(() => ['sales', 'quote', JSON.stringify(quoteRequest.value)]), () => api.post<{ data: Quote }>('/sales/quote', quoteRequest.value).then((r) => r.data), { enabled: () => debouncedBody.value.lines.length > 0 && !offline.value, keepPrevious: true });
/**
 * Points offline: the balance saved on this device, less points this till used on sales still waiting to be
 * sent (points earned offline count once the server has them).
 */
const offlinePoints = computed(() => {
  if (!customer.value || !snapshot.value?.loyalty || !loyaltyOn.value) return null;
  const id = customer.value.id;
  const used = pending.value.filter((q) => isLiveSale(q) && q.body.customerId === id).reduce((s, q) => s + Number(q.body.redeemPoints ?? 0), 0);
  return { balance: Math.max(0, customer.value.loyaltyPoints - used), redeem: usePoints.value ? 100_000_000 : 0 };
});
/** Offline: the same calculation as the server, on the device, from the saved catalogue. */
const offlineQuote = computed(() => {
  if (!offline.value || !snapshot.value || !cart.value.length) return null;
  const b = quoteBody.value as { lines: { productId: string; quantity: string; discountAmount?: string; discountPercent?: string; options?: string[] }[]; orderDiscount?: string; orderDiscountPercent?: string };
  try {
    return { quote: priceOffline(snapshot.value, b.lines, { orderDiscount: b.orderDiscount ?? '0', orderDiscountPercent: b.orderDiscountPercent }, offlinePoints.value), error: null };
  } catch (e) {
    return { quote: null, error: (e as Error).message };
  }
});
const quoteError = computed(() =>
  part.value ? (partQuote.isError.value ? errorMessage(partQuote.error.value) : null) : offline.value ? (offlineQuote.value?.error ?? null) : quote.isError.value ? errorMessage(quote.error.value) : null,
);
/**
 * The server quote answers the cart as it is now. `keepPrevious` shows the last quote while the next one
 * loads; that placeholder belongs to the previous cart and must not be charged.
 */
const cartQuoteFresh = computed(() =>
  offline.value ? !!offlineQuote.value?.quote : !!cart.value.length && !!quote.data.value && !quote.isPlaceholderData.value && JSON.stringify(debouncedBody.value) === JSON.stringify(quoteBody.value),
);
const quoteFresh = computed(() => (part.value ? !!partQuote.data.value && !partQuote.isFetching.value : cartQuoteFresh.value));
const emptyQuote: Quote = { subtotal: '0', discountTotal: '0', taxTotal: '0', total: '0', lines: [] };
const totals = computed<Quote>(() =>
  part.value ? (partQuote.data.value ?? emptyQuote) : offline.value && offlineQuote.value?.quote ? offlineQuote.value.quote : cartQuoteFresh.value ? quote.data.value! : estimate.value,
);
/** The cart's own totals (the part being paid is only in the checkout). */
const cartTotals = computed<Quote>(() => (offline.value && offlineQuote.value?.quote ? offlineQuote.value.quote : cartQuoteFresh.value ? quote.data.value! : estimate.value));
/** Line amount after promotion and manual discount (before the order discount). */
function lineAmount(l: CartLine, i: number) {
  const q = cartQuoteFresh.value ? cartTotals.value.lines[i] : undefined;
  if (q) return sub(q.gross, add(q.promotionDiscount ?? 0, q.manualDiscount ?? 0)).toString();
  return sub(mul(l.quantity, lineUnit(l)), manualOf(l)).toString();
}
const promoOf = (i: number) => (cartQuoteFresh.value ? cartTotals.value.lines[i] : undefined);
const itemCount = computed(() => cart.value.reduce((s, l) => s + Number(l.quantity), 0));
/** Points for the chosen customer, from the latest quote (shown while the next one loads). */
const points = computed(() => (customerId.value && cart.value.length ? (offline.value ? (offlineQuote.value?.quote?.loyalty ?? null) : (quote.data.value?.loyalty ?? null)) : null));
watch(() => points.value?.balance, (b) => b !== undefined && !offline.value && customer.value && (customer.value.loyaltyPoints = b));
const pointsDiscount = computed(() => (quoteFresh.value ? (totals.value.loyalty?.redeemDiscount ?? '0') : '0'));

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

// Printers and cash drawer (Advanced POS): this device's receipt printer, drawer and kitchen stations.
const printers = usePrinters();
const drawerOpen = ref(false);
const canOpenDrawer = computed(() => printers.drawerReady.value && session.can('drawer.open'));
const kitchenStations = useApiQuery(['kitchen-stations'], () => api.get<{ data: KitchenStation[] }>('/kitchen-stations').then((r) => r.data), {
  enabled: () => printers.on.value && online.value,
});
/** Bills send their items to kitchen and bar printers. */
const kitchenOn = computed(() => printers.on.value && !!kitchenStations.data.value?.length);
/** "Ask": after a sale, Print receipt comes first (Enter prints and starts the next sale). */
const askPrint = computed(() => printers.receiptReady.value && printers.settings.value.autoPrint === 'ask');
// Customer display (Pro): a second window facing the customer shows the cart, the total and the change.
const displayOn = computed(() => printers.on.value);
const business = computed(() => session.organization?.name ?? '');
const paidShown = ref<DisplayMessage | null>(null);
const display = openDisplayChannel(session.organizationId ?? 'none', (m) => m.kind === 'hello' && displayOn.value && display.post(displayState()));
function displayState(): DisplayMessage {
  if (!cart.value.length) return paidShown.value ?? { kind: 'idle', business: business.value };
  const t = cartTotals.value;
  return {
    kind: 'cart', business: business.value, currency: currency.value, customerName: customer.value?.name ?? (customerName.value.trim() || null),
    lines: t.lines.map((l, i) => ({ name: cart.value[i]?.product.name ?? 'Service charge', detail: cart.value[i] ? optionsLabel(cart.value[i]!) : '', quantity: cart.value[i]?.quantity ?? '1', lineTotal: l.lineTotal })),
    discountTotal: t.discountTotal, taxTotal: t.taxTotal, total: t.total, totalInSecond: totalInSecond.value, secondCurrency: second.value,
  };
}
watch(() => (displayOn.value ? JSON.stringify(displayState()) : ''), (v) => v && display.post(JSON.parse(v) as DisplayMessage));
watch(() => cart.value.length, (n) => n && (paidShown.value = null));
/** The display thanks the customer and shows their change until the next sale starts. */
function showPaid(payments: { amount: string; currency: string }[]) {
  if (!displayOn.value) return;
  paidShown.value = { kind: 'paid', business: business.value, currency: currency.value, total: totals.value.total, paid: payments.map((p) => ({ amount: p.amount, currency: p.currency })), change: method.value === 'cash' ? changePreview.value : [] };
}
onBeforeUnmount(() => display.close());

// Scale (Pro): items sold by weight are weighed as they are added, or again with Weigh.
const scaleOn = computed(() => printers.on.value && !!printers.settings.value.scale);
const weighing = ref<string | null>(null);
async function weigh(line: CartLine, add = false) {
  const setup = printers.settings.value.scale;
  if (!setup || weighing.value) return;
  weighing.value = line.key;
  try {
    const w = await readWeight(setup);
    const q = weightIn(line.product.unitCode, w.grams);
    if (q && Number(q) > 0) line.quantity = add ? String(Math.round((Number(line.quantity) + Number(q)) * 1000) / 1000) : q;
    else toast.warning('Nothing on the scale', 'Put the item on the scale and press Weigh.');
  } catch (e) {
    toast.error('Not weighed', errorMessage(e));
  } finally {
    weighing.value = null;
  }
}
const weighable = (l: CartLine) => scaleOn.value && soldByWeight(l.product.unitCode);

/** After a sale: print the receipt if this device always does, and open the drawer for cash. */
function afterSale(print: (drawer: boolean) => Promise<boolean>, cash: boolean) {
  if (!printers.receiptReady.value) return;
  if (printers.settings.value.autoPrint === 'always') void print(cash);
  else if (cash) void printers.openDrawer();
}

// Two cash currencies (Plan B): the day's rate, quoted dollar first ("1 USD = 4,100 ៛").
const todayRate = useApiQuery(['exchange-rates', 'today'], () => api.get<{ data: TodayRate }>('/exchange-rates/today').then((r) => r.data));
/** Offline after a reload, the rate comes from the saved catalogue (dollar first, as the server quotes it). */
const fx = computed<TodayRate | undefined>(() => {
  if (todayRate.data.value) return todayRate.data.value;
  const s = snapshot.value;
  if (!s?.second.currency) return undefined;
  const usdFirst = s.second.currency === 'USD';
  return {
    base: s.currency, second: s.second.currency, from: usdFirst ? 'USD' : s.currency, to: usdFirst ? s.currency : s.second.currency,
    rate: usdFirst ? s.second.rate : s.second.perBase, rateDate: s.second.rateDate, isToday: s.second.rateDate === s.businessDate, today: s.businessDate, canSet: false,
  };
});
const second = computed(() => (fx.value?.rate ? fx.value.second : null));
/** Units of the other currency per 1 base unit, and the reverse, from the saved rate. */
const perBase = computed(() => (fx.value?.rate ? (fx.value.from === currency.value ? dec(fx.value.rate) : dec(1).div(fx.value.rate)) : null));
const toBaseRate = computed(() => (fx.value?.rate ? (fx.value.from === currency.value ? dec(1).div(fx.value.rate) : dec(fx.value.rate)) : null));
const rateLabel = computed(() => (fx.value?.rate && fx.value.from && fx.value.to ? `1 ${fx.value.from} = ${formatMoney(fx.value.rate, fx.value.to)}` : ''));
const totalInSecond = computed(() => {
  if (quoteFresh.value && totals.value.totalInSecond) return totals.value.totalInSecond;
  return second.value && perBase.value ? roundCashUp(round(mul(totals.value.total, perBase.value), currencyDecimals(second.value)), second.value) : null;
});
const rateOpen = ref(false);
const rateInput = ref('');
const savingRate = ref(false);
function openRate() {
  rateInput.value = fx.value?.rate ? String(Number(fx.value.rate)) : '';
  rateOpen.value = true;
}
async function saveRate() {
  if (!fx.value?.from || !fx.value.to) return;
  savingRate.value = true;
  try {
    await api.post('/exchange-rates', { fromCurrency: fx.value.from, toCurrency: fx.value.to, rate: rateInput.value, rateDate: fx.value.today });
    await qc.invalidateQueries({ queryKey: [session.organizationId, 'exchange-rates'] });
    qc.invalidateQueries({ queryKey: [session.organizationId, 'sales', 'quote'] });
    rateOpen.value = false;
    toast.success("Today's rate saved", `1 ${fx.value.from} = ${formatMoney(rateInput.value, fx.value.to)}`);
  } catch (e) {
    toast.error('Rate not saved', errorMessage(e));
  } finally {
    savingRate.value = false;
  }
}

// Tips (tables, when switched on): paid on top of the total, owed to staff. Not on credit, not offline.
const tip = ref('');
const tipsOn = computed(() => billing.tablesOn.value && !!session.context?.settings.tipsEnabled && !offline.value);
const tipNow = computed(() => (tipsOn.value && method.value !== 'credit' && Number(tip.value) > 0 ? toMoney(tip.value) : '0'));
/** What the customers pay in all: the total and the tip. */
const due = computed(() => add(totals.value.total, tipNow.value));

// Split evenly: guest by guest, each paying their share by any method; the sale is completed with every payment.
interface Tender { method: string; amount: string; currency: string; reference?: string | null }
const split = ref<{ guests: number; done: number; tenders: Tender[]; applied: string } | null>(null);
const lastGuest = computed(() => !split.value || split.value.done >= split.value.guests - 1);
/** This guest's share: what is left over the guests left, in cash steps; the last guest pays the rest. */
const share = computed(() => {
  const s = split.value;
  if (!s) return due.value;
  const left = sub(due.value, s.applied);
  return lastGuest.value ? left : dec(roundCash(left.div(s.guests - s.done), currency.value));
});
/** What this payment covers: the whole amount, or this guest's share. */
const target = computed(() => (split.value ? share.value : due.value));
function startSplit() {
  split.value = { guests: 2, done: 0, tenders: [], applied: '0' };
  if (method.value === 'credit') method.value = 'cash';
}
function nextGuest() {
  const s = split.value;
  if (!s || cashShort.value) return;
  s.tenders.push(...buildPayments());
  s.applied = add(s.applied, target.value).toFixed(4);
  s.done += 1;
  method.value = 'cash';
  cashBase.value = '';
  cashUsd.value = '';
  reference.value = '';
}
/** One payment per method and currency (the server takes at most ten). */
function mergeTenders(list: Tender[]) {
  const m = new Map<string, Tender>();
  for (const t of list) {
    const key = `${t.method}:${t.currency}`;
    const prev = m.get(key);
    if (!prev) m.set(key, { ...t });
    else m.set(key, { ...prev, amount: add(prev.amount, t.amount).toFixed(4), reference: [prev.reference, t.reference].filter(Boolean).join(', ') || null });
  }
  return [...m.values()];
}
async function closeCheckout() {
  if (split.value?.done) {
    const r = await confirm({ title: 'Stop splitting the bill?', message: `${split.value.done} guest${split.value.done === 1 ? ' has' : 's have'} already paid at the till. Their payments are not saved until the last guest pays.`, confirmLabel: 'Stop', tone: 'danger' });
    if (!r.confirmed) return;
  }
  checkoutOpen.value = false;
}
const targetInSecond = computed(() => {
  if (!split.value && !Number(tipNow.value)) return totalInSecond.value;
  return second.value && perBase.value ? roundCashUp(round(mul(target.value, perBase.value), currencyDecimals(second.value)), second.value) : null;
});

const cashSecond = computed({ get: () => cashUsd.value, set: (v: string) => (cashUsd.value = v) });
const baseDecimals = computed(() => currencyDecimals(currency.value));
const tendered = computed(() =>
  method.value === 'cash' ? add(cashBase.value || 0, toBaseRate.value && second.value ? round(mul(cashSecond.value || 0, toBaseRate.value), baseDecimals.value) : 0) : target.value,
);
const change = computed(() => (gt(tendered.value, target.value) ? sub(tendered.value, target.value) : dec(0)));
const short = computed(() => sub(target.value, tendered.value).gt(0));
/** Cash typed in that does not cover the amount (nothing typed means the exact amount). */
const cashShort = computed(() => method.value === 'cash' && short.value && !!(cashBase.value || cashUsd.value));
const notesOf = (c: string) => (c === 'KHR' ? [1000, 5000, 10000, 20000, 50000, 100000] : c === 'VND' ? [10000, 50000, 100000, 200000, 500000] : [1, 5, 10, 20, 50, 100]);
function quickFor(total: string, c: string) {
  const t = Number(total);
  const rounded = notesOf(c).map((n) => Math.ceil(t / n) * n).filter((v, i, a) => v >= t && a.indexOf(v) === i);
  return [t, ...rounded.filter((v) => v !== t)].slice(0, 4);
}
const quickCash = computed(() => quickFor(target.value.toString(), currency.value));
const quickSecond = computed(() => (second.value && targetInSecond.value ? quickFor(targetInSecond.value, second.value).slice(0, 3) : []));

/** How change is handed back: riel by default where riel is used; the cashier can switch. */
type ChangeIn = string;
const changeIn = ref<ChangeIn>('');
const nameOf: Record<string, string> = { KHR: 'Riel', USD: 'Dollars', VND: 'Dong' };
const changeOptions = computed(() => {
  if (!second.value) return [];
  const pair = [currency.value, second.value];
  const major = pair.find((c) => currencyDecimals(c) > 0);
  const minor = pair.find((c) => c !== major);
  const opts = [minor, major].filter((c): c is string => !!c).map((c) => ({ value: c, label: `${CURRENCIES[c]?.symbol ?? c} ${nameOf[c] ?? c}` }));
  if (major && minor) opts.splice(1, 0, { value: 'split', label: `${CURRENCIES[major]?.symbol} + ${CURRENCIES[minor]?.symbol}` });
  return opts;
});
const defaultChangeIn = computed(() => (currency.value === 'KHR' || second.value === 'KHR' ? 'KHR' : currency.value));
/** Preview of the change to hand back (the server decides; this mirrors its rule). */
const changePreview = computed(() => {
  const due = change.value;
  if (!due.gt(0)) return [] as { currency: string; amount: string }[];
  const target = changeIn.value || defaultChangeIn.value;
  const conv = (amountBase: ReturnType<typeof dec>, c: string) => (c === currency.value ? amountBase : perBase.value ? amountBase.times(perBase.value) : amountBase);
  const back = (amount: ReturnType<typeof dec>, c: string) => (c === currency.value ? amount : toBaseRate.value ? round(amount.times(toBaseRate.value), baseDecimals.value) : amount);
  if (target === 'split' && second.value) {
    const major = [currency.value, second.value].find((c) => currencyDecimals(c) > 0)!;
    const minor = major === currency.value ? second.value : currency.value;
    const whole = round(conv(due, major), currencyDecimals(major) + 2).round(0, 0);
    const rest = due.minus(back(whole, major));
    return [{ currency: major, amount: whole.toString() }, { currency: minor, amount: roundCash(conv(rest.lt(0) ? dec(0) : rest, minor), minor) }].filter((x) => gt(x.amount, 0));
  }
  return [{ currency: target, amount: roundCash(round(conv(due, target), currencyDecimals(target) + 2), target) }].filter((x) => gt(x.amount, 0));
});
const methods = computed<{ key: Method; label: string; icon: typeof Banknote }[]>(() => [
  { key: 'cash', label: 'Cash', icon: Banknote },
  { key: 'card', label: 'Card', icon: CreditCard },
  { key: 'bank_transfer', label: 'Transfer', icon: Landmark },
  { key: 'qr', label: 'KHQR', icon: QrCode },
  // Selling on account needs a customer (offline too: the sale adds to their balance when it is sent).
  ...(customerId.value && session.hasFeature('finance.receivables') ? [{ key: 'credit' as const, label: 'Pay later', icon: Clock }] : []),
]);
function openCheckout() {
  method.value = 'cash';
  cashBase.value = '';
  cashUsd.value = '';
  changeIn.value = '';
  reference.value = '';
  tip.value = '';
  split.value = null;
  idempotencyKey.value = crypto.randomUUID();
  checkoutOpen.value = true;
}
/** Print the offline receipt from the dialog (the server's printable receipt needs the sale to have synced). */
function printOffline() {
  if (printers.receiptReady.value && completedOffline.value) {
    void printers.printOfflineReceipt(completedOffline.value);
    if (askPrint.value) completedOffline.value = null;
    return;
  }
  const el = document.querySelector('.offline-receipt');
  const w = window.open('', '_blank', 'noopener=no,width=420,height=640');
  if (!el || !w) return;
  w.document.write(`<!doctype html><title>${completedOffline.value?.ref ?? 'Receipt'}</title><style>body{font:12.5px/1.5 ui-monospace,monospace;margin:16px}table{width:100%;border-collapse:collapse}td{vertical-align:top}.amt{text-align:right}dl{display:grid;grid-template-columns:1fr auto;margin:8px 0}dd{margin:0;text-align:right}.muted{color:#555}</style>${el.outerHTML}`);
  w.document.close();
  w.focus();
  w.print();
}
function printReceipt(id: string) {
  if (printers.receiptReady.value) {
    void printers.printReceipt(id);
    if (askPrint.value) completed.value = null;
    return;
  }
  window.open(`/sales/${id}/receipt?print=1`, '_blank', 'noopener');
}
function resetSale() {
  part.value = null;
  cart.value = [];
  orderDiscount.value = '';
  orderDiscountMode.value = 'amount';
  note.value = '';
  customer.value = null;
  customerName.value = '';
  usePoints.value = false;
  scChoice.value = null;
}
function buildPayments(): Tender[] {
  const amount = target.value.toFixed(4);
  return method.value === 'cash'
    ? [
        ...(Number(cashBase.value) > 0 || !Number(cashSecond.value) ? [{ method: 'cash', amount: cashBase.value || amount, currency: currency.value }] : []),
        ...(Number(cashSecond.value) > 0 && second.value ? [{ method: 'cash', amount: cashSecond.value, currency: second.value }] : []),
      ]
    : method.value === 'credit'
      ? [{ method: 'credit', amount, currency: currency.value }]
      : [{ method: method.value, amount, currency: currency.value, reference: reference.value || null }];
}
/** Charge: the whole bill (saved first), or a counter sale. */
async function charge() {
  if (bill.value && !(await billing.flush())) return;
  part.value = null;
  openCheckout();
}
watch(checkoutOpen, (o) => !o && !submitting.value && (part.value = null));

// Bills: where they go (a table or a name), paying part of one, cancelling one.
type TargetMode = 'name' | 'keep' | 'move';
const targetMode = ref<TargetMode | null>(null);
const targetTitle = computed(() => (targetMode.value === 'move' ? `Move ${bill.value?.label ?? 'bill'}` : targetMode.value === 'keep' ? 'Keep as an open bill' : 'New bill with a name'));
const targetLabel = computed(() => (targetMode.value === 'move' ? 'Move' : 'Open bill'));
/** A counter sale in progress is lost when another bill is shown: ask first. */
async function leaveCounterSale() {
  if (bill.value || !cart.value.length) return true;
  const r = await confirm({ title: 'Discard the current sale?', message: 'The items in the cart are not on a bill. Keep them with "Keep as open bill" instead.', confirmLabel: 'Discard', tone: 'danger' });
  return r.confirmed;
}
async function showBill(id: string) {
  if (bill.value?.id === id) return void (view.value = 'products');
  if (bill.value && !(await billing.flush())) return;
  if (!(await leaveCounterSale())) return;
  resetSale();
  if (await billing.load(id)) view.value = 'products';
}
/** A free table: the items rung up at the counter go on it; otherwise a new, empty bill. */
async function openTable(t: DiningTable) {
  if (bill.value && !(await billing.flush())) return;
  const withCart = !bill.value && cart.value.length > 0;
  if (bill.value) billing.exit();
  if (await billing.open({ tableId: t.id, name: null }, withCart)) view.value = 'products';
}
async function onTarget(target: BillTarget) {
  const mode = targetMode.value;
  const done = mode === 'move' ? await billing.move(target) : await billing.open(target, mode === 'keep');
  if (done) {
    targetMode.value = null;
    if (mode !== 'move') view.value = 'products';
  }
}
async function newNamedBill() {
  if (bill.value && !(await billing.flush())) return;
  if (!(await leaveCounterSale())) return;
  if (bill.value) billing.exit();
  else resetSale();
  targetMode.value = 'name';
}
const payPartOpen = ref(false);
const partLines = computed(() => {
  const b = bill.value;
  if (!b) return [];
  const names = new Map(b.products.map((p) => [p.id, p.name]));
  return b.lines.map((l, i) => ({ id: l.id, name: names.get(l.productId) ?? 'Item', detail: [cart.value[i] ? optionsLabel(cart.value[i]!) : '', l.note ? `“${l.note}”` : ''].filter(Boolean).join(' · '), quantity: l.quantity }));
});
async function startPayPart() {
  if (!(await billing.flush())) return;
  payPartOpen.value = true;
}
function onPayPart(sel: { lineId: string; quantity: string }[]) {
  payPartOpen.value = false;
  openCheckout();
  part.value = sel;
}
// Merge: two parties become one; this bill's items move to the bill chosen.
const mergeOpen = ref(false);
const mergeInto = ref<string | null>(null);
const merging = ref(false);
const otherBills = computed<OpenBillSummary[]>(() => (billing.bills.data.value ?? []).filter((b) => b.id !== bill.value?.id));
async function startMerge() {
  if (!(await billing.flush())) return;
  await billing.refreshBills();
  mergeInto.value = null;
  mergeOpen.value = true;
}
async function doMerge() {
  const into = otherBills.value.find((b) => b.id === mergeInto.value);
  if (!into || merging.value) return;
  merging.value = true;
  try {
    if (await billing.merge(into)) mergeOpen.value = false;
  } finally {
    merging.value = false;
  }
}
const cancelOpen = ref(false);
const cancelReason = ref('');
async function startCancel() {
  if (!(await billing.flush())) return;
  cancelReason.value = '';
  cancelOpen.value = true;
}
async function doCancel() {
  if (await billing.cancel(cancelReason.value.trim())) {
    cancelOpen.value = false;
    resetSale();
  }
}
function closeBill() {
  void billing.flush().then(async (ok) => {
    if (!ok) return;
    // Leaving the bill sends what the kitchen has not had yet.
    if (kitchenOn.value && Number(bill.value?.unsentToKitchen ?? 0) && !(await billing.send({ quiet: true }))) return;
    billing.exit();
    resetSale();
    view.value = 'tables';
  });
}
const saveState = computed(() =>
  !online.value && billing.dirty.value ? 'Offline · saved when the connection returns' : billing.saveFailed.value ? 'Not saved' : billing.saving.value || billing.dirty.value ? 'Saving…' : 'Saved',
);

/** Offline receipt shown after a sale kept on this device. */
const completedOffline = ref<OfflineReceipt | null>(null);
/**
 * Keep the sale on this device until the server has it, under the checkout's Idempotency-Key: if the sale
 * did reach the server before the connection dropped, sending it again returns that sale, never a second one.
 */
async function saveOffline(payments: { method: string; amount: string; currency: string; reference?: string | null }[], unitPrices: string[], extra: Record<string, unknown>) {
  const t = totals.value;
  const ref = nextOfflineRef();
  const soldAt = new Date().toISOString();
  const { redeemPoints: _unused, ...body } = quoteBody.value as Record<string, unknown> & { lines: Record<string, unknown>[] };
  void _unused;
  // Points: exactly what the device (or the last server quote) applied. A customer added offline comes along.
  const redeemPoints = totals.value.loyalty?.redeemPoints ?? 0;
  const c = customer.value;
  const newCustomer = c?.isNew ? { newCustomer: { id: c.id, name: c.name, phone: c.phone } } : {};
  const receipt: OfflineReceipt = {
    ref, soldAt, cashierName: session.user?.name ?? '', customerName: customer.value?.name ?? (customerName.value.trim() || null), currency: currency.value,
    lines: t.lines.map((l, i) => ({
      name: cart.value[i]!.product.name, quantity: cart.value[i]!.quantity, unitPrice: unitPrices[i]!, lineTotal: l.lineTotal, discount: (l as { discountAmount?: string }).discountAmount ?? '0',
      promotionName: l.promotionName ?? null, options: optionsLabel(cart.value[i]!) || null, note: cart.value[i]!.note || null,
    })),
    subtotal: t.subtotal, discountTotal: t.discountTotal, taxTotal: t.taxTotal, total: t.total, totalInSecond: totalInSecond.value, secondCurrency: second.value,
    payments: payments.map((p) => ({ method: p.method, amount: p.amount, currency: p.currency })),
    change: method.value === 'cash' ? changePreview.value : [],
  };
  await enqueue({
    key: idempotencyKey.value, orgId: session.organizationId!, cashierId: session.user!.id, ref, soldAt, total: t.total, currency: currency.value, receipt,
    body: { ...body, ...newCustomer, ...(redeemPoints ? { redeemPoints } : {}), lines: body.lines.map((l, i) => ({ ...l, unitPrice: unitPrices[i] })), note: note.value || null, payments, ...extra, offline: { ref, soldAt, chargedTotal: t.total } },
  });
  completedOffline.value = receipt;
  showPaid(payments);
  afterSale((drawer) => printers.printOfflineReceipt(receipt, { drawer }), payments.some((p) => p.method === 'cash'));
  checkoutOpen.value = false;
  resetSale();
}
/** Kept on the device for today, so it can be voided or refunded if the connection drops. */
function remember(s: SaleDetail) {
  if (!offlineAllowed.value) return;
  return rememberSale({
    id: s.id, saleNo: s.saleNo, completedAt: s.completedAt, businessDate: s.businessDate, total: s.total, currency: s.currency, customerName: s.customerName ?? null,
    lines: s.lines.filter((l) => l.kind !== 'service_charge').map((l) => ({ id: l.id, name: l.productName, quantity: l.quantity, refunded: l.refundedQuantity, lineTotal: l.lineTotal })),
  });
}
const deviceSalesOpen = ref(false);
const canReturnOffline = computed(() => session.can(['sales.void', 'sales.refund']));
/** Customers added on this device while offline can be found again for the next sale. */
function onAddedOffline(c: PickedCustomer) {
  if (snapshot.value) snapshot.value.customers.push({ id: c.id, name: c.name, phone: c.phone, loyaltyPoints: 0, isNew: true });
}
async function complete() {
  // Payments are built from the total; only charge one the server (or, offline, the device) has confirmed for this cart.
  if (!quoteFresh.value || submitting.value) return;
  submitting.value = true;
  const payments = split.value ? mergeTenders([...split.value.tenders, ...buildPayments()]) : buildPayments();
  const cashTaken = payments.some((p) => p.method === 'cash');
  const extra = {
    ...(cashTaken && second.value ? { changeIn: changeIn.value || defaultChangeIn.value } : {}),
    ...(Number(tipNow.value) ? { tip: tipNow.value } : {}),
  };
  try {
    if (offline.value) return await saveOffline(payments, offlineQuote.value!.quote!.unitPrices, extra);
    // Points: exactly what the confirmed quote applied (the request asks for "as many as allowed").
    const redeemPoints = totals.value.loyalty?.redeemPoints ?? 0;
    // An open bill: the items come from the bill as saved (all, or the part chosen).
    const body = bill.value
      ? { ...(part.value ? partBody.value! : { ...quoteBody.value, ...scPart.value, lines: [], openOrder: { id: bill.value.id, version: bill.value.version } }) }
      : { ...quoteBody.value, ...scPart.value };
    const res = await api.post<{ data: SaleDetail }>('/sales', { ...body, redeemPoints, note: note.value || null, payments, ...extra }, { 'Idempotency-Key': idempotencyKey.value });
    completed.value = res.data;
    void remember(res.data);
    showPaid(payments);
    afterSale((drawer) => printers.printReceipt(res.data.id, { drawer }), payments.some((p) => p.method === 'cash'));
    checkoutOpen.value = false;
    const wasBill = !!bill.value;
    resetSale();
    if (wasBill) await billing.afterPayment();
    qc.invalidateQueries({ queryKey: [session.organizationId, 'products'] });
    qc.invalidateQueries({ queryKey: [session.organizationId, 'dashboard'] });
    qc.invalidateQueries({ queryKey: [session.organizationId, 'sales'] });
  } catch (e) {
    if (bill.value && (await billing.onConflict(e))) {
      checkoutOpen.value = false;
    } else if (isDefinitiveRejection(e)) {
      toast.error('Sale not completed', `${errorMessage(e)} — no stock was deducted.`);
    } else if (!bill.value && offlineAllowed.value && e instanceof ApiError && e.status === 0 && !totals.value.serviceCharge && !Number(tipNow.value)) {
      // The connection dropped while sending: keep the sale on this device (same key, so never twice).
      await saveOffline(payments, totals.value.lines.map((l) => (l as { unitPrice?: string }).unitPrice ?? '0'), extra);
      toast.warning('Connection lost', 'The sale is kept on this device and will be sent when the connection returns.');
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
      <div v-if="showTables" class="views" role="tablist" aria-label="Till view">
        <button type="button" role="tab" class="views__tab" :aria-selected="view === 'products'" :class="{ active: view === 'products' }" @click="view = 'products'"><LayoutGrid aria-hidden="true" />Products</button>
        <button type="button" role="tab" class="views__tab" :aria-selected="view === 'tables'" :class="{ active: view === 'tables' }" @click="view = 'tables'">
          <Utensils aria-hidden="true" />Tables<span v-if="billing.bills.data.value?.length" class="views__count tabular">{{ billing.bills.data.value.length }}</span>
        </button>
      </div>
      <TablesPane
        v-if="showTables && view === 'tables'"
        :tables="billing.tables.data.value ?? []"
        :bills="billing.bills.data.value ?? []"
        :loading="billing.bills.isLoading.value || (billing.tablesOn.value && billing.tables.isLoading.value)"
        :currency="currency"
        :active-id="bill?.id ?? null"
        :can-open="canOpenBills"
        :can-set-up="session.can('tables.manage')"
        @open="showBill"
        @open-table="openTable"
        @new-bill="newNamedBill"
      />
      <template v-else>
      <div class="pos__search">
        <UiSearchInput v-model="search" placeholder="Search products or scan a barcode" hotkey autofocus :debounce="150" @keydown.enter="onSearchEnter" />
        <UiButton v-if="camera" variant="secondary" icon-only :icon="ScanBarcode" label="Scan with the camera" @click="cameraOpen = true" />
      </div>
      <div class="chips" role="tablist" aria-label="Categories">
        <button type="button" class="chip" :class="{ active: !categoryId }" @click="categoryId = null">All</button>
        <button v-for="c in topCategories" :key="c.id" type="button" class="chip" :class="{ active: categoryId === c.id }" @click="categoryId = c.id">{{ c.name }}</button>
      </div>
      <div class="grid">
        <template v-if="catalogLoading"><UiSkeleton v-for="i in 12" :key="i" height="112px" /></template>
        <button
          v-for="p in products"
          :key="p.id"
          type="button"
          class="tile"
          :class="{ out: available(p) <= 0 && !session.context?.settings.allowNegativeStock, picked: inCart(p) > 0 }"
          @click="addProduct(p)"
        >
          <span v-if="inCart(p) > 0" :key="inCart(p)" class="tile__count tabular" :aria-label="`${formatQuantity(String(inCart(p)))} in cart`">{{ formatQuantity(String(inCart(p))) }}</span>
          <span class="tile__name">{{ p.name }}</span>
          <span class="tile__sku mono">{{ p.sku }}</span>
          <span v-if="p.currency !== currency && unitOf(p)" class="tile__alt tabular">≈ {{ formatMoney(unitOf(p)!, currency) }}</span>
          <span class="tile__foot">
            <strong class="tabular">{{ formatMoney(p.sellingPrice, p.currency) }}</strong>
            <span v-if="p.trackInventory && p.productType === 'stock'" class="tile__stock" :class="{ low: Number(p.minStock) > 0 && Number(p.onHand) <= Number(p.minStock), none: Number(p.onHand) <= 0 }">{{ formatQuantity(p.onHand) }}</span>
          </span>
        </button>
      </div>
      <UiEmptyState v-if="!catalogLoading && !products?.length" :icon="PackageSearch" title="No products found" :description="search ? 'Try another search.' : 'Add products to start selling.'" />
      </template>
    </section>

    <aside ref="cartEl" class="pos__cart">
      <header v-if="bill" class="cart__head cart__head--bill">
        <div class="bill-head">
          <h2><Receipt /> {{ bill.label }}</h2>
          <span class="bill-head__state" :class="{ bad: billing.saveFailed.value }" role="status">{{ saveState }}<template v-if="kitchenOn && Number(bill.unsentToKitchen) && !billing.dirty.value"> · {{ formatQuantity(bill.unsentToKitchen!) }} not sent to the kitchen</template><template v-if="Number(bill.paidSoFar)"> · {{ formatMoney(bill.paidSoFar, currency) }} paid</template></span>
        </div>
        <div class="bill-head__actions">
          <UiButton v-if="kitchenOn" size="sm" variant="ghost" icon-only :icon="ChefHat" label="Send to the kitchen" :disabled="!online || !cart.length" @click="billing.send()" />
          <UiButton v-if="canOpenBills" size="sm" variant="ghost" icon-only :icon="ArrowRightLeft" label="Move bill" @click="targetMode = 'move'" />
          <UiButton v-if="canOpenBills && otherBills.length" size="sm" variant="ghost" icon-only :icon="Merge" label="Merge with another bill" @click="startMerge" />
          <UiButton size="sm" variant="ghost" icon-only :icon="Ban" label="Cancel bill" :disabled="!online" @click="startCancel" />
          <UiButton size="sm" variant="ghost" icon-only :icon="X" label="Close bill (it stays open)" @click="closeBill" />
        </div>
      </header>
      <header v-else class="cart__head">
        <h2><ShoppingCart /> Current sale</h2>
        <div class="bill-head__actions">
          <UiButton v-if="displayOn" size="sm" variant="ghost" icon-only :icon="Monitor" label="Open the customer screen" @click="openDisplayWindow()" />
          <UiButton v-if="canOpenDrawer" size="sm" variant="ghost" icon-only :icon="Vault" label="Open the cash drawer" :disabled="!online" @click="drawerOpen = true" />
          <UiButton v-if="cart.length" size="sm" variant="ghost" :icon="X" @click="cart = []; orderDiscount = ''; orderDiscountMode = 'amount'">Clear</UiButton>
        </div>
      </header>
      <div v-if="!online || pending.length" class="sync" :class="{ off: !online, locked: pending.some((q) => q.locked) }" role="status">
        <CloudOff v-if="!online" aria-hidden="true" /><RefreshCw v-else aria-hidden="true" :class="{ spin: syncing }" />
        <span v-if="!online && offline">Offline · selling from the catalogue saved {{ snapshotAge !== null && snapshotAge < 1 ? 'just now' : `${snapshotAge} min ago` }}</span>
        <span v-else-if="!online && !offlineAllowed">Offline · selling needs a connection<template v-if="session.can(['subscription.view', 'subscription.manage'])">. The Pro plan keeps the till working offline.</template></span>
        <span v-else-if="!online">Offline · the catalogue has not been saved on this device yet</span>
        <span v-else-if="pending.some((q) => q.locked)">{{ pendingLabel(pending) }} cannot be sent until your plan is renewed</span>
        <span v-else>{{ syncing ? 'Sending' : 'Waiting to send' }} {{ pendingLabel(pending) }}</span>
        <strong v-if="!online && pending.length" class="sync__count tabular">{{ pending.length }} waiting</strong>
        <button v-if="offline && canReturnOffline && (pending.length || recentSales.length)" type="button" class="fx__set" @click="deviceSalesOpen = true">Sales on this device</button>
        <button v-if="online && pending.length && !syncing" type="button" class="fx__set" @click="syncPending()">Send now</button>
      </div>
      <div v-if="fx?.second" class="fx" :class="{ stale: !fx.isToday }">
        <ArrowLeftRight />
        <span v-if="fx.rate" class="tabular">{{ rateLabel }}<template v-if="!fx.isToday"> · from {{ fx.rateDate }}</template></span>
        <span v-else>No {{ fx.from }} rate yet{{ fx.canSet || !online ? '' : ' — ask a manager' }}</span>
        <button v-if="fx.canSet && online" type="button" class="fx__set" @click="openRate">{{ fx.isToday ? 'Change' : "Set today's rate" }}</button>
      </div>
      <div class="cart__lines">
        <AnimatePresence>
          <motion.div v-for="(l, i) in cart" :key="l.key" layout class="line" :initial="{ opacity: 0, x: 12 }" :animate="{ opacity: 1, x: 0 }" :exit="{ opacity: 0, x: -12, transition: { duration: 0.12 } }" :transition="{ duration: 0.18 }">
            <div class="line__info">
              <span class="cell-title">{{ l.product.name }}</span>
              <span v-if="l.options.length" class="line__opts">{{ optionsLabel(l) }}</span>
              <span v-if="l.note" class="line__note">“{{ l.note }}”</span>
              <span class="cell-sub tabular">{{ formatMoney(lineUnit(l), currency) }} each<template v-if="l.product.currency !== currency"> · {{ formatMoney(l.product.sellingPrice, l.product.currency) }}</template></span>
              <button v-if="optionsOn" type="button" class="line__edit" @click="picker = { product: l.product, line: l }">{{ groupsFor(l.product.id).length ? 'Change options' : l.note ? 'Edit note' : 'Add note' }}</button>
              <span v-if="promoOf(i)?.promotionId" class="promo"><BadgePercent /> {{ promoOf(i)!.promotionName }} <span class="tabular">−{{ formatMoney(promoOf(i)!.promotionDiscount!, currency) }}</span></span>
            </div>
            <strong class="line__total tabular">{{ formatMoney(lineAmount(l, i), currency) }}</strong>
            <div class="line__controls">
              <div class="line__qty">
                <button type="button" class="qty-btn" :aria-label="`Decrease ${l.product.name}`" :disabled="Number(l.quantity) <= 1" @click="setQty(l, Number(l.quantity) - 1)"><Minus /></button>
                <input class="qty-input tabular" :value="formatQuantity(l.quantity)" inputmode="decimal" :aria-label="`Quantity of ${l.product.name}`" @change="setQty(l, Number(($event.target as HTMLInputElement).value) || 0)" />
                <button type="button" class="qty-btn" :aria-label="`Increase ${l.product.name}`" @click="setQty(l, Number(l.quantity) + 1)"><Plus /></button>
                <span v-if="weighable(l)" class="unit-tag">{{ l.product.unitCode }}</span>
              </div>
              <UiButton v-if="weighable(l)" size="sm" variant="ghost" :icon="Scale" :loading="weighing === l.key" :aria-label="`Weigh ${l.product.name}`" @click="weigh(l)">Weigh</UiButton>
              <div v-if="canDiscount" class="line__disc">
                <button type="button" class="unit" :aria-label="`Discount in ${l.discountMode === 'percent' ? 'percent' : currency}; switch`" @click="toggleMode(l)">{{ l.discountMode === 'percent' ? '%' : symbol }}</button>
                <UiDecimalInput v-if="l.discountMode === 'percent'" v-model="l.discountAmount" suffix="%" aria-label="Line discount percent" placeholder="Discount" />
                <UiCurrencyInput v-else v-model="l.discountAmount" :currency="currency" aria-label="Line discount" placeholder="Discount" />
              </div>
              <button type="button" class="line__remove" :aria-label="`Remove ${l.product.name}`" @click="removeLine(l)"><Trash2 /></button>
            </div>
          </motion.div>
        </AnimatePresence>
        <UiEmptyState v-if="!cart.length" :icon="ShoppingCart" title="Cart is empty" description="Tap a product or scan a barcode to add it." compact />
      </div>
      <footer class="cart__foot">
        <CustomerPicker v-if="hasCustomers" v-model="customer" v-model:name="customerName" :show-points="loyaltyOn && (!offline || !!snapshot?.loyalty)" :offline-customers="offline ? (snapshot?.customers ?? []) : null" @added-offline="onAddedOffline" />
        <div v-else class="customer"><User /><UiTextInput v-model="customerName" placeholder="Customer name (optional)" aria-label="Customer name" /></div>
        <div v-if="points" class="points">
          <UiSwitch
            v-if="points.balance > 0"
            v-model="usePoints"
            :label="usePoints && points.redeemPoints ? `Using ${points.redeemPoints.toLocaleString()} points` : `Use points (${points.balance.toLocaleString()})`"
            :description="usePoints && !points.redeemPoints ? (points.balance < points.minRedeemPoints ? `At least ${points.minRedeemPoints.toLocaleString()} points are needed` : 'No points can be used on this sale') : undefined"
          />
          <span v-if="points.pointsToEarn" class="points__earn"><Coins aria-hidden="true" />Earns {{ points.pointsToEarn.toLocaleString() }} point{{ points.pointsToEarn === 1 ? '' : 's' }}</span>
        </div>
        <div v-if="canDiscount && cart.length" class="order-disc"><span class="muted">Order discount</span>
          <button type="button" class="unit" :aria-label="`Order discount in ${orderDiscountMode === 'percent' ? 'percent' : currency}; switch`" @click="toggleMode(null)">{{ orderDiscountMode === 'percent' ? '%' : symbol }}</button>
          <UiDecimalInput v-if="orderDiscountMode === 'percent'" v-model="orderDiscount" suffix="%" aria-label="Order discount percent" />
          <UiCurrencyInput v-else v-model="orderDiscount" :currency="currency" aria-label="Order discount" /></div>
        <dl class="sums">
          <div><dt>Subtotal · {{ formatQuantity(itemCount) }} item{{ itemCount === 1 ? '' : 's' }}</dt><dd class="tabular">{{ formatMoney(sub(totals.subtotal, totals.serviceCharge?.amount ?? 0).toString(), currency) }}</dd></div>
          <div v-if="totals.serviceCharge"><dt>Service charge {{ Number(totals.serviceCharge.percent) }}%<button v-if="canDiscount && !part" type="button" class="sums__link" @click="scChoice = false">Remove</button></dt><dd class="tabular">{{ formatMoney(totals.serviceCharge.amount, currency) }}</dd></div>
          <div v-else-if="scPercent > 0 && cart.length && !offline && !part && (scByRule || scChoice === false)"><dt><button type="button" class="sums__link sums__link--add" @click="scChoice = true">Add service charge {{ scPercent }}%</button></dt><dd></dd></div>
          <div v-if="Number(sub(totals.discountTotal, pointsDiscount))"><dt>Discount</dt><dd class="tabular num-neg">−{{ formatMoney(sub(totals.discountTotal, pointsDiscount).toString(), currency) }}</dd></div>
          <div v-if="Number(pointsDiscount)"><dt>Points ({{ totals.loyalty?.redeemPoints.toLocaleString() }})</dt><dd class="tabular num-neg">−{{ formatMoney(pointsDiscount, currency) }}</dd></div>
          <div v-if="Number(totals.taxTotal)"><dt>VAT</dt><dd class="tabular">{{ formatMoney(totals.taxTotal, currency) }}</dd></div>
          <div class="sums__total"><dt>Total</dt><dd class="tabular">{{ formatMoney(totals.total, currency) }}</dd></div>
          <div v-if="totalInSecond && second && cart.length" class="sums__alt"><dt>In {{ nameOf[second]?.toLowerCase() ?? second }}</dt><dd class="tabular">{{ formatMoney(totalInSecond, second) }}</dd></div>
        </dl>
        <div v-if="bill" class="bill-pay">
          <UiButton size="lg" :icon="Split" :disabled="!cart.length || billBlocked" @click="startPayPart">Pay part</UiButton>
          <UiButton variant="primary" size="lg" block :disabled="!cart.length || !!quoteError || billBlocked" @click="charge">Charge {{ formatMoney(cartTotals.total, currency) }}</UiButton>
        </div>
        <template v-else>
          <UiButton v-if="canOpenBills && cart.length && !offline" :icon="Receipt" block @click="targetMode = 'keep'">Keep as open bill</UiButton>
          <UiButton variant="primary" size="lg" block :disabled="!cart.length || !!quoteError" @click="charge">Charge {{ formatMoney(totals.total, currency) }}</UiButton>
        </template>
        <p v-if="bill && (offline || !online)" class="err">Open bills need the internet. Reconnect to save or pay this bill.</p>
        <p v-else-if="quoteError" class="err">{{ quoteError }}</p>
      </footer>
    </aside>

    <!-- Phones: the cart sits below the catalog, so keep the total and Charge always reachable. -->
    <div v-if="cart.length" class="mobile-bar">
      <button type="button" class="mobile-bar__cart" @click="cartEl?.scrollIntoView({ behavior: 'smooth' })"><ShoppingCart /> <template v-if="bill">{{ bill.label }} · </template><span :key="itemCount" class="mobile-bar__count tabular">{{ formatQuantity(itemCount) }}</span> item{{ itemCount === 1 ? '' : 's' }}</button>
      <UiButton variant="primary" :disabled="!!quoteError || billBlocked" @click="charge">Charge {{ formatMoney(cartTotals.total, currency) }}</UiButton>
    </div>

    <UiModal
      :open="checkoutOpen"
      :title="split ? `Guest ${split.done + 1} of ${split.guests}` : 'Take payment'"
      :description="split ? `Share ${formatMoney(target.toString(), currency)}${targetInSecond && second ? ` · ${formatMoney(targetInSecond, second)}` : ''} · ${formatMoney(due.toString(), currency)} in all` : `Amount due ${formatMoney(due.toString(), currency)}${targetInSecond && second ? ` · ${formatMoney(targetInSecond, second)}` : ''}`"
      size="md"
      @update:open="(v) => (v ? (checkoutOpen = true) : void closeCheckout())"
    >
      <div class="ui-stack">
        <div v-if="tipsOn && !split?.done && method !== 'credit'" class="tip">
          <UiFormField label="Tip" hint="On top of the total, for the staff"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="tip" :currency="currency" placeholder="0" /></template></UiFormField>
        </div>
        <div v-if="!split" class="split-row">
          <UiButton size="sm" variant="ghost" :icon="Split" :disabled="!quoteFresh" @click="startSplit">Split evenly</UiButton>
        </div>
        <div v-else class="split-row">
          <template v-if="!split.done">
            <span class="muted">Split between</span>
            <div class="line__qty">
              <button type="button" class="qty-btn" aria-label="Fewer guests" :disabled="split.guests <= 2" @click="split.guests--"><Minus /></button>
              <span class="split-row__n tabular" aria-live="polite">{{ split.guests }}</span>
              <button type="button" class="qty-btn" aria-label="More guests" :disabled="split.guests >= 20" @click="split.guests++"><Plus /></button>
            </div>
            <span class="muted">guests</span>
            <UiButton size="sm" variant="ghost" @click="split = null">Pay as one</UiButton>
          </template>
          <span v-else class="muted">{{ formatMoney(split.applied, currency) }} paid by {{ split.done }} guest{{ split.done === 1 ? '' : 's' }} · {{ formatMoney(sub(due, split.applied).toString(), currency) }} left</span>
        </div>
        <div class="methods" role="radiogroup" aria-label="Payment method">
          <button v-for="m in methods.filter((x) => !split || x.key !== 'credit')" :key="m.key" type="button" role="radio" :aria-checked="method === m.key" class="method" :class="{ active: method === m.key }" @click="method = m.key"><component :is="m.icon" />{{ m.label }}</button>
        </div>
        <template v-if="method === 'cash'">
          <div class="form-grid">
            <UiFormField :label="`Cash received (${currency})`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="cashBase" :currency="currency" autofocus /></template></UiFormField>
            <UiFormField v-if="second" :label="`Cash received (${second})`" :hint="rateLabel"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="cashSecond" :currency="second" /></template></UiFormField>
          </div>
          <div class="quick">
            <button v-for="v in quickCash" :key="v" type="button" class="ui-btn ui-btn--sm" @click="cashBase = String(v); cashSecond = ''">{{ formatMoney(v, currency) }}</button>
            <button v-for="v in quickSecond" :key="`s${v}`" type="button" class="ui-btn ui-btn--sm" @click="cashSecond = String(v); cashBase = ''">{{ formatMoney(v, second!) }}</button>
          </div>
          <div v-if="changeOptions.length && change.gt(0)" class="change-in">
            <span class="muted">Give change in</span>
            <div class="seg" role="radiogroup" aria-label="Change currency">
              <button v-for="o in changeOptions" :key="o.value" type="button" role="radio" :aria-checked="(changeIn || defaultChangeIn) === o.value" :class="{ active: (changeIn || defaultChangeIn) === o.value }" @click="changeIn = o.value">{{ o.label }}</button>
            </div>
          </div>
          <div class="change" :class="{ short }">
            <span>{{ short ? 'Still due' : 'Change' }}</span>
            <strong class="tabular">
              <template v-if="short">{{ formatMoney(sub(target, tendered).toString(), currency) }}</template>
              <template v-else-if="changePreview.length">{{ changePreview.map((c) => formatMoney(c.amount, c.currency)).join(' + ') }}</template>
              <template v-else>{{ formatMoney(0, currency) }}</template>
            </strong>
          </div>
        </template>
        <p v-else-if="method === 'credit'" class="muted">The full amount is added to {{ customer?.name }}'s balance and shows on their customer profile.</p>
        <UiFormField v-else label="Reference" hint="Card slip, transfer or QR transaction number (optional)"><template #default="{ id }"><UiTextInput :id="id" v-model="reference" /></template></UiFormField>
        <UiFormField label="Note"><template #default="{ id }"><UiTextInput :id="id" v-model="note" placeholder="Optional" /></template></UiFormField>
      </div>
      <template #footer>
        <UiButton @click="closeCheckout">Back</UiButton>
        <UiButton v-if="!lastGuest" variant="primary" :disabled="!quoteFresh || cashShort" @click="nextGuest">Next guest</UiButton>
        <UiButton v-else variant="primary" :loading="submitting || (!quoteFresh && !quoteError)" :disabled="!quoteFresh || cashShort" @click="complete">Complete sale</UiButton>
      </template>
    </UiModal>

    <UiModal v-model:open="rateOpen" title="Today's exchange rate" :description="`Used at the till for ${fx?.today ?? 'today'}: cash taken and change given in both currencies.`" size="sm">
      <UiFormField :label="`1 ${fx?.from ?? ''} =`" :hint="fx?.to ? `${fx.to}` : ''"><template #default="{ id }"><UiDecimalInput :id="id" v-model="rateInput" :suffix="fx?.to ?? ''" autofocus aria-label="Exchange rate" /></template></UiFormField>
      <template #footer>
        <UiButton @click="rateOpen = false">Cancel</UiButton>
        <UiButton variant="primary" :loading="savingRate" :disabled="!Number(rateInput)" @click="saveRate">Save rate</UiButton>
      </template>
    </UiModal>

    <OptionPicker
      :open="!!picker"
      :product-name="picker?.product.name ?? ''"
      :base-price="picker ? unitOrList(picker.product) : '0'"
      :currency="currency"
      :groups="pickerGroups"
      :initial="picker?.line?.options ?? null"
      :initial-note="picker?.line?.note ?? ''"
      :confirm-label="picker?.line ? 'Save' : 'Add to sale'"
      @update:open="(v) => !v && (picker = null)"
      @confirm="onPicked"
    />

    <BillTargetModal
      :open="!!targetMode"
      :title="targetTitle"
      :description="targetMode === 'keep' ? 'The items stay on the bill until it is paid. Any device can add to it.' : undefined"
      :confirm-label="targetLabel"
      :free-tables="billing.freeTables.value"
      :name-only="targetMode === 'name' || !billing.tables.data.value?.length"
      :initial-name="targetMode === 'move' ? (bill?.name ?? null) : null"
      :busy="billing.busy.value"
      @update:open="(v) => !v && (targetMode = null)"
      @confirm="onTarget"
    />
    <PayPartModal :open="payPartOpen" :label="bill?.label ?? ''" :lines="partLines" @update:open="(v) => (payPartOpen = v)" @confirm="onPayPart" />
    <UiModal v-model:open="mergeOpen" :title="`Merge ${bill?.label ?? 'bill'}`" description="Its items move to the bill you choose, which keeps its table or name. Items already sent to the kitchen stay sent." size="sm">
      <div class="pick" role="radiogroup" aria-label="Merge into">
        <button v-for="b in otherBills" :key="b.id" type="button" role="radio" class="pick__row" :aria-checked="mergeInto === b.id" :class="{ active: mergeInto === b.id }" @click="mergeInto = b.id">
          <span>{{ b.label }}</span><span class="tabular muted">{{ formatMoney(b.total, currency) }}</span>
        </button>
      </div>
      <template #footer>
        <UiButton @click="mergeOpen = false">Cancel</UiButton>
        <UiButton variant="primary" :disabled="!mergeInto" :loading="merging" @click="doMerge">Merge</UiButton>
      </template>
    </UiModal>
    <UiModal v-model:open="cancelOpen" :title="`Cancel ${bill?.label ?? 'bill'}?`" :description="cart.length ? 'The items on it are not paid for. Managers see cancelled bills with their reason.' : 'Nothing has been ordered on it.'" size="sm">
      <UiFormField v-if="cart.length" label="Reason" required><template #default="{ id }"><UiTextarea :id="id" v-model="cancelReason" :rows="2" maxlength="300" placeholder="e.g. Customer left before the food came" /></template></UiFormField>
      <template #footer>
        <UiButton @click="cancelOpen = false">Keep the bill</UiButton>
        <UiButton variant="danger" :disabled="!!cart.length && !cancelReason.trim()" @click="doCancel">Cancel bill</UiButton>
      </template>
    </UiModal>

    <UiModal :open="!!completedOffline" title="Sale saved offline" :description="completedOffline?.ref" size="sm" @update:open="(v) => !v && (completedOffline = null)">
      <OfflineReceiptPanel v-if="completedOffline" :receipt="completedOffline" :business-name="session.organization?.name ?? ''" />
      <template #footer>
        <UiButton :variant="askPrint ? 'primary' : 'secondary'" :icon="Printer" :autofocus="askPrint || undefined" @click="printOffline">Print receipt</UiButton>
        <UiButton :variant="askPrint ? 'secondary' : 'primary'" :autofocus="!askPrint || undefined" @click="completedOffline = null">New sale</UiButton>
      </template>
    </UiModal>

    <UiModal :open="!!completed" title="Sale completed" :description="completed?.saleNo" size="sm" @update:open="(v) => !v && (completed = null)">
      <ReceiptPanel v-if="completed" :sale-id="completed.id" compact />
      <template #footer>
        <UiButton @click="router.push(`/sales/${completed!.id}`)">View sale</UiButton>
        <UiButton :variant="askPrint ? 'primary' : 'secondary'" :icon="Printer" :autofocus="askPrint || undefined" @click="printReceipt(completed!.id)">Print receipt</UiButton>
        <UiButton :variant="askPrint ? 'secondary' : 'primary'" :autofocus="!askPrint || undefined" @click="completed = null">New sale</UiButton>
      </template>
    </UiModal>
    <OpenDrawerModal v-model:open="drawerOpen" />
    <CameraScanModal v-model:open="cameraOpen" continuous @scan="(code) => void addByCode(code, true)" />
    <DeviceSalesModal v-model:open="deviceSalesOpen" />
  </div>
</template>

<style scoped>
.pos { display: grid; grid-template-columns: minmax(0, 1fr) 400px; height: calc(100vh - var(--topbar-h)); height: calc(100dvh - var(--topbar-h) - env(safe-area-inset-top)); }
.pos__catalog { display: flex; flex-direction: column; min-width: 0; padding: var(--space-5) var(--space-6); overflow: hidden; }
.pos__search { max-width: 560px; display: flex; gap: var(--space-2); }
.pos__search > :first-child { flex: 1; min-width: 0; }
.chips { display: flex; gap: var(--space-2); overflow-x: auto; padding: var(--space-4) 0; scrollbar-width: none; flex-shrink: 0; }
.chip { height: 34px; padding: 0 14px; border-radius: 99px; border: 1px solid var(--border); background: var(--surface); color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; white-space: nowrap; transition: background-color var(--duration-fast), color var(--duration-fast), border-color var(--duration-fast), transform var(--duration-fast) var(--ease-out); }
@media (hover: hover) { .chip:hover { border-color: var(--border-strong); color: var(--text); } }
.chip:active { transform: scale(0.95); }
.chip.active { background: var(--primary); color: var(--on-primary); border-color: transparent; box-shadow: 0 4px 12px -6px var(--primary); }
.grid { flex: 1; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: var(--space-3); align-content: start; padding-bottom: var(--space-6); }
.tile { position: relative; display: flex; flex-direction: column; gap: 2px; min-height: 112px; padding: var(--space-3) var(--space-4); text-align: left; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); cursor: pointer; box-shadow: var(--shadow-sm); transition: transform 180ms var(--ease-out), border-color var(--duration-fast), box-shadow var(--duration-normal); }
.grid > .tile { animation: ui-pop 320ms var(--ease-out) backwards; }
@media (hover: hover) { .tile:hover { border-color: color-mix(in srgb, var(--primary) 55%, var(--border)); box-shadow: var(--shadow-md); transform: translateY(-2px); } }
.tile:active { transform: scale(0.97); transition-duration: 60ms; }
.tile.picked { border-color: color-mix(in srgb, var(--primary) 45%, var(--border)); box-shadow: 0 0 0 1px color-mix(in srgb, var(--primary) 25%, transparent), var(--shadow-sm); }
.tile__count { position: absolute; top: 8px; right: 8px; min-width: 24px; height: 24px; padding: 0 7px; border-radius: 99px; display: grid; place-items: center; background: var(--primary); color: var(--on-primary); font-size: 12px; font-weight: var(--weight-bold); box-shadow: 0 4px 10px -4px var(--primary); animation: ui-pop 360ms var(--ease-spring) backwards; }
.tile.picked .tile__name, .tile.picked .tile__sku { padding-right: 28px; }
.tile.out { opacity: 0.5; }
.tile__name { font-weight: var(--weight-semibold); line-height: 1.3; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.tile__sku { font-size: 11px; color: var(--text-subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tile__alt { font-size: 11px; color: var(--text-muted); }
.tile__foot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; padding-top: var(--space-2); }
.tile__stock { font-size: 11px; padding: 2px 7px; border-radius: 99px; background: var(--success-soft); color: var(--success-text); }
.tile__stock.low { background: var(--warning-soft); color: var(--warning-text); }
.tile__stock.none { background: var(--danger-soft); color: var(--danger-text); }
.pos__cart { display: flex; flex-direction: column; border-left: 1px solid var(--border); background: var(--surface); min-height: 0; }
.cart__head { display: flex; align-items: center; justify-content: space-between; padding: var(--space-4) var(--space-5); border-bottom: 1px solid var(--border); }
.cart__head h2 { font-size: var(--text-md); display: flex; align-items: center; gap: var(--space-2); }
.cart__head h2 svg { width: 18px; height: 18px; color: var(--primary-text); }
.cart__lines { flex: 1; overflow-y: auto; padding: var(--space-2) var(--space-3); }
/* The cart is narrow at every width: name and amount on top, stepper, discount and remove underneath. */
.line { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'info total' 'controls controls'; gap: var(--space-2) var(--space-3); align-items: start; padding: var(--space-3) var(--space-2); border-bottom: 1px solid var(--border); }
.line__info { grid-area: info; }
.line__total { grid-area: total; white-space: nowrap; text-align: right; }
.line__controls { grid-area: controls; display: flex; align-items: center; gap: var(--space-2); }
.line__info { display: flex; flex-direction: column; min-width: 0; }
.line__disc { display: flex; align-items: center; gap: 4px; flex: 0 1 172px; min-width: 0; }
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
.line__opts { font-size: var(--text-sm); color: var(--text); }
.line__note { font-size: var(--text-sm); color: var(--text-muted); font-style: italic; }
.line__edit { align-self: flex-start; border: 0; background: none; padding: 0; font: inherit; font-size: var(--text-sm); color: var(--primary-text); cursor: pointer; }
.line__edit:hover { text-decoration: underline; }
.sync { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-5); font-size: var(--text-sm); background: var(--info-soft, var(--primary-soft)); color: var(--text); border-bottom: 1px solid var(--border); }
.sync.off { background: var(--warning-soft); color: var(--warning-text); }
.sync.locked { background: var(--danger-soft); color: var(--danger-text); }
.sync > svg { width: 15px; height: 15px; flex-shrink: 0; }
.sync > span { flex: 1; min-width: 0; }
.sync__count { white-space: nowrap; }
.spin { animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
.points { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-3); padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); animation: ui-pop var(--duration-normal) var(--ease-out) backwards; }
.points__earn { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; font-size: var(--text-sm); color: var(--warning-text); font-weight: var(--weight-medium); }
.points__earn svg { width: 14px; height: 14px; }
.line__disc svg { width: 13px; height: 13px; color: var(--text-subtle); }
.line__disc :deep(.ui-control) { height: 32px; font-size: var(--text-sm); }
.line__disc .unit { height: 32px; }
/* The amount field shrinks to fit beside the stepper (inputs keep a wide default width otherwise). */
.line__disc > :not(.unit) { flex: 1; min-width: 0; }
.line__disc :deep(input) { min-width: 0; width: 100%; }
.line__qty { display: flex; flex-shrink: 0; align-items: center; border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
.qty-btn { width: 30px; height: 30px; flex-shrink: 0; border: 0; background: var(--surface-sunken); display: grid; place-items: center; cursor: pointer; color: var(--text-muted); transition: background-color var(--duration-fast), color var(--duration-fast); }
@media (hover: hover) { .qty-btn:hover:not(:disabled) { color: var(--text); background: var(--surface-hover); } }
.qty-btn:active:not(:disabled) { background: var(--primary-soft); color: var(--primary-text); }
.qty-btn:disabled { color: var(--text-subtle); opacity: 0.5; cursor: default; }
/* Fingers need bigger targets than a mouse. */
@media (pointer: coarse) { .qty-btn { width: 38px; height: 38px; } .qty-input { height: 38px; } .line__remove { width: 38px; height: 38px; } .line__disc :deep(.ui-control), .line__disc .unit { height: 38px; } }
.qty-btn svg { width: 14px; height: 14px; }
.qty-input { width: 44px; height: 30px; padding: 0; border: 0; text-align: center; background: var(--surface); outline: none; }
.unit-tag { padding: 0 6px; font-size: var(--text-xs); color: var(--text-muted); }
.line__remove { display: grid; place-items: center; flex-shrink: 0; margin-left: auto; width: 32px; height: 32px; border: 0; border-radius: var(--radius-md); background: none; color: var(--text-subtle); cursor: pointer; }
.line__remove:hover, .line__remove:focus-visible { background: var(--danger-soft); color: var(--danger-text); }
.line__remove svg { width: 16px; height: 16px; }
.cart__foot { padding: var(--space-4) var(--space-5) var(--space-5); border-top: 1px solid var(--border); background: var(--surface-sunken); display: flex; flex-direction: column; gap: var(--space-3); }
.order-disc { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.order-disc :deep(.ui-control) { max-width: 160px; height: var(--control-h-sm); }
.sums { margin: 0; display: flex; flex-direction: column; gap: 6px; }
.sums div { display: flex; justify-content: space-between; }
.sums dt { color: var(--text-muted); }
.sums dd { margin: 0; }
.sums__total dd { transition: color var(--duration-normal); }
.sums__total { padding-top: var(--space-2); border-top: 1px dashed var(--border-strong); font-size: var(--text-xl); font-weight: var(--weight-bold); letter-spacing: -0.02em; }
.sums__total dt { color: var(--text); }
.sums__alt { font-size: var(--text-sm); }
.err { color: var(--danger-text); font-size: var(--text-sm); }
.methods { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-2); }
.method { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--surface); cursor: pointer; font-weight: var(--weight-medium); transition: background-color var(--duration-fast), border-color var(--duration-fast), box-shadow var(--duration-fast), transform var(--duration-fast) var(--ease-out); }
.method:active { transform: scale(0.97); }
.method svg { width: 20px; height: 20px; color: var(--text-muted); }
.method.active { border-color: var(--primary); background: var(--primary-soft); color: var(--primary-text); box-shadow: 0 0 0 3px var(--focus-ring); }
.method.active svg { color: var(--primary-text); }
.quick { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.fx { display: flex; align-items: center; gap: var(--space-2); padding: 6px var(--space-5); border-bottom: 1px solid var(--border); font-size: var(--text-sm); color: var(--text-muted); background: var(--surface-sunken); }
.fx svg { width: 14px; height: 14px; flex-shrink: 0; }
.fx.stale { background: var(--warning-soft); color: var(--warning-text); }
.fx__set { margin-left: auto; border: 0; background: none; padding: 2px 0; color: var(--primary-text); font-weight: var(--weight-medium); cursor: pointer; white-space: nowrap; }
.fx__set:hover { text-decoration: underline; }
.change-in { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; }
.seg { display: inline-flex; border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
.seg button { min-height: 36px; padding: 0 var(--space-3); border: 0; border-left: 1px solid var(--border); background: var(--surface); color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; white-space: nowrap; }
.seg button:first-child { border-left: 0; }
.seg button.active { background: var(--primary-soft); color: var(--primary-text); }
.change strong { text-align: right; }
.change { display: flex; justify-content: space-between; align-items: center; padding: var(--space-4); border-radius: var(--radius-lg); background: var(--success-soft); color: var(--success-text); }
.change strong { font-size: var(--text-xl); }
.change.short { background: var(--warning-soft); color: var(--warning-text); }
@media (max-width: 1100px) { .pos { grid-template-columns: minmax(0, 1fr) 340px; } }
/* Tablets in portrait (iPad mini to Pro 11"): keep catalog and cart side by side. */
@media (max-width: 900px) {
  .pos { grid-template-columns: minmax(0, 1fr) 316px; }
  .pos__catalog { padding: var(--space-4); }
  .grid { grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); }
  .cart__head, .fx { padding-left: var(--space-4); padding-right: var(--space-4); }
  .cart__foot { padding: var(--space-3) var(--space-4) calc(var(--space-4) + env(safe-area-inset-bottom)); }
}
.mobile-bar { display: none; }
/* Tables and open bills */
.views { display: inline-flex; align-self: flex-start; gap: 2px; padding: 3px; margin-bottom: var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); border: 1px solid var(--border); flex-shrink: 0; }
.views__tab { display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border: 0; border-radius: calc(var(--radius-md) - 2px); background: none; color: var(--text-muted); font: inherit; font-weight: var(--weight-medium); cursor: pointer; }
.views__tab svg { width: 15px; height: 15px; }
.views__tab.active { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
.views__count { min-width: 20px; padding: 0 6px; border-radius: 99px; background: var(--primary-soft); color: var(--primary-text); font-size: var(--text-xs); line-height: 20px; text-align: center; }
.pos__catalog > .tp { flex: 1; min-height: 0; }
.cart__head--bill { background: var(--primary-soft); }
.bill-head { display: flex; flex-direction: column; min-width: 0; }
.sums__link { margin-left: var(--space-2); padding: 0; border: 0; background: none; color: var(--primary-text, var(--primary)); font: inherit; font-size: var(--text-xs); cursor: pointer; text-decoration: underline; }
.sums__link--add { margin-left: 0; font-size: var(--text-sm); }
.split-row { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.split-row__n { min-width: 2ch; text-align: center; font-weight: var(--weight-semibold); }
.pick { display: flex; flex-direction: column; gap: var(--space-2); }
.pick__row { display: flex; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface); color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.pick__row.active { border-color: var(--primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary) 30%, transparent); }
.pick__row:focus-visible { outline: 2px solid var(--focus-ring, var(--primary)); outline-offset: 2px; }
.bill-head h2 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bill-head__state { font-size: var(--text-xs); color: var(--text-muted); }
.bill-head__state.bad { color: var(--danger-text); font-weight: var(--weight-medium); }
.bill-head__actions { display: flex; gap: 2px; flex-shrink: 0; }
.bill-pay { display: flex; gap: var(--space-2); }
.bill-pay > :first-child { flex-shrink: 0; }
@media (max-width: 720px) {
  .pos { grid-template-columns: minmax(0, 1fr); height: auto; padding-bottom: calc(76px + env(safe-area-inset-bottom)); }
  .mobile-bar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: var(--z-sticky); align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) calc(var(--space-4) + env(safe-area-inset-right)) calc(var(--space-3) + env(safe-area-inset-bottom)) calc(var(--space-4) + env(safe-area-inset-left)); background: color-mix(in srgb, var(--surface) 88%, transparent); backdrop-filter: saturate(1.6) blur(14px); -webkit-backdrop-filter: saturate(1.6) blur(14px); border-top: 1px solid var(--border); box-shadow: 0 -10px 30px -14px rgb(0 0 0 / 0.3); animation: mobile-bar-in 360ms var(--ease-out) backwards; }
  .mobile-bar__cart { display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; }
  .mobile-bar__count { display: inline-block; color: var(--text); font-weight: var(--weight-bold); animation: ui-pop 320ms var(--ease-spring) backwards; }
  .grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .mobile-bar__cart svg { width: 18px; height: 18px; }
  /* One page scroll on phones (the sticky bar handles checkout): no nested scroll box clipping tiles. */
  .pos__catalog { overflow: visible; }
  .grid { flex: none; overflow: visible; }
  .pos__cart { border-left: 0; border-top: 1px solid var(--border); }
}
@keyframes mobile-bar-in { from { transform: translateY(100%); } to { transform: none; } }
</style>
