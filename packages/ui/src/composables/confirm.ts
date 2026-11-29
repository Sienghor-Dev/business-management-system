import { reactive } from 'vue';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  /** Require the user to type a reason (stored in audit logs by callers). */
  requireReason?: boolean;
  reasonLabel?: string;
}
interface Pending extends ConfirmOptions {
  resolve: (value: { confirmed: boolean; reason: string }) => void;
}

export const confirmState = reactive<{ current: Pending | null }>({ current: null });

/** Promise-based confirmation dialog (rendered by <UiConfirmHost/>). */
export function useConfirm() {
  return (options: ConfirmOptions) =>
    new Promise<{ confirmed: boolean; reason: string }>((resolve) => {
      confirmState.current?.resolve({ confirmed: false, reason: '' });
      confirmState.current = { ...options, resolve };
    });
}
