import type { DbExecutor } from '@bms/database';
import type { EntitlementSnapshot } from '../../../shared/context';

/**
 * Called inside the subscription transaction whenever a business's entitlements change, so other
 * modules can react (access control installs module role templates such as Accountant). Implemented
 * by access control and wired in the composition root (`modules/integrations.ts`) — subscriptions
 * never imports access control, which is what kept the platform-core cycle alive (audit F-16).
 */
export type EntitlementChangeHandler = (tx: DbExecutor, organizationId: string, entitlements: EntitlementSnapshot) => Promise<void>;

let entitlementChangeHandler: EntitlementChangeHandler | null = null;

export function registerEntitlementChangeHandler(handler: EntitlementChangeHandler) {
  entitlementChangeHandler = handler;
}

/** Fails closed: a plan change without the handler would silently skip role provisioning. */
export function getEntitlementChangeHandler(): EntitlementChangeHandler {
  if (!entitlementChangeHandler) throw new Error('Subscriptions: no entitlement change handler is registered (call registerModuleIntegrations())');
  return entitlementChangeHandler;
}
