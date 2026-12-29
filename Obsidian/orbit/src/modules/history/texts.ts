import type { NoteSource, SourceId, VersionText } from "../../contracts/history.ts";
import { FileText } from "../../shared/markdown/text.ts";
import { hash } from "../../shared/markdown/units.ts";

export const MAX_TEXT_CHARS = 1_048_576;
export const DEFAULT_MAX_CACHE_BYTES = 16 * 1024 * 1024;

export interface CachedText {
  readonly text: string;
  readonly version: string;
  readonly bytes: number;
}

export type ReadOutcome =
  | { readonly is: "text"; readonly text: string; readonly version: string }
  | { readonly is: "deleted" | "too-large" | "gone" | "unreadable" };

export interface TextRequest {
  readonly source: SourceId;
  readonly id: string;
  readonly path: string;
}

export function textVersionOf(raw: string): string {
  return hash(new FileText(raw).text, 10);
}

export function textCacheKey(source: SourceId, id: string, path: string): string {
  return source + "\0" + id + "\0" + path;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function normalizeVersionText(raw: VersionText | undefined): ReadOutcome {
  if (!raw) return { is: "gone" };
  if (raw.is !== "text") return { is: raw.is };
  if (raw.text.length > MAX_TEXT_CHARS) return { is: "too-large" };
  const text = new FileText(raw.text).text;
  if (text.length > MAX_TEXT_CHARS) return { is: "too-large" };
  return { is: "text", text, version: hash(text, 10) };
}

export class TextCache {
  readonly #maxBytes: number;
  readonly #entries = new Map<string, CachedText>();
  #totalBytes = 0;

  constructor(maxBytes = DEFAULT_MAX_CACHE_BYTES) {
    this.#maxBytes = Math.max(0, maxBytes);
  }

  get bytes(): number {
    return this.#totalBytes;
  }

  get size(): number {
    return this.#entries.size;
  }

  get(source: SourceId, id: string, path: string): CachedText | undefined {
    const key = textCacheKey(source, id, path);
    const hit = this.#entries.get(key);
    if (!hit) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, hit);
    return hit;
  }

  set(source: SourceId, id: string, path: string, text: string, version = textVersionOf(text)): void {
    const bytes = text.length * 2;
    if (bytes > this.#maxBytes) return;
    const key = textCacheKey(source, id, path);
    const prev = this.#entries.get(key);
    if (prev) {
      this.#entries.delete(key);
      this.#totalBytes -= prev.bytes;
    }
    while (this.#entries.size > 0 && this.#totalBytes + bytes > this.#maxBytes) {
      const oldestKey = this.#entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.#entries.get(oldestKey);
      this.#entries.delete(oldestKey);
      if (oldest) this.#totalBytes -= oldest.bytes;
    }
    if (this.#totalBytes + bytes > this.#maxBytes) return;
    this.#entries.set(key, { text, version, bytes });
    this.#totalBytes += bytes;
  }

  clear(): void {
    this.#entries.clear();
    this.#totalBytes = 0;
  }

  async readBatch(
    sources: readonly NoteSource[],
    requests: readonly TextRequest[],
    signal: AbortSignal,
  ): Promise<Map<string, ReadOutcome>> {
    if (signal.aborted) throw abortError(signal);
    const out = new Map<string, ReadOutcome>();
    if (!requests.length) return out;

    const bySource = new Map<SourceId, NoteSource>();
    for (const source of sources) bySource.set(source.id, source);

    const misses = new Map<SourceId, Map<string, TextRequest>>();
    for (const req of requests) {
      const key = textCacheKey(req.source, req.id, req.path);
      if (out.has(key)) continue;
      const cached = this.get(req.source, req.id, req.path);
      if (cached) {
        out.set(key, { is: "text", text: cached.text, version: cached.version });
        continue;
      }
      if (!bySource.has(req.source)) {
        out.set(key, { is: "gone" });
        continue;
      }
      let bucket = misses.get(req.source);
      if (!bucket) {
        bucket = new Map();
        misses.set(req.source, bucket);
      }
      if (!bucket.has(key)) bucket.set(key, req);
    }

    await Promise.all([...misses.entries()].map(async ([sourceId, bucket]) => {
      const source = bySource.get(sourceId)!;
      const pending = [...bucket.values()];
      const waves: TextRequest[][] = [];
      for (const req of pending) {
        let placed = false;
        for (const wave of waves) {
          if (!wave.some(other => other.id === req.id)) {
            wave.push(req);
            placed = true;
            break;
          }
        }
        if (!placed) waves.push([req]);
      }

      for (const wave of waves) {
        if (signal.aborted) throw abortError(signal);
        let result: ReadonlyMap<string, VersionText>;
        try {
          result = await source.read(wave.map(req => ({ id: req.id, path: req.path })), signal);
        } catch (error) {
          if (signal.aborted) throw abortError(signal);
          for (const req of wave) out.set(textCacheKey(req.source, req.id, req.path), { is: "unreadable" });
          continue;
        }
        if (signal.aborted) throw abortError(signal);
        for (const req of wave) {
          const outcome = normalizeVersionText(result.get(req.id));
          if (outcome.is === "text") this.set(req.source, req.id, req.path, outcome.text, outcome.version);
          out.set(textCacheKey(req.source, req.id, req.path), outcome);
        }
      }
    }));

    return out;
  }
}
