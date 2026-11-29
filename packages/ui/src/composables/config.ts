import { inject, type Component, type InjectionKey } from 'vue';

/**
 * App-provided integration points. The UI library never imports the router
 * or session store directly — the app provides these once at the root.
 */
export interface UiConfig {
  /** Component used to render internal links (e.g. RouterLink). Receives `to`. */
  linkComponent: Component | string;
  /** Permission check (action level). */
  can: (permission: string | string[]) => boolean;
  /** Feature entitlement check. */
  feature: (code: string, level?: 'read' | 'write') => 'full' | 'read_only' | 'none';
  /** Called when a user clicks an upgrade prompt. */
  onUpgrade?: (feature: string) => void;
}

export const UI_CONFIG: InjectionKey<UiConfig> = Symbol('ui-config');

const fallback: UiConfig = { linkComponent: 'a', can: () => true, feature: () => 'full' };
export function useUiConfig(): UiConfig {
  return inject(UI_CONFIG, fallback);
}
