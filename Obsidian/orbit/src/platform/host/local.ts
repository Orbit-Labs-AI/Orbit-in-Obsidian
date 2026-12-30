export interface Local {
  read(keys: readonly string[]): Promise<ReadonlyMap<string, unknown>>;
  write(put: ReadonlyMap<string, unknown>, remove?: readonly string[]): Promise<void>;
  keys(prefix: string): Promise<readonly string[]>;
}

const store = "local";

export function database(lost: () => void, signal: AbortSignal, blocked: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const opening = indexedDB.open("orbit:profile", 1);
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    opening.onblocked = () => { if (!signal.aborted) blocked(); };
    opening.onupgradeneeded = () => {
      if (signal.aborted) opening.transaction?.abort();
      else opening.result.createObjectStore(store);
    };
    opening.onerror = () => { signal.removeEventListener("abort", stop); reject(opening.error); };
    opening.onsuccess = () => {
      signal.removeEventListener("abort", stop);
      const db = opening.result;
      if (signal.aborted) return db.close();
      db.onversionchange = () => { db.close(); lost(); };
      db.onclose = lost;
      resolve(db);
    };
  });
}

export function local(db: IDBDatabase, image: string, failed: (error: unknown) => void): Local {
  const prefix = image + "/";
  function run<T>(mode: IDBTransactionMode, work: (records: IDBObjectStore) => T): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode, { durability: "strict" });
      tx.onabort = () => reject(tx.error);
      try {
        const value = work(tx.objectStore(store));
        tx.oncomplete = () => resolve(value);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    }).catch(error => {
      if (error?.name !== "DataCloneError") failed(error);
      throw error;
    });
  }
  return {
    read(keys) {
      return run("readonly", records => {
        const data = new Map<string, unknown>();
        for (const key of keys) {
          const request = records.getAll(prefix + key);
          request.onsuccess = () => { if (request.result.length) data.set(key, request.result[0]); };
        }
        return data;
      });
    },
    write(put, remove = []) {
      return run("readwrite", records => {
        for (const key of remove) records.delete(prefix + key);
        for (const [key, value] of put) records.put(value, prefix + key);
        records.transaction.commit();
      });
    },
    keys(start) {
      return run("readonly", records => {
        const keys: string[] = [];
        const lower = prefix + start;
        let last = lower.length - 1;
        while (lower.charCodeAt(last) === 0xffff) last--;
        const upper = lower.slice(0, last) + String.fromCharCode(lower.charCodeAt(last) + 1);
        const request = records.getAllKeys(IDBKeyRange.bound(lower, upper, false, true));
        request.onsuccess = () => {
          for (const key of request.result) if (typeof key === "string") keys.push(key.slice(prefix.length));
        };
        return keys;
      });
    },
  };
}
