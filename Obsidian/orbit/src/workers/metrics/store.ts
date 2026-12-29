import type { Memory } from "../../contracts/metrics.ts";

export type Batch = Map<string, unknown>;

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class Store {
  readonly #db: IDBDatabase | undefined;
  readonly memory?: Memory;

  constructor(db?: IDBDatabase, memory?: Memory) {
    this.#db = db;
    if (!db) this.memory = memory ?? new Map();
  }

  static async open(name: string, memory?: Memory) {
    if (memory) return new Store(undefined, memory);
    try {
      if (!globalThis.indexedDB) return new Store();
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("counts");
      const db = await result(request);
      db.onversionchange = () => db.close();
      return new Store(db);
    } catch {
      return new Store();
    }
  }

  close() { this.#db?.close(); }

  async get<T>(key: string): Promise<T | undefined> {
    if (this.memory) return this.memory.get(key) as T | undefined;
    return result<T>(this.#db!.transaction("counts").objectStore("counts").get(key));
  }

  async range<T>(prefix: string, from = "", to = ""): Promise<Map<string, T>> {
    const low = prefix + from, high = prefix + to + "\uffff";
    if (this.memory) return new Map([...this.memory].filter(([k]) => k >= low && k <= high)) as Map<string, T>;
    const store = this.#db!.transaction("counts").objectStore("counts"), range = IDBKeyRange.bound(low, high);
    const [keys, values] = await Promise.all([result(store.getAllKeys(range)), result(store.getAll(range))]);
    return new Map(keys.map((k, i) => [String(k), values[i] as T]));
  }

  async write(batch: Batch) {
    if (this.memory) {
      for (const [key, value] of batch) {
        if (value === undefined) this.memory.delete(key);
        else this.memory.set(key, structuredClone(value));
      }
      return;
    }
    const tx = this.#db!.transaction("counts", "readwrite"), store = tx.objectStore("counts");
    for (const [key, value] of batch) {
      if (value === undefined) store.delete(key);
      else store.put(value, key);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
}
