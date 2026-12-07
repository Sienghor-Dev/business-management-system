/**
 * A small IndexedDB store on the device (offline selling): `kv` holds the catalogue snapshot per business;
 * `queue` holds sales made offline until the server has them. IndexedDB survives reloads and restarts.
 */
const DB_NAME = 'bms-offline';
const VERSION = 1;

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

function run<T>(store: 'kv' | 'queue', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const tx = d.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export const kvGet = <T>(key: string) => run<T | undefined>('kv', 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
export const kvSet = (key: string, value: unknown) => run('kv', 'readwrite', (s) => s.put(value, key)).then(() => undefined);
export const kvDelete = (key: string) => run('kv', 'readwrite', (s) => s.delete(key)).then(() => undefined);

export const queueAll = <T>() => run<T[]>('queue', 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
export const queuePut = <T extends { key: string }>(item: T) => run('queue', 'readwrite', (s) => s.put(item)).then(() => undefined);
export const queueDelete = (key: string) => run('queue', 'readwrite', (s) => s.delete(key)).then(() => undefined);
