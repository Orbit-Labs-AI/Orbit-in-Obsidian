import { gunzipSync } from "fflate";

declare const ORBIT_WORKERS: Record<string, string | readonly string[]>;

export function compressedBytes(packed: string) {
  if (packed[0] !== "~") {
    const raw = atob(packed), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  const digits = new Uint8Array(128);
  for (let i = 0; i < 91; i++) digits[packed.charCodeAt(i + 2)] = i;
  const padding = packed.charCodeAt(1) - 48;
  const bytes = new Uint8Array(Math.floor((packed.length - 93) * 13 / 16) - padding);
  let value = 0, bits = 0, offset = 0;
  for (let i = 93; i < packed.length; i += 2) {
    const pair = digits[packed.charCodeAt(i)]! + 91 * digits[packed.charCodeAt(i + 1)]!;
    value |= pair << bits;
    bits += 13;
    while (bits >= 8) {
      bytes[offset++] = value;
      value >>>= 8;
      bits -= 8;
    }
  }
  return bytes;
}

export function unpack(packed: string) {
  return gunzipSync(compressedBytes(packed));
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
