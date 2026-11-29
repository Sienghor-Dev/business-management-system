import { reactive } from 'vue';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';
export interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
  timeout: number;
}

const state = reactive<{ toasts: Toast[] }>({ toasts: [] });
let seq = 0;

function push(tone: ToastTone, title: string, description?: string, timeout = tone === 'error' ? 7000 : 4000) {
  const id = ++seq;
  state.toasts.push({ id, tone, title, description, timeout });
  if (state.toasts.length > 4) state.toasts.shift();
  if (timeout > 0) setTimeout(() => dismiss(id), timeout);
  return id;
}
function dismiss(id: number) {
  const i = state.toasts.findIndex((t) => t.id === id);
  if (i >= 0) state.toasts.splice(i, 1);
}

export const toastState = state;
export function useToast() {
  return {
    success: (title: string, description?: string) => push('success', title, description),
    error: (title: string, description?: string) => push('error', title, description),
    info: (title: string, description?: string) => push('info', title, description),
    warning: (title: string, description?: string) => push('warning', title, description),
    dismiss,
  };
}
