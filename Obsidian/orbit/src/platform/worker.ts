import { gunzipSync } from "fflate";

declare const ORBIT_WORKERS: Record<string, string>;
const sources = new Map<string, Blob>();

export function unpack(packed: string) {
  const raw = atob(packed), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return gunzipSync(bytes);
}

function workerSource(id: string): Blob {
  const cached = sources.get(id);
  if (cached) return cached;
  const packed = ORBIT_WORKERS[id];
  if (typeof packed !== "string") throw new Error(`Unknown worker: ${id}`);
  const source = new Blob([unpack(packed)], { type: "text/javascript" });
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
