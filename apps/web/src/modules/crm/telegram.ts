import { ref } from 'vue';
import { api } from '@/app/api';
import type { CustomerMessage } from '@/app/types';

/**
 * Send a Telegram message to all its recipients: the server sends a batch per call (Cloudflare limits the calls
 * one request may make), and says when Telegram wants it to slow down. `progress` follows along.
 */
export function useMessageSender() {
  const progress = ref<CustomerMessage | null>(null);
  const sending = ref(false);
  async function send(id: string) {
    sending.value = true;
    try {
      for (let i = 0; i < 400; i++) {
        const r = (await api.post<{ data: CustomerMessage }>(`/customer-messages/${id}/send`)).data;
        progress.value = r;
        if (!r.pending) return r;
        if (r.retryAfter) await new Promise((res) => setTimeout(res, Math.min(r.retryAfter!, 30) * 1000));
      }
      return progress.value!;
    } finally {
      sending.value = false;
    }
  }
  return { progress, sending, send };
}
