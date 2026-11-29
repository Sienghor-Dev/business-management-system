import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/vue-query';
import { useToast } from '@bms/ui';
import { ApiError, errorMessage } from './api';
import { useSession } from './session';

/** Tenant-scoped query: the active organization is always part of the cache key. */
export function useApiQuery<T>(key: MaybeRefOrGetter<unknown[]>, fn: () => Promise<T>, options: { enabled?: MaybeRefOrGetter<boolean>; keepPrevious?: boolean; refetchInterval?: number } = {}) {
  const session = useSession();
  return useQuery({
    queryKey: computed(() => [session.organizationId, ...toValue(key)] as QueryKey),
    queryFn: fn,
    enabled: computed(() => (options.enabled === undefined ? true : toValue(options.enabled))),
    placeholderData: options.keepPrevious ? keepPreviousData : undefined,
    refetchInterval: options.refetchInterval,
  });
}

export function useApiMutation<TVars, TResult>(
  fn: (vars: TVars) => Promise<TResult>,
  opts: { success?: string | ((r: TResult) => string); invalidate?: unknown[][]; onSuccess?: (r: TResult, v: TVars) => void; silentError?: boolean } = {},
) {
  const qc = useQueryClient();
  const toast = useToast();
  const session = useSession();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, vars) => {
      for (const k of opts.invalidate ?? []) await qc.invalidateQueries({ queryKey: [session.organizationId, ...k] });
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(result) : opts.success);
      opts.onSuccess?.(result, vars);
    },
    onError: (err) => {
      if (opts.silentError) return;
      if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length) toast.error('Please fix the highlighted fields', err.message);
      else toast.error(err instanceof ApiError && err.isLocked ? 'Upgrade required' : 'Action failed', errorMessage(err));
    },
  });
}

/** Map API validation errors onto form fields. */
export function fieldErrors(err: unknown): Record<string, string> {
  return err instanceof ApiError ? err.fieldErrors : {};
}
