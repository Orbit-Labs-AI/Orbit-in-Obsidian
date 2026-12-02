import { createHash } from 'node:crypto';
import type { Worker } from 'node:worker_threads';
import { readLocalImage } from './assets.ts';
import type { Thumbnail } from './thumbnails.ts';
import { WorkerQueue } from './worker-queue.ts';

interface ImageDimensions { widthPx: number; heightPx: number }
export interface ThumbnailCacheOptions {
  cwd: string;
  dimensions: (base64: string, mime: string) => ImageDimensions | undefined;
  onChange: () => void;
}
interface Job {
  id: number;
  key: string;
  href: string;
  columns: number;
  cellAspect: number;
  bytes: number;
  controller: AbortController;
}

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
const MAX_PENDING_BYTES = 24 * 1024 * 1024; // UTF-16 request storage, including the active job.
const MAX_CACHE_BYTES = 512 * 1024;
const DATA_PREFIX = /^data:(image\/(?:png|jpeg|gif|webp));base64,/i;
const LIMITS = Object.freeze({
  attempts: 4096, pendingJobs: 8, pendingBytes: MAX_PENDING_BYTES, cacheEntries: 96, cacheBytes: MAX_CACHE_BYTES,
});

/** Synchronous lookup; at most one asynchronous load/decode is active. Source
 * strings live only in the bounded pending queue, never in keys or results.
 * Files at the same path and evicted/failed requests stay unchanged until reload. */
export class ThumbnailCache extends WorkerQueue<Job, Thumbnail> {
  private cwd: string;
  private dimensions: ThumbnailCacheOptions['dimensions'];
  private loading = false;

  constructor(options: ThumbnailCacheOptions) {
    super(options.onChange, LIMITS);
    this.cwd = options.cwd;
    this.dimensions = options.dimensions;
  }

  /** cellAspect = 2 * terminal cell width / height; default square half-pixels. */
  get(href: string, columns: number, cellAspect = 1): Thumbnail | undefined {
    if (this.disposed || typeof href !== 'string' || !href || !Number.isFinite(columns) || columns < 1 ||
        !Number.isFinite(cellAspect) || cellAspect <= 0) return undefined;
    const embedded = DATA_PREFIX.test(href);
    if (embedded ? href.length > MAX_BASE64 + 32 : href.length > 8192 || href.startsWith('//') || href.startsWith('\\\\') ||
        /[\x00-\x1f\x7f]/.test(href) || (/^[a-z][a-z\d+.-]*:/i.test(href) && !href.startsWith('file:'))) return undefined;
    columns = Math.min(64, Math.floor(columns));
    const key = createHash('sha256').update(href).update('\0').update(`${columns}:${cellAspect}`).digest('hex');
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const bytes = href.length * 2;
    if (this.admits(key, bytes)) {
      this.enqueue({ id: ++this.nextId, key, href, columns, cellAspect, bytes, controller: new AbortController() });
    }
    return undefined;
  }

  status() {
    return { pending: this.pending.size, cached: this.cache.size, completed: this.completed, failures: this.failures };
  }

  private current(job: Job) { return !this.disposed && this.active === job; }

  protected sizeOf(value: Thumbnail | undefined) {
    return value?.pixels.byteLength ?? 0;
  }

  private finish(job: Job, result: Thumbnail | undefined) {
    if (!this.current(job)) return;
    clearTimeout(this.timer);
    job.controller.abort();
    job.href = '';
    this.active = undefined;
    this.settle(job);
    if (result) { this.remember(job.key, result); this.completed++; }
    else this.failures++;
    this.pump();
    this.notify();
  }

  private stopWorker() {
    const worker = this.worker;
    this.worker = undefined;
    if (!worker) return;
    this.retire(worker.terminate().then(() => {}, () => {}));
  }

  protected disable() {
    // A broken installation must not spawn a worker for every queued repaint.
    this.disabled = true;
    this.stopWorker();
    clearTimeout(this.timer);
    this.active?.controller.abort();
    if (this.active) this.active.href = '';
    const count = this.dropPending();
    this.failures += count;
    this.active = undefined;
    if (count) this.notify();
  }

  private ensureWorker(): Worker | undefined {
    if (this.worker) return this.worker;
    try {
      return this.spawnWorker(new URL('./thumbnail-worker.mjs', import.meta.url), (job, message: { id?: number; result?: Thumbnail }) => {
        const result = message.result;
        const valid = result && Number.isInteger(result.widthPx) && Number.isInteger(result.heightPx) &&
          result.widthPx >= 1 && result.widthPx <= job.columns && result.heightPx >= 1 && result.heightPx <= 40 &&
          result.columns === result.widthPx && result.rows === Math.ceil(result.heightPx / 2) &&
          result.pixels instanceof Uint8Array && result.pixels.byteLength === result.widthPx * result.heightPx * 4;
        this.finish(job, valid ? result : undefined);
      });
    } catch {
      this.disable();
      return undefined;
    }
  }

  private async load(job: Job) {
    // Even embedded data and the header helper run after get() returns.
    await Promise.resolve();
    if (!this.current(job)) return;
    try {
      const data = DATA_PREFIX.test(job.href) ? job.href : await readLocalImage(job.href, this.cwd, job.controller.signal);
      job.href = '';
      if (!this.current(job)) return;
      const prefix = DATA_PREFIX.exec(data);
      if (!prefix) throw new Error('Unsupported image.');
      const base64 = data.slice(prefix[0].length);
      const padding = base64.indexOf('=');
      let padBytes = 0;
      if (base64.endsWith('==')) padBytes = 2;
      else if (base64.endsWith('=')) padBytes = 1;
      const byteLength = base64.length / 4 * 3 - padBytes;
      if (base64.length < 4 || base64.length > MAX_BASE64 || base64.length % 4 !== 0 || byteLength > MAX_BYTES ||
          /[^A-Za-z0-9+/=]/.test(base64) || (padding >= 0 && !/^={1,2}$/.test(base64.slice(padding)))) throw new Error('Invalid image data.');
      const mime = prefix[1].toLowerCase();
      const size = this.dimensions(base64, mime);
      if (!size || !Number.isInteger(size.widthPx) || !Number.isInteger(size.heightPx) || size.widthPx < 1 || size.heightPx < 1 ||
          size.widthPx > 8192 || size.heightPx > 8192 || size.widthPx * size.heightPx > 4_000_000) throw new Error('Invalid image dimensions.');
      if (!this.current(job)) return;
      const worker = this.ensureWorker();
      worker?.postMessage({ id: job.id, request: { base64, mime, widthPx: size.widthPx, heightPx: size.heightPx,
        columns: job.columns, cellAspect: job.cellAspect } });
    } catch {
      // Paths, URLs, decoder messages, and source bytes must never be logged.
      this.finish(job, undefined);
    }
  }

  protected pump() {
    if (this.disposed || this.disabled || this.active || this.loading || this.retiring || !this.queue.length) return;
    const job = this.queue.shift();
    if (!job) return;
    this.active = job;
    this.timer = setTimeout(() => {
      if (!this.current(job)) return;
      this.stopWorker();
      this.finish(job, undefined);
    }, 5000);
    this.timer.unref();
    this.loading = true;
    void this.load(job).finally(() => {
      this.loading = false;
      // Wait for an aborted read to close its descriptor, or a terminated
      // worker to exit, before starting another load/decode.
      this.pump();
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.timer);
    this.active?.controller.abort();
    if (this.active) this.active.href = '';
    this.stopWorker();
    this.active = undefined;
    this.clearAll();
  }
}
