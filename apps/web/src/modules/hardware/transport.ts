/**
 * Reaching a printer from the browser (Chrome and Edge): WebUSB for USB printers, Web Serial for serial and
 * USB-serial ones. The browser asks the user to pick a printer once; after that it is found again without
 * asking. Each job opens the printer, sends the bytes and closes it, so several tabs can share one printer.
 */

export type PrinterRef =
  | { kind: 'usb'; vendorId: number; productId: number; serialNumber: string | null; name: string }
  | { kind: 'serial'; usbVendorId: number | null; usbProductId: number | null; name: string; baudRate: number };

// The parts of WebUSB and Web Serial used here (not in TypeScript's DOM types).
interface UsbEndpoint { endpointNumber: number; direction: 'in' | 'out'; type: 'bulk' | 'interrupt' | 'isochronous' }
interface UsbInterface { interfaceNumber: number; alternate: { interfaceClass: number; endpoints: UsbEndpoint[] } }
interface UsbDevice {
  vendorId: number; productId: number; serialNumber?: string | null; productName?: string | null; manufacturerName?: string | null; opened: boolean;
  configuration: { interfaces: UsbInterface[] } | null;
  open(): Promise<void>; close(): Promise<void>; selectConfiguration(n: number): Promise<void>; claimInterface(n: number): Promise<void>; releaseInterface(n: number): Promise<void>;
  transferOut(endpoint: number, data: BufferSource): Promise<{ status: string }>;
}
interface Usb { requestDevice(o: { filters: object[] }): Promise<UsbDevice>; getDevices(): Promise<UsbDevice[]> }
interface SerialPort {
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  open(o: { baudRate: number }): Promise<void>; close(): Promise<void>; writable: WritableStream<Uint8Array> | null;
}
interface Serial { requestPort(): Promise<SerialPort>; getPorts(): Promise<SerialPort[]> }

const nav = () => (typeof navigator === 'undefined' ? {} : navigator) as { usb?: Usb; serial?: Serial };
export const usbSupported = () => !!nav().usb;
export const serialSupported = () => !!nav().serial;

const usbName = (d: UsbDevice) => [d.manufacturerName, d.productName].filter(Boolean).join(' ').trim() || `USB printer ${hex(d.vendorId)}:${hex(d.productId)}`;
const hex = (n: number) => n.toString(16).padStart(4, '0');

/** Ask the user to pick a USB printer (the browser shows its list). */
export async function chooseUsb(): Promise<PrinterRef> {
  const d = await nav().usb!.requestDevice({ filters: [] });
  return { kind: 'usb', vendorId: d.vendorId, productId: d.productId, serialNumber: d.serialNumber ?? null, name: usbName(d) };
}

/** Ask the user to pick a serial port (COM port) with a printer on it. */
export async function chooseSerial(baudRate = 9600): Promise<PrinterRef> {
  const p = await nav().serial!.requestPort();
  const info = p.getInfo();
  return { kind: 'serial', usbVendorId: info.usbVendorId ?? null, usbProductId: info.usbProductId ?? null, name: info.usbVendorId ? `Serial printer ${hex(info.usbVendorId)}:${hex(info.usbProductId ?? 0)}` : 'Serial printer', baudRate };
}

/** The same printer, as two references to it. */
export const samePrinter = (a: PrinterRef | null | undefined, b: PrinterRef | null | undefined) => !!a && !!b && refKey(a) === refKey(b);
export const refKey = (r: PrinterRef) => (r.kind === 'usb' ? `usb:${r.vendorId}:${r.productId}:${r.serialNumber ?? ''}` : `serial:${r.usbVendorId ?? ''}:${r.usbProductId ?? ''}`);

export class PrinterUnavailable extends Error {}

async function findUsb(ref: Extract<PrinterRef, { kind: 'usb' }>) {
  const usb = nav().usb;
  if (!usb) throw new PrinterUnavailable('This browser cannot reach USB printers. Use Chrome or Edge.');
  const list = await usb.getDevices();
  const d = list.find((x) => x.vendorId === ref.vendorId && x.productId === ref.productId && (!ref.serialNumber || x.serialNumber === ref.serialNumber));
  if (!d) throw new PrinterUnavailable(`${ref.name} is not connected. Check its cable and power, or connect it again.`);
  return d;
}

async function writeUsb(ref: Extract<PrinterRef, { kind: 'usb' }>, data: Uint8Array) {
  const d = await findUsb(ref);
  if (!d.opened) await d.open();
  if (!d.configuration) await d.selectConfiguration(1);
  const ifaces = d.configuration!.interfaces;
  const iface = ifaces.find((i) => i.alternate.interfaceClass === 7 && outOf(i)) ?? ifaces.find((i) => outOf(i));
  if (!iface) throw new PrinterUnavailable(`${ref.name} does not take print jobs over USB.`);
  const ep = outOf(iface)!;
  try {
    await d.claimInterface(iface.interfaceNumber);
  } catch {
    throw new PrinterUnavailable(`${ref.name} is in use by another program (on Windows, its own driver). Try it as a serial printer, or remove the driver.`);
  }
  try {
    for (let i = 0; i < data.length; i += 16_384) await d.transferOut(ep.endpointNumber, data.slice(i, i + 16_384));
  } finally {
    await d.releaseInterface(iface.interfaceNumber).catch(() => undefined);
    await d.close().catch(() => undefined);
  }
}
const outOf = (i: UsbInterface) => i.alternate.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');

async function writeSerial(ref: Extract<PrinterRef, { kind: 'serial' }>, data: Uint8Array) {
  const serial = nav().serial;
  if (!serial) throw new PrinterUnavailable('This browser cannot reach serial printers. Use Chrome or Edge.');
  const ports = await serial.getPorts();
  const port = ports.find((p) => { const i = p.getInfo(); return (i.usbVendorId ?? null) === ref.usbVendorId && (i.usbProductId ?? null) === ref.usbProductId; }) ?? (ports.length === 1 ? ports[0] : undefined);
  if (!port) throw new PrinterUnavailable(`${ref.name} is not connected. Check its cable and power, or connect it again.`);
  await port.open({ baudRate: ref.baudRate });
  try {
    const w = port.writable!.getWriter();
    try {
      await w.write(data);
    } finally {
      w.releaseLock();
    }
  } finally {
    await port.close().catch(() => undefined);
  }
}

// One job at a time per printer, so a kitchen ticket never cuts into a receipt.
const queues = new Map<string, Promise<unknown>>();
/** Send a print job to a printer. */
export function send(ref: PrinterRef, data: Uint8Array): Promise<void> {
  const key = refKey(ref);
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => (ref.kind === 'usb' ? writeUsb(ref, data) : writeSerial(ref, data)));
  queues.set(key, run);
  return run;
}
