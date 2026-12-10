import { parseWeight, type Weight } from './scale-parse';

/** A scale on a serial (or USB-serial) port, and how to ask it for the weight. */
export interface ScaleSetup {
  usbVendorId: number | null;
  usbProductId: number | null;
  name: string;
  baudRate: number;
  /** Sent to ask for the weight ("W" on many scales); empty for scales that send it all the time. */
  request: string;
}

interface Port {
  getInfo(): { usbVendorId?: number; usbProductId?: number };
  open(o: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}
interface Serial { requestPort(): Promise<Port>; getPorts(): Promise<Port[]> }
const serial = () => (typeof navigator === 'undefined' ? undefined : (navigator as { serial?: Serial }).serial);
export const scaleSupported = () => !!serial();

export class ScaleUnavailable extends Error {}

/** Ask the user to pick the scale's port (the browser shows its list). */
export async function chooseScale(baudRate = 9600): Promise<ScaleSetup> {
  const p = await serial()!.requestPort();
  const i = p.getInfo();
  const hex = (n: number) => n.toString(16).padStart(4, '0');
  return { usbVendorId: i.usbVendorId ?? null, usbProductId: i.usbProductId ?? null, name: i.usbVendorId ? `Scale ${hex(i.usbVendorId)}:${hex(i.usbProductId ?? 0)}` : 'Serial scale', baudRate, request: 'W' };
}

const STX = String.fromCharCode(2);
const ETX = String.fromCharCode(3);
let busy: Promise<unknown> = Promise.resolve();

/**
 * Read a steady weight: opens the port, asks for the weight (if the scale needs asking), and waits up to
 * `timeoutMs` for a stable reading. Closes the port afterwards, so the scale can be shared with other tabs.
 */
export function readWeight(setup: ScaleSetup, timeoutMs = 4000): Promise<Weight> {
  const run = busy.catch(() => undefined).then(() => read(setup, timeoutMs));
  busy = run;
  return run;
}

async function read(setup: ScaleSetup, timeoutMs: number): Promise<Weight> {
  const s = serial();
  if (!s) throw new ScaleUnavailable('This browser cannot reach a scale. Use Chrome or Edge.');
  const ports = await s.getPorts();
  const port = ports.find((p) => { const i = p.getInfo(); return (i.usbVendorId ?? null) === setup.usbVendorId && (i.usbProductId ?? null) === setup.usbProductId; }) ?? (ports.length === 1 ? ports[0] : undefined);
  if (!port) throw new ScaleUnavailable(`${setup.name} is not connected. Check its cable, or connect it again on the Printers page.`);
  await port.open({ baudRate: setup.baudRate });
  const reader = port.readable!.getReader();
  const timer = setTimeout(() => void reader.cancel().catch(() => undefined), timeoutMs);
  let last: Weight | null = null;
  try {
    const ask = async () => {
      if (!setup.request || !port.writable) return;
      const w = port.writable.getWriter();
      try {
        await w.write(new TextEncoder().encode(`${setup.request}\r\n`));
      } finally {
        w.releaseLock();
      }
    };
    await ask();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Lines end with CR/LF; some scales frame them with STX (2) and ETX (3) instead.
      const lines = [...buffer].map((ch) => (ch === STX || ch === ETX ? '\n' : ch)).join('').split(/[\r\n]+/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const w = parseWeight(line);
        if (!w) continue;
        last = w;
        if (w.stable) return w;
      }
      if (last && !last.stable) await ask();
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
    await port.close().catch(() => undefined);
  }
  throw new ScaleUnavailable(last ? 'The weight did not settle. Keep the item still on the scale and try again.' : `No weight came from ${setup.name}. Check its settings (speed ${setup.baudRate}).`);
}
