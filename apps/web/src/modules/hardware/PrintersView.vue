<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Cable, ChefHat, Monitor, Plus, Printer, Scale, ScanBarcode, Usb, Vault } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCheckbox, UiEmptyState, UiFormField, UiModal, UiPageHeader, UiSelect, UiSkeleton, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, useConfirm, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, KitchenStation, KitchenTicket } from '@/app/types';
import type { PaperWidth } from './escpos';
import { usePrinters, type AutoPrint, type PrinterSetup } from './printers';
import { chooseSerial, chooseUsb, serialSupported, usbSupported, type PrinterRef } from './transport';
import OpenDrawerModal from './OpenDrawerModal.vue';
import { chooseScale, readWeight, scaleSupported } from './scale';
import { findByCode } from './find-by-code';
import { cameraSupported } from './camera-scan';

/**
 * Printers and cash drawer (Advanced POS). This device: its receipt printer, drawer and the stations it prints
 * tickets for (kept in this browser). Kitchen tickets: today's, with Print again. Stations: what each makes.
 */
const session = useSession();
const toast = useToast();
const confirm = useConfirm();
const printers = usePrinters();
const s = computed(() => printers.settings.value);
const canStations = computed(() => session.can('printers.manage'));
const tab = ref<'device' | 'tickets' | 'stations'>('device');
const tabs = computed(() => [
  { key: 'device', label: 'This device' },
  { key: 'tickets', label: 'Kitchen tickets' },
  ...(canStations.value ? [{ key: 'stations', label: 'Stations' }] : []),
]);

// This device
const usb = usbSupported();
const serial = serialSupported();
async function pick(kind: 'usb' | 'serial'): Promise<PrinterRef | null> {
  try {
    return kind === 'usb' ? await chooseUsb() : await chooseSerial();
  } catch (e) {
    // Closing the browser's list without choosing is not an error.
    if ((e as Error)?.name !== 'NotFoundError') toast.error('Printer not connected', errorMessage(e));
    return null;
  }
}
async function connectReceipt(kind: 'usb' | 'serial') {
  const ref = await pick(kind);
  if (ref) {
    s.value.receipt = { ref, paper: s.value.receipt?.paper ?? 80 };
    toast.success('Receipt printer connected', ref.name);
  }
}
async function removeReceipt() {
  const r = await confirm({ title: 'Stop printing receipts on this printer?', message: 'Receipts go back to the print dialog. Stations printing on it stop too.', confirmLabel: 'Remove', tone: 'danger' });
  if (!r.confirmed) return;
  s.value.receipt = null;
  for (const [id, v] of Object.entries(s.value.kitchen)) if (v === 'receipt') delete s.value.kitchen[id];
}
const paperOptions = [{ value: 80 as PaperWidth, label: '80 mm (most receipt printers)' }, { value: 58 as PaperWidth, label: '58 mm (small and mobile printers)' }];
const autoOptions: { value: AutoPrint; label: string }[] = [
  { value: 'ask', label: 'Ask after each sale' },
  { value: 'always', label: 'Print every receipt' },
  { value: 'never', label: 'Only when I press Print' },
];
const drawerOpen = ref(false);

// Kitchen stations on this device
const stations = useApiQuery(['kitchen-stations'], () => api.get<{ data: KitchenStation[] }>('/kitchen-stations').then((r) => r.data));
const where = (id: string) => {
  const v = s.value.kitchen[id];
  return v === 'receipt' ? 'receipt' : v ? 'own' : 'none';
};
const whereOptions = computed(() => [
  { value: 'none', label: 'Not on this device' },
  { value: 'receipt', label: 'On the receipt printer', disabled: !s.value.receipt },
  { value: 'own', label: 'On a printer of its own' },
]);
async function setWhere(st: KitchenStation, v: string) {
  if (v === 'none') delete s.value.kitchen[st.id];
  else if (v === 'receipt') s.value.kitchen[st.id] = 'receipt';
  else if (where(st.id) !== 'own') await connectStation(st, usb ? 'usb' : 'serial');
}
async function connectStation(st: KitchenStation, kind: 'usb' | 'serial') {
  const ref = await pick(kind);
  if (ref) {
    s.value.kitchen[st.id] = { ref, paper: 80 };
    toast.success(`${st.name} prints here`, ref.name);
  }
}
const own = (id: string) => s.value.kitchen[id] as PrinterSetup;

// Barcode scanner: any USB or Bluetooth scanner types like a keyboard, so there is nothing to connect. A scan
// in the test box shows what it read and the product it finds.
const scanTest = ref('');
const scanResult = ref<{ code: string; product: string | null; khmer: boolean } | null>(null);
const camera = cameraSupported();
async function testScan() {
  const code = scanTest.value.trim();
  scanTest.value = '';
  if (!code) return;
  const khmer = /[\u1780-\u17ff]/.test(code);
  const p = await findByCode(code, { status: 'active' }).catch(() => null);
  scanResult.value = { code, product: p?.name ?? null, khmer };
}

// Scale on this device
const scaleOk = scaleSupported();
const baudOptions = [2400, 4800, 9600, 19200].map((b) => ({ value: b, label: `${b} baud` }));
const requestOptions = [{ value: 'W', label: 'Asks for it ("W")' }, { value: '', label: 'Sends it all the time' }];
async function connectScale() {
  try {
    s.value.scale = await chooseScale(s.value.scale?.baudRate ?? 9600);
    toast.success('Scale connected', s.value.scale.name);
  } catch (e) {
    if ((e as Error)?.name !== 'NotFoundError') toast.error('Scale not connected', errorMessage(e));
  }
}
const reading = ref<string | null>(null);
const weighing = ref(false);
async function testScale() {
  weighing.value = true;
  try {
    const w = await readWeight(s.value.scale!);
    reading.value = `${(w.grams / 1000).toFixed(3)} kg`;
  } catch (e) {
    reading.value = null;
    toast.error('No weight', errorMessage(e));
  } finally {
    weighing.value = false;
  }
}

// Kitchen tickets
const tickets = useApiQuery(['kitchen-tickets'], () => api.get<{ data: { tickets: KitchenTicket[] } }>('/kitchen-tickets').then((r) => r.data.tickets), {
  enabled: () => tab.value === 'tickets',
  refetchInterval: 8_000,
});
const reprint = useApiMutation((t: KitchenTicket) => api.post(`/kitchen-tickets/${t.id}/reprint`), {
  success: 'It prints again on its station’s printer',
  invalidate: [['kitchen-tickets']],
});
const screenIds = computed(() => new Set((stations.data.value ?? []).filter((x) => x.display).map((x) => x.id)));
const time = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: session.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
const qty = (q: string) => Number(q).toLocaleString();

// Stations
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data), { enabled: () => canStations.value });
const catName = computed(() => new Map((categories.data.value ?? []).map((c) => [c.id, c.name])));
const stOpen = ref(false);
const stEditing = ref<KitchenStation | null>(null);
const stForm = reactive({ name: '', categoryIds: [] as string[], display: false });
function editStation(st?: KitchenStation) {
  stEditing.value = st ?? null;
  Object.assign(stForm, { name: st?.name ?? '', categoryIds: [...(st?.categoryIds ?? [])], display: !!st?.display });
  stOpen.value = true;
}
const toggleCat = (id: string, on: boolean) => (stForm.categoryIds = on ? [...stForm.categoryIds, id] : stForm.categoryIds.filter((c) => c !== id));
const saveStation = useApiMutation(
  () => (stEditing.value ? api.put(`/kitchen-stations/${stEditing.value.id}`, stForm) : api.post('/kitchen-stations', stForm)),
  { success: 'Station saved', invalidate: [['kitchen-stations']], onSuccess: () => (stOpen.value = false) },
);
const stErrors = computed(() => fieldErrors(saveStation.error.value));
const removeStation = useApiMutation((id: string) => api.delete(`/kitchen-stations/${id}`), { success: 'Station deleted', invalidate: [['kitchen-stations']], onSuccess: () => (stOpen.value = false) });
async function askRemoveStation() {
  const st = stEditing.value!;
  const r = await confirm({ title: `Delete ${st.name}?`, message: 'Its items stop printing. Tickets already printed keep its name.', confirmLabel: 'Delete', tone: 'danger' });
  if (r.confirmed) removeStation.mutate(st.id);
}
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Printers" description="Receipts print straight to a USB receipt printer, the drawer opens on cash sales, orders print in the kitchen or show on a kitchen screen, a scale weighs items, and a barcode scanner adds them." />
    <UiTabs v-model="tab" :tabs="tabs" class="tabs" />

    <template v-if="tab === 'device'">
      <UiAlert v-if="!printers.supported" tone="warning" title="This browser cannot reach printers" class="gap">
        Open the app in Chrome or Edge on a computer or Android tablet to print straight to a USB printer. Here, receipts print with the print dialog.
      </UiAlert>
      <div class="ui-stack">
        <UiCard title="Receipt printer" description="Kept on this device. Each till sets up its own.">
          <div v-if="s.receipt" class="printer">
            <div class="printer__name"><Printer aria-hidden="true" /><strong>{{ s.receipt.ref.name }}</strong><UiStatusBadge tone="success" label="Connected" dot /></div>
            <div class="form-grid">
              <UiFormField label="Paper"><template #default="{ id }"><UiSelect :id="id" v-model="s.receipt.paper" :options="paperOptions" /></template></UiFormField>
              <UiFormField label="After a sale"><template #default="{ id }"><UiSelect :id="id" v-model="s.autoPrint" :options="autoOptions" /></template></UiFormField>
            </div>
            <UiSwitch v-model="s.drawer" label="A cash drawer is plugged into this printer" description="It opens by itself on sales paid in cash." />
            <div class="actions">
              <UiButton :icon="Printer" @click="printers.printTest(s.receipt)">Print a test page</UiButton>
              <UiButton v-if="s.drawer && session.can('drawer.open')" :icon="Vault" @click="drawerOpen = true">Open the drawer</UiButton>
              <UiButton variant="ghost" class="danger-text" @click="removeReceipt">Remove</UiButton>
            </div>
          </div>
          <div v-else class="none">
            <p class="muted">No receipt printer on this device: receipts print with the print dialog.</p>
            <div v-if="printers.supported" class="actions">
              <UiButton v-if="usb" variant="primary" :icon="Usb" @click="connectReceipt('usb')">Connect a USB printer</UiButton>
              <UiButton v-if="serial" :icon="Cable" @click="connectReceipt('serial')">Connect a serial printer</UiButton>
            </div>
            <p v-if="printers.supported" class="hint">Plug the printer in and switch it on first. On Windows, if the printer does not appear, its own driver is holding it: connect it as a serial printer instead.</p>
          </div>
        </UiCard>

        <UiCard title="Kitchen and bar" description="Stations whose tickets print on this device. Leave them off on tills that are not near a kitchen printer.">
          <div v-if="stations.isLoading.value"><UiSkeleton :lines="2" /></div>
          <div v-else-if="!stations.data.value?.length" class="none">
            <p class="muted">No stations yet. A station, such as Kitchen or Bar, prints the items of its categories.</p>
            <UiButton v-if="canStations" :icon="Plus" @click="tab = 'stations'; editStation()">Add a station</UiButton>
          </div>
          <ul v-else class="stations">
            <li v-for="st in stations.data.value" :key="st.id" class="station">
              <div class="station__name"><ChefHat aria-hidden="true" /><strong>{{ st.name }}</strong></div>
              <span v-if="st.display" class="muted small-inline"><Monitor aria-hidden="true" class="ico" /> On the kitchen screen</span>
              <UiSelect v-else :model-value="where(st.id)" :options="whereOptions" :aria-label="`Where ${st.name} tickets print`" @update:model-value="(v) => setWhere(st, String(v))" />
              <div v-if="!st.display && where(st.id) === 'own'" class="station__own">
                <span class="muted">{{ own(st.id).ref.name }}</span>
                <UiSelect v-model="own(st.id).paper" :options="paperOptions" :aria-label="`${st.name} paper`" />
                <UiButton size="sm" @click="printers.printTest(own(st.id))">Test</UiButton>
              </div>
            </li>
          </ul>
          <p v-if="printers.kitchenError.value" class="err" role="alert">Kitchen printing paused: {{ printers.kitchenError.value }}</p>
          <p v-else-if="printers.kitchenPrinted.value" class="muted small">{{ printers.kitchenPrinted.value }} ticket{{ printers.kitchenPrinted.value === 1 ? '' : 's' }} printed here since the app opened.</p>
          <p v-if="stations.data.value?.some((x) => x.display) && session.can('kitchen.display')" class="small"><RouterLink to="/kitchen">Open the kitchen screen</RouterLink> on the kitchen's tablet or screen.</p>
        </UiCard>

        <UiCard title="Scale" description="Items sold by weight (kg, g, lb) are weighed when added at the till. Most shop scales connect with a serial or USB-serial cable.">
          <div v-if="s.scale" class="printer">
            <div class="printer__name"><Scale aria-hidden="true" /><strong>{{ s.scale.name }}</strong><UiStatusBadge tone="success" label="Connected" dot /></div>
            <div class="form-grid">
              <UiFormField label="Speed" hint="As set on the scale"><template #default="{ id }"><UiSelect :id="id" v-model="s.scale.baudRate" :options="baudOptions" /></template></UiFormField>
              <UiFormField label="The weight"><template #default="{ id }"><UiSelect :id="id" v-model="s.scale.request" :options="requestOptions" /></template></UiFormField>
            </div>
            <div class="actions">
              <UiButton :icon="Scale" :loading="weighing" @click="testScale">Read the weight</UiButton>
              <strong v-if="reading" class="tabular" role="status">{{ reading }}</strong>
              <UiButton variant="ghost" class="danger-text" @click="s.scale = null">Remove</UiButton>
            </div>
          </div>
          <div v-else class="none">
            <p class="muted">No scale on this device: weights are typed in.</p>
            <div v-if="scaleOk" class="actions"><UiButton :icon="Cable" @click="connectScale">Connect a scale</UiButton></div>
            <p v-else class="hint">Open the app in Chrome or Edge on a computer to read a scale.</p>
          </div>
        </UiCard>

        <UiCard title="Barcode scanner" description="Plug in any USB scanner, or pair a Bluetooth one: there is nothing to set up. At the till a scan adds the item, wherever the cursor is.">
          <div class="none">
            <UiFormField label="Test the scanner" hint="Click in the box, then scan a product.">
              <template #default="{ id }"><UiTextInput :id="id" v-model="scanTest" placeholder="Scan here" autocomplete="off" @keydown.enter.prevent="testScan" /></template>
            </UiFormField>
            <div v-if="scanResult" class="printer__name" role="status">
              <ScanBarcode aria-hidden="true" />
              <span>Read <strong class="mono">{{ scanResult.code }}</strong>: {{ scanResult.product ?? 'no product has this barcode or SKU' }}</span>
              <UiStatusBadge v-if="scanResult.product" tone="success" label="Works" dot />
            </div>
            <UiAlert v-if="scanResult?.khmer" tone="warning">The scanner typed Khmer letters because the computer's keyboard is set to Khmer. The till reads scans correctly anyway. Switch the keyboard to English (US) when scanning into other boxes.</UiAlert>
            <p class="hint">Choose a 2D scanner: it also reads QR codes and codes on phone screens. If nothing appears, set the scanner to USB keyboard (HID) mode, with Enter after each code; most scanners do this out of the box.{{ camera ? ' No scanner? The camera button at the till reads barcodes too.' : '' }}</p>
          </div>
        </UiCard>
      </div>
    </template>

    <template v-else-if="tab === 'tickets'">
      <div v-if="tickets.isLoading.value" class="ui-card pad"><UiSkeleton :lines="4" /></div>
      <UiCard v-else-if="!tickets.data.value?.length" flush>
        <UiEmptyState :icon="ChefHat" title="No tickets today" description="Items sent from open bills and counter sales appear here, for each station." />
      </UiCard>
      <UiCard v-else flush>
        <ul class="tickets">
          <li v-for="t in tickets.data.value" :key="t.id" class="tk" :class="{ void: t.kind === 'void' }">
            <div class="tk__head">
              <strong>{{ t.label }}</strong>
              <span class="muted">{{ t.stationName }} · {{ time(t.createdAt) }}</span>
              <UiStatusBadge v-if="t.kind === 'void'" tone="danger" label="Void" />
              <UiStatusBadge :tone="t.status === 'pending' ? 'warning' : 'success'" :label="t.status === 'printed' ? `Printed ${time(t.printedAt!)}` : t.status === 'bumped' ? `Done ${time(t.bumpedAt!)}` : screenIds.has(t.stationId ?? '') ? 'On the kitchen screen' : 'Waiting for its printer'" dot />
              <UiButton size="sm" variant="ghost" class="tk__again" :loading="reprint.isPending.value && reprint.variables.value?.id === t.id" :disabled="!t.stationId" @click="reprint.mutate(t)">{{ screenIds.has(t.stationId ?? '') ? 'Show again' : 'Print again' }}</UiButton>
            </div>
            <ul class="tk__items">
              <li v-for="i in t.items" :key="i.key">
                <strong>{{ qty(i.quantity) }} × {{ i.name }}</strong><template v-if="i.options.length"> · {{ i.options.join(', ') }}</template><em v-if="i.note"> “{{ i.note }}”</em>
              </li>
            </ul>
          </li>
        </ul>
      </UiCard>
    </template>

    <template v-else>
      <div class="bar"><UiButton variant="primary" :icon="Plus" @click="editStation()">Add a station</UiButton></div>
      <div v-if="stations.isLoading.value" class="ui-card pad"><UiSkeleton :lines="3" /></div>
      <UiCard v-else-if="!stations.data.value?.length" flush>
        <UiEmptyState :icon="ChefHat" title="No stations yet" description="For example Kitchen for Food and Desserts, and Bar for Drinks. Items in no station's categories print nowhere." />
      </UiCard>
      <UiCard v-else flush>
        <ul class="tickets">
          <li v-for="st in stations.data.value" :key="st.id" class="tk">
            <div class="tk__head">
              <strong>{{ st.name }}</strong>
              <span class="muted">{{ st.categoryIds.length ? st.categoryIds.map((c) => catName.get(c) ?? 'Deleted category').join(', ') : 'No categories: prints nothing' }}</span>
              <UiStatusBadge v-if="st.display" tone="info" label="Kitchen screen" />
              <UiButton size="sm" variant="ghost" class="tk__again" @click="editStation(st)">Edit</UiButton>
            </div>
          </li>
        </ul>
      </UiCard>
    </template>

    <UiModal v-model:open="stOpen" :title="stEditing ? stEditing.name : 'Add a station'" description="Items in the categories ticked print on this station's tickets." size="sm">
      <form class="ui-stack" @submit.prevent="saveStation.mutate(undefined)">
        <UiFormField label="Name" required :error="stErrors.name"><template #default="{ id }"><UiTextInput :id="id" v-model="stForm.name" maxlength="40" autofocus placeholder="e.g. Kitchen, Bar" /></template></UiFormField>
        <fieldset class="cats">
          <legend>Categories</legend>
          <p v-if="!categories.data.value?.length" class="muted small">No categories yet: add them under Stock → Categories.</p>
          <UiCheckbox v-for="c in categories.data.value ?? []" :key="c.id" :model-value="stForm.categoryIds.includes(c.id)" :label="c.name" @update:model-value="(v) => toggleCat(c.id, v)" />
        </fieldset>
        <UiSwitch v-model="stForm.display" label="Show on a kitchen screen" description="Orders appear on a tablet or screen in the kitchen, and cooks tap them when done, instead of printing." />
      </form>
      <template #footer>
        <UiButton v-if="stEditing" class="danger-left" variant="ghost" :loading="removeStation.isPending.value" @click="askRemoveStation">Delete</UiButton>
        <UiButton @click="stOpen = false">Cancel</UiButton>
        <UiButton variant="primary" :loading="saveStation.isPending.value" :disabled="!stForm.name.trim()" @click="saveStation.mutate(undefined)">Save</UiButton>
      </template>
    </UiModal>
    <OpenDrawerModal v-model:open="drawerOpen" />
  </div>
</template>
<style scoped>
.tabs { margin-bottom: var(--space-4); }
.gap { margin-bottom: var(--space-4); }
.printer, .none { display: flex; flex-direction: column; gap: var(--space-4); }
.none p { margin: 0; }
.printer__name, .station__name { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.printer__name svg, .station__name svg { width: 18px; height: 18px; color: var(--primary-text); }
.actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.hint { font-size: var(--text-sm); color: var(--text-muted); }
.stations { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
.station { display: grid; grid-template-columns: minmax(120px, 1fr) minmax(0, 260px); align-items: center; gap: var(--space-2) var(--space-3); }
.station__own { grid-column: 1 / -1; display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; padding-left: 26px; }
.station__own :deep(select) { width: auto; }
@media (max-width: 560px) { .station { grid-template-columns: 1fr; } }
.tickets { list-style: none; margin: 0; padding: 0; }
.tk { padding: var(--space-4) var(--space-5); border-bottom: 1px solid var(--border); }
.tk:last-child { border-bottom: 0; }
.tk.void { background: color-mix(in srgb, var(--danger) 6%, transparent); }
.tk__head { display: flex; align-items: center; gap: var(--space-2) var(--space-3); flex-wrap: wrap; }
.tk__again { margin-left: auto; }
.tk__items { margin: var(--space-2) 0 0; padding-left: var(--space-5); font-size: var(--text-sm); }
.tk__items em { color: var(--text-muted); }
.bar { display: flex; justify-content: flex-end; margin-bottom: var(--space-3); }
.cats { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.cats legend { font-weight: var(--weight-medium); margin-bottom: var(--space-2); }
.err { color: var(--danger-text); font-size: var(--text-sm); margin: var(--space-3) 0 0; }
.small { font-size: var(--text-sm); margin: var(--space-3) 0 0; }
.danger-left { margin-right: auto; color: var(--danger-text); }
.danger-text { color: var(--danger-text); }
.pad { padding: var(--space-5); }
.small-inline { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-sm); }
.ico { width: 16px; height: 16px; }
</style>
