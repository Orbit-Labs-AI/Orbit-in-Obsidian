import { Worker } from 'node:worker_threads';

interface QueuedJob { id: number; key: string; bytes: number }
export interface QueueLimits { attempts: number; pendingJobs: number; pendingBytes: number; cacheEntries: number; cacheBytes: number }

/** Bookkeeping shared by the bounded, lazy, local-only render workers (formulas and thumbnails).
 * At most one job is active. Keys are hashes: source text never enters a key, a result or a log. */
export abstract class WorkerQueue<J extends QueuedJob, V> {
  protected worker?: Worker;
  protected retiring?: Promise<void>;
  protected active?: J;
  protected timer?: ReturnType<typeof setTimeout>;
  protected queue: J[] = [];
  protected pending = new Set<string>();
  protected pendingBytes = 0;
  // Evicted results must not be requeued by whole-transcript repaints. Retain
  // bounded request tombstones; /reload starts a fresh rendering budget.
  protected attempted = new Set<string>();
  protected cache = new Map<string, V>();
  protected bytes = 0;
  protected nextId = 0;
  protected completed = 0;
  protected failures = 0;
  protected disabled = false;
  protected disposed = false;
  protected onChange: () => void;
  private readonly limits: QueueLimits;

  constructor(onChange: () => void, limits: QueueLimits) {
    this.onChange = onChange;
    this.limits = limits;
  }

  /** Size charged against the cache budget; undefined when a key is absent. */
  protected abstract sizeOf(value: V | undefined): number;
  protected abstract pump(): void;
  protected abstract disable(): void;

  /** A new request that fits the attempt, job and byte budgets. */
  protected admits(key: string, bytes: number): boolean {
    return !this.disabled && !this.attempted.has(key) && this.attempted.size < this.limits.attempts &&
      this.pending.size < this.limits.pendingJobs && this.pendingBytes + bytes <= this.limits.pendingBytes;
  }

  protected enqueue(job: J) {
    this.attempted.add(job.key);
    this.pending.add(job.key);
    this.pendingBytes += job.bytes;
    this.queue.push(job);
    this.pump();
  }

  protected settle(job: J) {
    this.pending.delete(job.key);
    this.pendingBytes -= job.bytes;
  }

  /** Drop queued and pending work; returns how many pending requests it dropped. */
  protected dropPending(): number {
    const count = this.pending.size;
    this.queue = [];
    this.pending.clear();
    this.pendingBytes = 0;
    return count;
  }

  protected notify() {
    if (!this.disposed) {
      try { this.onChange(); } catch { /* A repaint callback cannot break queue cleanup. */ }
    }
  }

  /** Least-recently-used insert within the entry and byte budgets. */
  protected remember(key: string, value: V) {
    this.bytes -= this.sizeOf(this.cache.get(key));
    this.cache.delete(key);
    this.cache.set(key, value);
    this.bytes += this.sizeOf(value);
    while (this.cache.size > this.limits.cacheEntries || this.bytes > this.limits.cacheBytes) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.bytes -= this.sizeOf(this.cache.get(oldest));
      this.cache.delete(oldest);
    }
  }

  /** Hold new work until the terminated worker has exited. */
  protected retire(retiring: Promise<void>) {
    this.retiring = retiring;
    void retiring.then(() => {
      if (this.retiring === retiring) { this.retiring = undefined; this.pump(); }
    });
  }

  /** Start a memory-bounded worker. Only the active job's reply is accepted. */
  protected spawnWorker<M extends { id?: number }>(url: URL, onReply: (job: J, message: M) => void): Worker {
    const worker = new Worker(url, { resourceLimits: { maxOldGenerationSizeMb: 128 }, stdout: true, stderr: true });
    this.worker = worker;
    // Discard native diagnostics too: source text, bytes and paths must never reach logs.
    worker.stdout.resume();
    worker.stderr.resume();
    worker.on('message', (message: M) => {
      const job = this.active;
      if (this.worker !== worker || this.disposed || !job || job.id !== message?.id) return;
      onReply(job, message);
    });
    // A broken installation stays disabled until /reload, not just until the
    // next repaint. Delayed events from a retiring worker are harmless.
    const failed = () => { if (this.worker === worker && !this.disposed) this.disable(); };
    worker.on('error', failed);
    worker.on('exit', failed);
    // Unref after adding listeners (which can otherwise ref the message port).
    worker.unref();
    return worker;
  }

  /** Forget every request, result and callback on dispose. */
  protected clearAll() {
    this.dropPending();
    this.attempted.clear();
    this.cache.clear();
    this.bytes = 0;
    this.onChange = () => {};
  }
}
