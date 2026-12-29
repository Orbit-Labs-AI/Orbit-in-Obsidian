export type VectorKind = "notes" | "items";
/** Vectors by the digest of the words they were made from, on this device alone. No words, names or paths are in it. */
export interface VectorStore {
  /** Those of another fingerprint can't be compared with these and go. */
  open(home: string, fingerprint: string): Promise<void>;
  get(digests: readonly string[]): Promise<readonly (Int8Array | undefined)[]>;
  put(kind: VectorKind, rows: readonly (readonly [digest: string, vector: Int8Array])[]): Promise<void>;
  /** All others of this kind go: no vector outlives the words it was made from. */
  keep(kind: VectorKind, digests: ReadonlySet<string>): Promise<void>;
  forget(home: string): Promise<void>;
}

const kinds: readonly VectorKind[] = ["notes", "items"];
const nameOf = (home: string) => `orbit:vectors:${home}`;
const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export function vectorStore(): VectorStore {
  let db: IDBDatabase | undefined;
  const run = <T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => T): Promise<T> => new Promise((resolve, reject) => {
    const tx = db!.transaction([...kinds, "about"], mode), value = work(tx);
    tx.oncomplete = () => resolve(value);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
  return {
    async open(home, fingerprint) {
      db?.close();
      const opening = indexedDB.open(nameOf(home), 1);
      opening.onupgradeneeded = () => { for (const name of [...kinds, "about"]) opening.result.createObjectStore(name); };
      db = await done(opening);
      const found = await run("readonly", tx => tx.objectStore("about").get("fingerprint"));
      if (found.result === fingerprint) return;
      await run("readwrite", tx => {
        for (const kind of kinds) tx.objectStore(kind).clear();
        tx.objectStore("about").put(fingerprint, "fingerprint");
      });
    },
    async get(digests) {
      const asked = await run("readonly", tx => digests.map(digest => kinds.map(kind => tx.objectStore(kind).get(digest) as IDBRequest<Int8Array | undefined>)));
      return asked.map(both => both.find(({ result }) => result)?.result);
    },
    async put(kind, rows) { await run("readwrite", tx => { for (const [digest, vector] of rows) tx.objectStore(kind).put(vector, digest); }); },
    async keep(kind, digests) {
      const { result } = await run("readonly", tx => tx.objectStore(kind).getAllKeys());
      const gone = result.filter(key => !digests.has(String(key)));
      if (gone.length) await run("readwrite", tx => { for (const key of gone) tx.objectStore(kind).delete(key); });
    },
    async forget(home) {
      db?.close();
      db = undefined;
      await done(indexedDB.deleteDatabase(nameOf(home)));
    },
  };
}
