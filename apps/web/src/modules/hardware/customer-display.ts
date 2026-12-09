/**
 * Customer display (Pro): a second window of the till, on a screen facing the customer, showing the items,
 * the total and, after payment, the change. The till and the display talk through the browser
 * (BroadcastChannel), so the display needs no server and works offline; both must be on the same computer.
 */
export interface DisplayLine { name: string; detail: string; quantity: string; lineTotal: string }
export type DisplayMessage =
  | { kind: 'idle'; business: string }
  | { kind: 'cart'; business: string; currency: string; lines: DisplayLine[]; discountTotal: string; taxTotal: string; total: string; totalInSecond: string | null; secondCurrency: string | null; customerName: string | null }
  | { kind: 'paid'; business: string; currency: string; total: string; paid: { amount: string; currency: string }[]; change: { amount: string; currency: string }[] }
  /** The display asks the till for what to show (when it opens). */
  | { kind: 'hello' };

const channelName = (orgId: string) => `bms-customer-display:${orgId}`;

export function openDisplayChannel(orgId: string, onMessage: (m: DisplayMessage) => void) {
  if (typeof BroadcastChannel === 'undefined') return { post: () => undefined, close: () => undefined };
  const ch = new BroadcastChannel(channelName(orgId));
  ch.onmessage = (e: MessageEvent<DisplayMessage>) => onMessage(e.data);
  return {
    post: (m: DisplayMessage) => ch.postMessage(JSON.parse(JSON.stringify(m)) as DisplayMessage),
    close: () => ch.close(),
  };
}

/** Open (or bring forward) the customer display window; drag it onto the customer's screen. */
export function openDisplayWindow() {
  return window.open('/customer-display', 'bms-customer-display', 'popup,width=1024,height=768');
}
