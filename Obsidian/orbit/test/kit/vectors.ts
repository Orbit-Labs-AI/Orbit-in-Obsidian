import type { VectorKind, VectorStore } from "../../src/workers/index/vector-store.ts";

/** Vectors as they lie on the disk of one device: what one worker keeps, the next one finds. */
export class VectorDisk {
  readonly homes = new Map<string, { fingerprint: string; readonly notes: Map<string, Int8Array>; readonly items: Map<string, Int8Array> }>();
  isFull = false;
  /** Every read and write waits for this. */
  waits: Promise<unknown> = Promise.resolve();
  size(kind: VectorKind) { let all = 0; for (const home of this.homes.values()) all += home[kind].size; return all; }

  store(): VectorStore {
    let at = "";
    const now = async () => { await this.waits; const home = this.homes.get(at); if (!home) throw new Error("not open"); return home; };
    return {
      open: async (home, fingerprint) => {
        await this.waits;
        at = home;
        if (this.homes.get(home)?.fingerprint !== fingerprint) this.homes.set(home, { fingerprint, notes: new Map(), items: new Map() });
      },
      get: async digests => { const { notes, items } = await now(); return digests.map(digest => notes.get(digest) ?? items.get(digest)); },
      put: async (kind, rows) => { const home = await now(); if (this.isFull) throw new Error("the disk is full"); for (const [digest, vector] of rows) home[kind].set(digest, vector); },
      keep: async (kind, digests) => { const home = await now(); for (const digest of home[kind].keys()) if (!digests.has(digest)) home[kind].delete(digest); },
      forget: async home => { await this.waits; this.homes.delete(home); },
    };
  }
}
export const noVectors = (): VectorStore => new VectorDisk().store();
