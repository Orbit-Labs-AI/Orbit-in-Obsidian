import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';

export interface MathRequest { source: string; foreground: string; emPx: number }
export interface MathImage { data: string; widthPx: number; heightPx: number }
interface Job { id: number; key: string; request: MathRequest }

/** A bounded, lazy, local-only worker. Rendering never blocks the TUI thread. */
export class MathCache {
  private worker?: Worker;
  private active?: Job;
  private timer?: ReturnType<typeof setTimeout>;
  private queue: Job[] = [];
  private pending = new Set<string>();
  // Evicted results must not be requeued by whole-transcript repaints. Retain
  // bounded request tombstones; /reload starts a fresh rendering budget.
  private attempted = new Set<string>();
  private cache = new Map<string, MathImage | null>();
  private bytes = 0;
  private nextId = 0;
  private disposed = false;
  private failures = 0;
  private completed = 0;
  private onChange: () => void;
  private timeoutMs: number;

  constructor(onChange: () => void, timeoutMs = 5000) {
    this.onChange = onChange;
    this.timeoutMs = timeoutMs;
  }

  get(request: MathRequest): MathImage | undefined {
    if (this.disposed || request.source.length > 8192) return undefined;
    const key = createHash('sha256').update(JSON.stringify(request)).digest('hex');
    if (this.cache.has(key)) {
      const result = this.cache.get(key)!;
      this.cache.delete(key);
      this.cache.set(key, result);
      return result ?? undefined;
    }
    if (!this.attempted.has(key) && this.attempted.size < 4096 && this.pending.size < 32) {
      this.attempted.add(key);
      this.pending.add(key);
      this.queue.push({ id: ++this.nextId, key, request });
      this.pump();
    }
    return undefined;
  }

  status() {
    return { pending: this.pending.size, cached: this.cache.size, completed: this.completed, failures: this.failures };
  }

  private remember(key: string, value: MathImage | null) {
    this.cache.set(key, value);
    this.bytes += value?.data.length ?? 0;
    while (this.cache.size > 96 || this.bytes > 16_000_000) {
      const oldest = this.cache.keys().next().value!;
      this.bytes -= this.cache.get(oldest)?.data.length ?? 0;
      this.cache.delete(oldest);
    }
  }

  private finish(result: MathImage | null) {
    const job = this.active;
    if (!job) return;
    clearTimeout(this.timer);
    this.active = undefined;
    this.pending.delete(job.key);
    this.remember(job.key, result);
    if (result) this.completed++;
    else this.failures++;
    this.pump();
    this.onChange();
  }

  private pump() {
    if (this.disposed || this.active || this.queue.length === 0) return;
    if (!this.worker) {
      const worker = new Worker(new URL('./math-worker.mjs', import.meta.url), {
        resourceLimits: { maxOldGenerationSizeMb: 128 },
      });
      this.worker = worker;
      // An idle renderer must not keep a closing Pi process alive.
      worker.unref();
      worker.on('message', (message: { id: number; result?: MathImage }) => {
        if (this.worker === worker && this.active?.id === message.id) this.finish(message.result ?? null);
      });
      const failed = () => {
        if (this.worker !== worker || this.disposed) return;
        this.worker = undefined;
        void worker.terminate();
        // A broken installation must not repeatedly spawn workers for the backlog.
        for (const job of this.queue) {
          this.remember(job.key, null);
          this.pending.delete(job.key);
        }
        this.queue = [];
        this.finish(null);
      };
      worker.on('error', failed);
      worker.on('exit', failed);
    }
    this.active = this.queue.shift()!;
    this.worker.postMessage({ id: this.active.id, request: this.active.request });
    this.timer = setTimeout(() => {
      const worker = this.worker;
      this.worker = undefined;
      void worker?.terminate();
      this.finish(null);
    }, this.timeoutMs);
    this.timer.unref();
  }

  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    void this.worker?.terminate();
    this.worker = undefined;
    this.active = undefined;
    this.queue = [];
    this.pending.clear();
    this.attempted.clear();
    this.cache.clear();
    this.bytes = 0;
  }
}
