import { unpackBytes } from "../shared/packed.ts";

declare const ORBIT_WORKERS: Record<string, string>;
const sources = new Map<string, Blob>();

function workerSource(id: string): Blob {
  const cached = sources.get(id);
  if (cached) return cached;
  const packed = ORBIT_WORKERS[id];
  if (typeof packed !== "string") throw new Error(`Unknown worker: ${id}`);
  const source = new Blob([new Uint8Array(unpackBytes(packed))], { type: "text/javascript" });
  sources.set(id, source);
  return source;
}

export function startWorker(id: string): Worker {
  const url = URL.createObjectURL(workerSource(id));
  try {
    return new Worker(url, { name: id, type: "module" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
