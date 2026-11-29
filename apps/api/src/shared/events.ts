import type { DbExecutor } from '@bms/database';
import type { ServiceScope } from './context';

/**
 * In-process domain events dispatched synchronously INSIDE the publishing
 * transaction. Modules integrate without depending on each other: e.g. Sales
 * publishes `sale.completed` and the Finance module (when entitled) posts the
 * journal in the same transaction — a failed posting rolls back the sale.
 */
export interface DomainEvents {
  'sale.completed': { saleId: string };
  'sale.voided': { saleId: string };
  'sale.refunded': { saleId: string; refundId: string };
  'stock.operation_posted': { operationId: string; operationType: string };
  'stock.count_completed': { countId: string };
}
export type DomainEventName = keyof DomainEvents;
export type DomainEventHandler<K extends DomainEventName> = (tx: DbExecutor, scope: ServiceScope, payload: DomainEvents[K]) => Promise<void>;

const handlers = new Map<DomainEventName, DomainEventHandler<never>[]>();

export function subscribe<K extends DomainEventName>(event: K, handler: DomainEventHandler<K>): void {
  handlers.set(event, [...(handlers.get(event) ?? []), handler as unknown as DomainEventHandler<never>]);
}

export async function publish<K extends DomainEventName>(tx: DbExecutor, scope: ServiceScope, event: K, payload: DomainEvents[K]): Promise<void> {
  for (const handler of (handlers.get(event) ?? []) as unknown as DomainEventHandler<K>[]) {
    await handler(tx, scope, payload);
  }
}
