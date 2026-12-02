import type { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { WorkerQueue } from './worker-queue.ts';

export interface MathRequest {
  source: string;
  foreground: string;
  /** Raster em size in pixels for the block-placement path. */
  emPx: number;
  /** Present for exact cell-canvas rendering (Kitty placeholders). */
  cells?: {
    mode: 'inline' | 'display';
    cellWidthPx: number;
    cellHeightPx: number;
    maxColumns: number;
    maxRows: number;
  };
}
export interface MathImage {
  data: string;
  widthPx: number;
  heightPx: number;
  columns?: number;
  rows?: number;
  baselinePx?: number;
}
interface Job { id: number; key: string; request: MathRequest; bytes: number; startedAt?: number }

const LIMITS = Object.freeze({
  sourceChars: 8192, pendingJobs: 32, pendingBytes: 256_000,
  cacheEntries: 96, cacheBytes: 16_000_000, attempts: 4096,
  timeoutMs: 5000, consecutiveTimeouts: 3,
});

/** Validate and snapshot only known, bounded fields before hashing or queueing. */
function snapshot(request: MathRequest): MathRequest | undefined {
  if (typeof request?.source !== 'string' || request.source.length > LIMITS.sourceChars || !request.source.trim() ||
      typeof request.foreground !== 'string' || !/^#[\da-f]{6}$/i.test(request.foreground) ||
      !Number.isFinite(request.emPx) || request.emPx < 8 || request.emPx > 64) return undefined;
  const result: MathRequest = { source: request.source, foreground: request.foreground.toLowerCase(), emPx: request.emPx };
  if (request.cells !== undefined) {
    const cells = request.cells;
    if (!cells || (cells.mode !== 'inline' && cells.mode !== 'display') ||
        !Number.isFinite(cells.cellWidthPx) || cells.cellWidthPx < 4 || cells.cellWidthPx > 256 ||
        !Number.isFinite(cells.cellHeightPx) || cells.cellHeightPx < 4 || cells.cellHeightPx > 256 ||
        !Number.isFinite(cells.maxColumns) || cells.maxColumns < 1 || cells.maxColumns >= 298 ||
        !Number.isFinite(cells.maxRows) || cells.maxRows < 1 || cells.maxRows >= 298) return undefined;
    result.cells = { mode: cells.mode, cellWidthPx: cells.cellWidthPx, cellHeightPx: cells.cellHeightPx,
      maxColumns: Math.floor(cells.maxColumns), maxRows: Math.floor(cells.maxRows) };
  }
  return result;
}

/** A bounded, lazy, local-only worker. Rendering never blocks the TUI thread. */
export class MathCache extends WorkerQueue<Job, MathImage | null> {
  private timeouts = 0;
  private consecutiveTimeouts = 0;
  private workerStarts = 0;
  private lastJobMs?: number;
  private timeoutMs: number;

  constructor(onChange: () => void, timeoutMs: number = LIMITS.timeoutMs) {
    super(onChange, LIMITS);
    this.timeoutMs = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(LIMITS.timeoutMs, timeoutMs)) : LIMITS.timeoutMs;
  }

  get(request: MathRequest): MathImage | undefined {
    if (this.disposed) return undefined;
    const copy = snapshot(request);
    if (!copy) return undefined;
    const serialized = JSON.stringify(copy);
    const key = createHash('sha256').update(serialized).digest('hex');
    if (this.cache.has(key)) {
      const result = this.cache.get(key)!;
      this.cache.delete(key);
      this.cache.set(key, result);
      return result ? { ...result } : undefined;
    }
    // Conservative UTF-16 request storage, including the active job.
    const bytes = serialized.length * 2;
    if (this.admits(key, bytes)) this.enqueue({ id: ++this.nextId, key, request: copy, bytes });
    return undefined;
  }

  status() {
    return { pending: this.pending.size, cached: this.cache.size, completed: this.completed, failures: this.failures,
      pendingBytes: this.pendingBytes, cachedBytes: this.bytes, attempted: this.attempted.size,
      lastJobMs: this.lastJobMs, timeouts: this.timeouts, workerStarts: this.workerStarts,
      disabled: this.disabled, retiring: Boolean(this.retiring), disposed: this.disposed,
      limits: { ...LIMITS, timeoutMs: this.timeoutMs } };
  }

  /** Opt-in only: the caller chooses whether a session should pay startup cost. */
  prewarm() {
    this.ensureWorker();
  }

  protected sizeOf(value: MathImage | null | undefined) {
    return value?.data.length ?? 0;
  }

  private measure(job: Job) {
    const startedAt = job.startedAt ?? performance.now();
    this.lastJobMs = Math.round(Math.max(0, performance.now() - startedAt) * 10) / 10;
  }

  private finish(job: Job, result: MathImage | null) {
    if (this.disposed || this.active !== job) return;
    clearTimeout(this.timer);
    this.measure(job);
    this.active = undefined;
    this.settle(job);
    this.remember(job.key, result);
    if (result) this.completed++;
    else this.failures++;
    this.pump();
    this.notify();
  }

  private stopWorker() {
    const worker = this.worker;
    this.worker = undefined;
    if (!worker) return;
    // Set the retirement barrier before terminate() can settle or throw. Neither
    // a repaint, prewarm(), nor a timeout may spawn a replacement behind it.
    this.retire(Promise.resolve().then(() => worker.terminate()).then(() => {}, () => this.disable()));
  }

  protected disable() {
    if (this.disposed || this.disabled) return;
    this.disabled = true;
    this.stopWorker();
    clearTimeout(this.timer);
    if (this.active) {
      this.measure(this.active);
      this.remember(this.active.key, null);
    }
    for (const job of this.queue) this.remember(job.key, null);
    this.failures += this.dropPending();
    this.active = undefined;
    this.notify();
  }

  private ensureWorker(): Worker | undefined {
    if (this.disposed || this.disabled || this.retiring) return undefined;
    if (this.worker) return this.worker;
    try {
      this.workerStarts++;
      return this.spawnWorker(new URL('./math-worker.mjs', import.meta.url), (job, message: { id?: number; result?: MathImage }) => {
        // A handled TeX failure still proves the worker is responsive.
        this.consecutiveTimeouts = 0;
        this.finish(job, message.result ?? null);
      });
    } catch {
      this.disable();
      return undefined;
    }
  }

  protected pump() {
    if (this.disposed || this.disabled || this.retiring || this.active || !this.queue.length) return;
    const worker = this.ensureWorker();
    if (!worker) return;
    const job = this.queue.shift();
    if (!job) return;
    this.active = job;
    job.startedAt = performance.now();
    this.timer = setTimeout(() => {
      if (this.disposed || this.active !== job) return;
      this.timeouts++;
      this.consecutiveTimeouts++;
      this.stopWorker();
      if (this.consecutiveTimeouts >= LIMITS.consecutiveTimeouts) this.disable();
      else this.finish(job, null);
    }, this.timeoutMs);
    this.timer.unref();
    try { worker.postMessage({ id: job.id, request: job.request }); }
    catch { this.disable(); }
  }

  dispose(): Promise<void> {
    if (this.disposed) return this.retiring ?? Promise.resolve();
    this.disposed = true;
    clearTimeout(this.timer);
    this.stopWorker();
    this.active = undefined;
    this.clearAll();
    return this.retiring ?? Promise.resolve();
  }
}
