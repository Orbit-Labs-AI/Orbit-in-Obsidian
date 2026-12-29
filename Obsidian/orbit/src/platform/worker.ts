import { gunzipSync } from "fflate";

declare const ORBIT_WORKERS: Record<string, string | readonly string[]>;

export function unpack(packed: string) {
  const raw = atob(packed), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return gunzipSync(bytes);
}

class WorkerSources {
  readonly #sources = new Map<string, Blob>();

  get(id: string): Blob {
    const cached = this.#sources.get(id);
    if (cached) return cached;
    const packed = ORBIT_WORKERS[id];
    if (typeof packed !== "string" && !Array.isArray(packed)) throw new Error(`Unknown worker: ${id}`);
    const parts = typeof packed === "string" ? [unpack(packed)] : packed.map((part, index) => index % 2 ? part : unpack(part));
    const source = new Blob(parts, { type: "text/javascript" });
    this.#sources.set(id, source);
    return source;
  }
}

const sources = new WorkerSources();

export function startWorker(id: string): Worker {
  const url = URL.createObjectURL(sources.get(id));
  try {
    return new Worker(url, { name: id, type: "module" });
  } finally {
    URL.revokeObjectURL(url);
  }
}
