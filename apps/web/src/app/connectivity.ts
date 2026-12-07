import { ref } from 'vue';

/**
 * Whether the server can be reached. `navigator.onLine` only knows about the network cable or Wi-Fi; a
 * request that fails to connect also counts as offline, until a health check succeeds again.
 */
export const online = ref(typeof navigator === 'undefined' ? true : navigator.onLine);
const listeners = new Set<() => void>();
/** Called every time the connection comes back. */
export const onReconnect = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

let timer: ReturnType<typeof setInterval> | undefined;
function setOnline(value: boolean) {
  if (online.value === value) return;
  online.value = value;
  if (value) {
    clearInterval(timer);
    timer = undefined;
    for (const fn of listeners) fn();
  } else if (!timer) {
    timer = setInterval(() => void probe(), 10_000);
  }
}

/** A cheap request that tells whether the server answers. */
export async function probe(): Promise<boolean> {
  try {
    const res = await fetch('/api/v1/health', { cache: 'no-store' });
    setOnline(res.ok || res.status < 500);
  } catch {
    setOnline(false);
  }
  return online.value;
}

/** The API client reports every request's outcome. */
export const reportNetworkError = () => setOnline(false);
export const reportReachable = () => setOnline(true);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void probe());
  window.addEventListener('offline', () => setOnline(false));
}
