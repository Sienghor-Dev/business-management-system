import { computed, effectScope, reactive, ref, watch } from 'vue';
import { useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { online } from '@/app/connectivity';
import { useSession } from '@/app/session';
import type { KitchenTicket, ReceiptData } from '@/app/types';
import type { OfflineReceipt } from '../sales/offline/queue';
import { PAPER_DOTS, job, type PaperWidth } from './escpos';
import { offlineReceiptDoc, receiptDoc, testDoc, ticketDoc } from './documents';
import { render, type PrintDoc } from './print-doc';
import { send, serialSupported, usbSupported, type PrinterRef } from './transport';
import type { ScaleSetup } from './scale';

/** A printer this device uses and the width of its paper. */
export interface PrinterSetup { ref: PrinterRef; paper: PaperWidth }
/** How the till prints receipts: always after a sale, ask (a Print button first), or only on request. */
export type AutoPrint = 'always' | 'ask' | 'never';
/** Printers and drawer of this device (kept in the browser, per business). */
export interface DeviceSettings {
  receipt: PrinterSetup | null;
  autoPrint: AutoPrint;
  /** A cash drawer is plugged into the receipt printer. */
  drawer: boolean;
  /** Stations this device prints tickets for: on the receipt printer or a printer of their own. */
  kitchen: Record<string, PrinterSetup | 'receipt'>;
  /** A weighing scale on this device (items sold by weight are weighed when added). */
  scale: ScaleSetup | null;
  /** Label size for product labels, in millimetres. */
  label: { width: number; height: number };
  /** Labels on A4 sticker sheets (a sheet from LABEL_SHEETS) instead of a label printer. */
  labelSheet: string | null;
  /** Stations this device's kitchen screen shows. */
  screenStations: string[];
}

const fresh = (): DeviceSettings => ({ receipt: null, autoPrint: 'ask', drawer: true, kitchen: {}, scale: null, label: { width: 50, height: 30 }, labelSheet: null, screenStations: [] });
const key = (orgId: string) => `bms.hardware.${orgId}`;
const store = reactive<Record<string, DeviceSettings>>({});
function load(orgId: string): DeviceSettings {
  if (!store[orgId]) {
    let saved: Partial<DeviceSettings> = {};
    try {
      saved = JSON.parse(localStorage.getItem(key(orgId)) ?? '{}') as Partial<DeviceSettings>;
    } catch {
      /* a damaged entry: start again */
    }
    store[orgId] = { ...fresh(), ...saved };
    // Outlives the page that first read it.
    effectScope(true).run(() => watch(() => store[orgId], (s) => localStorage.setItem(key(orgId), JSON.stringify(s)), { deep: true }));
  }
  return store[orgId]!;
}

/** The last kitchen printing problem on this device (shown on the Printers page). */
const kitchenError = ref<string | null>(null);
const kitchenPrinted = ref(0);

/**
 * Printers and cash drawer (Advanced POS) on this device: receipts and tickets are drawn as pictures and sent
 * to the printer over USB; the drawer opens through the receipt printer.
 */
export function usePrinters() {
  const session = useSession();
  const toast = useToast();
  const on = computed(() => session.hasFeature('pos_advanced.hardware'));
  const supported = usbSupported() || serialSupported();
  const settings = computed(() => load(session.organizationId ?? 'none'));
  /** Receipts print straight to a printer (otherwise the browser's print dialog). */
  const receiptReady = computed(() => on.value && supported && !!settings.value.receipt);
  const drawerReady = computed(() => receiptReady.value && settings.value.drawer);

  async function print(setup: PrinterSetup, doc: PrintDoc | null, opts: { drawer?: boolean } = {}) {
    const img = doc ? render(doc, PAPER_DOTS[setup.paper]) : null;
    await send(setup.ref, job(img, opts));
  }

  /** Print a sale's receipt (and open the drawer if asked); false if it could not be printed. */
  async function printReceipt(saleId: string, opts: { drawer?: boolean } = {}) {
    const setup = settings.value.receipt;
    if (!setup) return false;
    try {
      const r = (await api.get<{ data: ReceiptData }>(`/sales/${saleId}/receipt`)).data;
      await print(setup, receiptDoc(r), { drawer: opts.drawer && settings.value.drawer });
      return true;
    } catch (e) {
      toast.error('Receipt not printed', errorMessage(e));
      // The drawer still opens for the change.
      if (opts.drawer) await openDrawer();
      return false;
    }
  }

  async function printOfflineReceipt(r: OfflineReceipt, opts: { drawer?: boolean } = {}) {
    const setup = settings.value.receipt;
    if (!setup) return false;
    try {
      await print(setup, offlineReceiptDoc(r, session.organization?.name ?? '', session.timezone), { drawer: opts.drawer && settings.value.drawer });
      return true;
    } catch (e) {
      toast.error('Receipt not printed', errorMessage(e));
      if (opts.drawer) await openDrawer();
      return false;
    }
  }

  /** Pulse the drawer (after a cash sale, or once opening it without a sale was recorded). */
  async function openDrawer() {
    const setup = settings.value.receipt;
    if (!setup || !settings.value.drawer) return false;
    try {
      await print(setup, null, { drawer: true });
      return true;
    } catch (e) {
      toast.error('Drawer not opened', errorMessage(e));
      return false;
    }
  }

  async function printTest(setup: PrinterSetup) {
    try {
      await print(setup, testDoc(setup.ref.name, setup.paper));
      toast.success('Test page sent', setup.ref.name);
    } catch (e) {
      toast.error('Test page not printed', errorMessage(e));
    }
  }

  /** The printer a station's tickets print on, on this device (none if it does not print them). */
  const stationPrinter = (stationId: string | null): PrinterSetup | null => {
    const s = stationId ? settings.value.kitchen[stationId] : undefined;
    return s === 'receipt' ? settings.value.receipt : (s ?? null);
  };

  async function printTicket(t: KitchenTicket, reprint = false) {
    const setup = stationPrinter(t.stationId);
    if (!setup) throw new Error(`This device does not print for ${t.stationName}`);
    await print(setup, ticketDoc(t, session.timezone, reprint));
  }

  return { on, supported, settings, receiptReady, drawerReady, printReceipt, printOfflineReceipt, openDrawer, printTest, printTicket, stationPrinter, kitchenError, kitchenPrinted };
}

const TICK_MS = 4_000;
const PAUSE_MS = 30_000;

/**
 * Kitchen printing on this device: every few seconds, collect the tickets waiting for the stations this device
 * prints for and print them. One tab of the browser does it (a lock); a ticket that does not print goes back
 * in the queue and printing pauses for a moment. Returns a function that stops it.
 */
export function startKitchenPrinting() {
  const p = usePrinters();
  const toast = useToast();
  const stations = computed(() => (p.on.value && p.supported ? Object.keys(p.settings.value.kitchen).filter((id) => p.stationPrinter(id)) : []));
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let pausedUntil = 0;
  let release: (() => void) | undefined;

  async function tick() {
    if (busy || !stations.value.length || !online.value || Date.now() < pausedUntil) return;
    busy = true;
    try {
      const tickets = (await api.post<{ data: KitchenTicket[] }>('/kitchen-tickets/claim', { stationIds: stations.value })).data;
      for (let i = 0; i < tickets.length; i++) {
        try {
          await p.printTicket(tickets[i]!);
          p.kitchenPrinted.value++;
          p.kitchenError.value = null;
        } catch (e) {
          // Back in the queue (this one and the rest), to print when the printer answers again.
          for (const t of tickets.slice(i)) await api.post(`/kitchen-tickets/${t.id}/reprint`).catch(() => undefined);
          if (!p.kitchenError.value) toast.error('Kitchen ticket not printed', `${errorMessage(e)} Trying again shortly.`);
          p.kitchenError.value = errorMessage(e);
          pausedUntil = Date.now() + PAUSE_MS;
          break;
        }
      }
    } catch {
      /* offline or signed out: the next tick tries again */
    } finally {
      busy = false;
    }
  }

  const run = () => {
    timer = setInterval(() => void tick(), TICK_MS);
    void tick();
  };
  const locks = (navigator as Navigator & { locks?: { request(name: string, cb: () => Promise<void>): Promise<void> } }).locks;
  if (locks) void locks.request('bms-kitchen-printing', () => new Promise<void>((resolve) => { release = resolve; run(); }));
  else run();
  return () => {
    clearInterval(timer);
    release?.();
  };
}
