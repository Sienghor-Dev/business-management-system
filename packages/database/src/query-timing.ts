import type { Sql } from 'postgres';

/**
 * Called when a query starts executing; returns the function to call once it settles.
 * The caller owns the clock and the bookkeeping (apps/api: per-request Server-Timing).
 */
export type QueryTimer = () => () => void;

/**
 * Wrap a postgres.js client so every query Drizzle (and Better Auth, through Drizzle) sends
 * through it reports start and end to `onQuery`. Observation only:
 *
 * - The same query objects are returned and awaited; arguments, results and errors pass
 *   through unchanged. Only `then` is wrapped, on the query instance.
 * - Transactions and savepoints run exactly as before; the transaction-scoped client handed
 *   to the callback is wrapped the same way, so queries inside transactions are timed too.
 * - Everything else (options, parsers, end, …) is the original client (Proxy pass-through),
 *   so Drizzle's parser setup still configures the real client.
 *
 * What one measurement covers ("query wait", not pure PostgreSQL execution): from the moment the
 * driver is asked for the result (postgres.js starts a query on its first `then`) until the result
 * or error arrives. Where they apply, that includes waiting for a free pooled connection, opening
 * one (TCP + Hyperdrive, and a Neon wake-up when the compute is suspended), the Hyperdrive and
 * network round trips, and PostgreSQL processing while the result is awaited. This wrapper
 * reports them together.
 *
 * Not timed: the transaction lease and the BEGIN/COMMIT/ROLLBACK/SAVEPOINT statements postgres.js
 * sends itself (its internal control path does not go through `unsafe`).
 *
 * postgres.js 4.x also publishes diagnostics channels (`postgres:query` with queued/sent/firstByte/
 * complete times, `postgres:connect`, `postgres:pool`, `postgres:transaction`) that can separate
 * connection and pool wait from the round trip. Moving to them is a separate, deferred task.
 */
export function timedClient(client: Sql, onQuery: QueryTimer): Sql {
  return new Proxy(client, {
    get(target, prop) {
      if (prop === 'unsafe') {
        return (...args: Parameters<Sql['unsafe']>) => timeQuery(target.unsafe(...args), onQuery);
      }
      if (prop === 'begin' || prop === 'savepoint') {
        const method = Reflect.get(target, prop) as ((...a: unknown[]) => unknown) | undefined;
        if (typeof method !== 'function') return method;
        return (...args: unknown[]) => {
          const last = args.length - 1;
          const callback = args[last];
          if (typeof callback === 'function') args[last] = (tx: Sql) => callback(timedClient(tx, onQuery));
          return method.apply(target, args);
        };
      }
      return Reflect.get(target, prop);
    },
  });
}

/** Wrap the query's own `then`: the first call (the one that starts the query) is timed. */
function timeQuery<Q extends PromiseLike<unknown>>(query: Q, onQuery: QueryTimer): Q {
  const then = query.then;
  let timed = false;
  Object.defineProperty(query, 'then', {
    configurable: true,
    writable: true,
    value(this: Q, onFulfilled?: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) {
      if (timed) return then.call(this, onFulfilled, onRejected);
      timed = true;
      const done = onQuery();
      return then.call(
        this,
        (value) => {
          done();
          return onFulfilled ? onFulfilled(value) : value;
        },
        (error) => {
          done();
          if (onRejected) return onRejected(error);
          throw error;
        },
      );
    },
  });
  return query;
}
