/**
 * Zero-dependency typed IndexedDB wrapper for the My-Day browser vault.
 *
 * Deliberately tiny (~90 lines): open/upgrade, a transaction helper, and per-store
 * CRUD. Every store is keyed; indexes are declared in VAULT_STORES below.
 */

export interface StoreSpec {
  name: string;
  keyPath: string;
  autoIncrement?: boolean;
  indexes?: { name: string; keyPath: string | string[] }[];
}

export const DB_NAME = "myday-vault";
export const DB_VERSION = 1;

export interface VaultStores {
  user_profile: unknown;
  life_events: unknown;
  nutrition_logs: unknown;
  weight_logs: unknown;
  goals: unknown;
  config_files: unknown;
  agent_approvals: unknown;
  agent_audit_log: unknown;
  meta: unknown;
}

export const VAULT_STORES: StoreSpec[] = [
  { name: "user_profile", keyPath: "id" },
  { name: "life_events", keyPath: "id", autoIncrement: true, indexes: [{ name: "by_date", keyPath: "date" }, { name: "by_category", keyPath: "category" }] },
  { name: "nutrition_logs", keyPath: "id", autoIncrement: true, indexes: [{ name: "by_date", keyPath: "date" }] },
  { name: "weight_logs", keyPath: "id", autoIncrement: true, indexes: [{ name: "by_date", keyPath: "date" }] },
  { name: "goals", keyPath: "id", autoIncrement: true },
  { name: "config_files", keyPath: "name" },
  { name: "agent_approvals", keyPath: "id", autoIncrement: true, indexes: [{ name: "by_status", keyPath: "status" }] },
  { name: "agent_audit_log", keyPath: "id", autoIncrement: true, indexes: [{ name: "by_created", keyPath: "created_at" }] },
  { name: "meta", keyPath: "key" },
];

type Handler<T> = (store: IDBObjectStore) => IDBRequest<T>;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const spec of VAULT_STORES) {
        const store = db.objectStoreNames.contains(spec.name)
          ? req.transaction!.objectStore(spec.name)
          : db.createObjectStore(spec.name, {
              keyPath: spec.keyPath,
              autoIncrement: spec.autoIncrement ?? false,
            });
        for (const idx of spec.indexes ?? []) {
          if (!store.indexNames.contains(idx.name)) {
            store.createIndex(idx.name, idx.keyPath);
          }
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
    req.onblocked = () => reject(new Error("IndexedDB open blocked"));
  });
}

function reqAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

/** Run one readwrite transaction and commit it. */
export async function tx<T>(
  storeName: string,
  handler: Handler<T>
): Promise<T> {
  const db = await openDb();
  try {
    const transaction = db.transaction(storeName, "readwrite");
    const request = handler(transaction.objectStore(storeName));
    const result = await reqAsPromise(request);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB tx failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB tx aborted"));
    });
    return result;
  } finally {
    db.close();
  }
}

/** Run a readonly transaction. */
export async function readonly<T>(
  storeName: string,
  handler: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  try {
    const transaction = db.transaction(storeName, "readonly");
    const request = handler(transaction.objectStore(storeName));
    const result = await reqAsPromise(request);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB tx failed"));
    });
    return result;
  } finally {
    db.close();
  }
}

export function getAll<T>(storeName: string): Promise<T[]> {
  return readonly(storeName, (s) => s.getAll() as IDBRequest<T[]>);
}

export function put<T>(storeName: string, value: T): Promise<IDBValidKey> {
  return tx(storeName, (s) => s.put(value as unknown as never));
}

export function get<T>(storeName: string, key: IDBValidKey): Promise<T | undefined> {
  return readonly(storeName, (s) => s.get(key) as IDBRequest<T | undefined>);
}

export function del(storeName: string, key: IDBValidKey): Promise<undefined> {
  return tx(storeName, (s) => s.delete(key));
}

export function clear(storeName: string): Promise<undefined> {
  return tx(storeName, (s) => s.clear());
}

export function count(storeName: string): Promise<number> {
  return readonly(storeName, (s) => s.count());
}

/** True when IndexedDB is usable in this browser context (blocked modes, private windows). */
export async function idbAvailable(): Promise<boolean> {
  try {
    if (typeof indexedDB === "undefined") return false;
    const db = await openDb();
    db.close();
    return true;
  } catch {
    return false;
  }
}
