import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstat, rm } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { cameraGeometry } from './visual-geometry.mjs';
import { boundedRaster } from './raster.ts';
import type { VisualFrame, VisualRequest, VisualState } from './visual-types.ts';

export const VISUAL_LIMITS = Object.freeze({
  sourceChars: 64_000, inputBytes: 8 * 1024 * 1024, pendingJobs: 8, pendingBytes: 24 * 1024 * 1024,
  cacheEntries: 64, cacheBytes: 16 * 1024 * 1024, negativeEntries: 128, negativeMs: 30_000,
  renderMs: 15_000, shutdownMs: 2500, workerMemoryMb: 192, consecutiveTimeouts: 3,
  outputBase64: 2_666_668, outputBytes: 2_000_000, outputSide: 4096, outputPixels: 4_000_000,
});
const ERROR = 'Visual could not be rendered safely.';
const INVALID_KEY = createHash('sha256').update('invalid-visual-request').digest('hex');
const exec = promisify(execFile);
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const milliseconds = (value: number | undefined, max: number) => value !== undefined && Number.isFinite(value) ? Math.max(1, Math.min(max, value)) : max;

/** Identity includes start time and direct-parent ownership, never process args
 * or environment. PID-only or process-name-wide kills are forbidden. */
async function browserIdentity(pid: number): Promise<string | undefined> {
  try {
    if (process.platform !== 'darwin' && process.platform !== 'linux') throw new Error('Process identity unavailable.');
    const { stdout } = await exec('/bin/ps', ['-p', String(pid), '-o', 'pid=,ppid=,stat=,lstart='], { timeout: 1000, maxBuffer: 4096 });
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(stdout);
    if (!match) throw new Error('Process identity unavailable.');
    // A wedged worker cannot reap SIGCHLD until it is terminated. A zombie is
    // already dead, not an unresponsive browser that should block retirement.
    if (Number(match[1]) !== pid || Number(match[2]) !== process.pid || match[3].startsWith('Z')) return undefined;
    return `${match[1]}:${match[2]}:${match[4]}`;
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return undefined; // ps: no such PID.
    throw new Error('Process identity unavailable.');
  }
}
function privateProfile(path: unknown): path is string {
  return typeof path === 'string' && dirname(path) === tmpdir() && /^pi-rich-visual-[A-Za-z0-9]+$/.test(basename(path));
}
async function removeProfile(path: string) {
  if (!privateProfile(path)) return;
  try {
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) return;
    await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch { /* Best-effort cleanup, without emitting private paths. */ }
}

export interface VisualCacheOptions {
  onChange: () => void;
  /** Test dependencies can shorten deadlines, never raise production limits. */
  createWorker?: () => Worker;
  now?: () => number;
  renderMs?: number;
  shutdownMs?: number;
  negativeMs?: number;
  identifyBrowser?: (pid: number) => Promise<string | undefined>;
  killBrowser?: (pid: number) => void;
  removeProfile?: (path: string) => Promise<void>;
}
interface Job { id: number; key: string; request: VisualRequest; bytes: number; started: number }
interface Owner { pid: number; profile: string; identity?: string }
interface WorkerRecord {
  worker: Worker;
  owner?: Owner;
  identifying?: Promise<void>;
  exited: boolean;
  shutdown: Promise<boolean>;
  stopped: (clean: boolean) => void;
}

function snapshot(input: VisualRequest): VisualRequest | undefined {
  if (!input || !['mermaid', 'image'].includes(input.kind) || typeof input.source !== 'string' || !input.source.length) return;
  if (input.kind === 'mermaid' ? input.source.length > VISUAL_LIMITS.sourceChars || !input.source.trim() :
    input.source.length > 4 * Math.ceil(VISUAL_LIMITS.inputBytes / 3) + 32 ||
    !/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.source)) return;
  const { widthPx, heightPx, columns, rows } = input;
  const zoom = input.zoom ?? 1, centerX = input.centerX ?? 0.5, centerY = input.centerY ?? 0.5;
  try { cameraGeometry(1, 1, widthPx, heightPx, zoom, centerX, centerY); } catch { return; }
  if (!Number.isInteger(columns) || columns < 1 || columns > 240 || !Number.isInteger(rows) || rows < 1 || rows > 100 ||
      (input.theme !== undefined && input.theme !== 'light' && input.theme !== 'dark')) return;
  return { kind: input.kind, source: input.source, widthPx, heightPx, columns, rows,
    zoom: Math.max(0.25, Math.min(4096, zoom)), centerX: Math.max(0, Math.min(1, centerX)),
    centerY: Math.max(0, Math.min(1, centerY)), theme: input.theme ?? 'light' };
}

function validFrame(frame: VisualFrame | undefined, request: VisualRequest): frame is VisualFrame {
  try {
    if (!frame || frame.widthPx !== request.widthPx || frame.heightPx !== request.heightPx ||
        typeof frame.data !== 'string' || !frame.data.length || frame.data.length > VISUAL_LIMITS.outputBase64) return false;
    const bytes = Buffer.from(frame.data, 'base64');
    if (bytes.length > VISUAL_LIMITS.outputBytes || bytes.toString('base64') !== frame.data) return false;
    const size = boundedRaster(bytes, 'image/png');
    if (size.widthPx !== frame.widthPx || size.heightPx !== frame.heightPx) return false;
    const expected = cameraGeometry(frame.view.naturalWidth, frame.view.naturalHeight, request.widthPx, request.heightPx,
      request.zoom, request.centerX, request.centerY);
    if (Object.entries(expected).some(([key, value]) => frame.view[key as keyof typeof expected] !== value)) return false;
    const t = frame.thumbnail;
    const scale = Math.min(1, 64 / request.columns, 40 / (request.rows * 2),
      request.widthPx / request.columns, request.heightPx / (request.rows * 2));
    return t.widthPx === Math.max(1, Math.floor(request.columns * scale)) &&
      t.heightPx === Math.max(1, Math.floor(request.rows * 2 * scale)) &&
      t.columns === t.widthPx && t.rows === Math.ceil(t.heightPx / 2) &&
      t.pixels instanceof Uint8Array && t.pixels.byteLength === t.widthPx * t.heightPx * 4;
  } catch { return false; }
}

/** Memory-only synchronous lookup and diagnostics. One serial, lazy worker,
 * with a browser-close retirement barrier before any replacement is started. */
export class VisualCache {
  private options: VisualCacheOptions;
  private record?: WorkerRecord;
  private retiring?: Promise<void>;
  private stranded?: WorkerRecord;
  private cleanupFailures = 0;
  private active?: Job;
  private queue: Job[] = [];
  private pending = new Set<string>();
  private pendingBytes = 0;
  private cache = new Map<string, { frame: VisualFrame; bytes: number }>();
  private negative = new Map<string, number>();
  private bytes = 0;
  private nextId = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private disposed = false;
  private disabled = false;
  private completed = 0;
  private failures = 0;
  private timeouts = 0;
  private consecutiveTimeouts = 0;
  private starts = 0;
  private lastJobMs?: number;
  private renderMs: number;
  private shutdownMs: number;
  private negativeMs: number;

  constructor(options: VisualCacheOptions) {
    this.options = { ...options };
    this.renderMs = milliseconds(options.renderMs, VISUAL_LIMITS.renderMs);
    this.shutdownMs = milliseconds(options.shutdownMs, VISUAL_LIMITS.shutdownMs);
    this.negativeMs = milliseconds(options.negativeMs, VISUAL_LIMITS.negativeMs);
  }
  private now() { return this.options.now?.() ?? Date.now(); }
  private error(key: string): VisualState { return { state: 'error', key, message: ERROR }; }
  /** Interactive cameras leave at most one request in flight. Completion asks
   * the viewer to request its latest camera, not every intermediate wheel step. */
  getLatest(input: VisualRequest): VisualState { return this.get(input, true); }
  get(input: VisualRequest, latest = false): VisualState {
    const request = snapshot(input);
    if (!request) return this.error(INVALID_KEY);
    const serialized = JSON.stringify(request);
    const key = createHash('sha256').update(serialized).digest('hex');
    if (this.disposed) return this.error(key);
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      const frame = cached.frame;
      return { state: 'ready', key, frame: { ...frame, view: { ...frame.view },
        thumbnail: { ...frame.thumbnail, pixels: new Uint8Array(frame.thumbnail.pixels) } } };
    }
    const until = this.negative.get(key);
    if (until !== undefined && until > this.now()) return this.error(key);
    this.negative.delete(key);
    if (this.pending.has(key) || latest && this.pending.size > 0) return { state: 'loading', key };
    const bytes = serialized.length * 2;
    if (this.disabled || this.pending.size >= VISUAL_LIMITS.pendingJobs || this.pendingBytes + bytes > VISUAL_LIMITS.pendingBytes) {
      this.rememberError(key);
      return this.error(key);
    }
    this.pending.add(key);
    this.pendingBytes += bytes;
    this.queue.push({ id: ++this.nextId, key, request, bytes, started: 0 });
    this.pump();
    return this.negative.has(key) ? this.error(key) : { state: 'loading', key };
  }
  status() {
    return { pending: this.pending.size, queued: this.queue.length, active: Boolean(this.active), pendingBytes: this.pendingBytes,
      cached: this.cache.size, cachedBytes: this.bytes, negative: this.negative.size, completed: this.completed,
      failures: this.failures, timeouts: this.timeouts, workerStarts: this.starts, lastJobMs: this.lastJobMs,
      worker: Boolean(this.record), browser: Boolean(this.record?.owner), retiring: Boolean(this.retiring),
      disposed: this.disposed, disabled: this.disabled, cleanupFailures: this.cleanupFailures,
      unclosedBrowser: Boolean(this.stranded?.owner),
      limits: { ...VISUAL_LIMITS, renderMs: this.renderMs, shutdownMs: this.shutdownMs, negativeMs: this.negativeMs } };
  }
  private notify() { if (!this.disposed) { try { this.options.onChange(); } catch { /* Repaints cannot corrupt cleanup. */ } } }
  private rememberError(key: string) {
    const now = this.now();
    for (const [old, expires] of this.negative) if (expires <= now) this.negative.delete(old);
    this.negative.delete(key);
    this.negative.set(key, now + this.negativeMs);
    while (this.negative.size > VISUAL_LIMITS.negativeEntries) {
      const oldest = this.negative.keys().next().value;
      if (oldest === undefined) break;
      this.negative.delete(oldest);
    }
  }
  private finish(job: Job, frame?: VisualFrame) {
    if (this.disposed || this.active !== job) return;
    clearTimeout(this.timer);
    this.lastJobMs = Math.max(0, this.now() - job.started);
    this.active = undefined;
    this.pending.delete(job.key);
    this.pendingBytes -= job.bytes;
    if (frame) {
      const bytes = frame.data.length * 2 + frame.thumbnail.pixels.byteLength;
      this.cache.set(job.key, { frame, bytes });
      this.bytes += bytes;
      while (this.cache.size > VISUAL_LIMITS.cacheEntries || this.bytes > VISUAL_LIMITS.cacheBytes) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.bytes -= this.cache.get(oldest)?.bytes ?? 0;
        this.cache.delete(oldest);
        this.rememberError(oldest); // Avoid eviction/repaint loops in a large static transcript.
      }
      this.completed++;
    } else { this.rememberError(job.key); this.failures++; }
    job.request.source = '';
    this.pump();
    this.notify();
  }
  private failAll() {
    this.disabled = true;
    clearTimeout(this.timer);
    for (const job of [...(this.active ? [this.active] : []), ...this.queue]) {
      this.rememberError(job.key);
      job.request.source = '';
    }
    this.failures += this.pending.size;
    this.active = undefined;
    this.queue = [];
    this.pending.clear();
    this.pendingBytes = 0;
    this.stopWorker();
    this.notify();
  }
  private ownBrowser(record: WorkerRecord, message: { pid?: number; profile?: string }) {
    const pid = message.pid;
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 1 || !privateProfile(message.profile) || record.owner) {
      try { record.worker.postMessage({ type: 'browser-owned', pid, ok: false }); } catch { /* Retiring worker. */ }
      return;
    }
    const owner: Owner = { pid, profile: message.profile };
    record.owner = owner;
    record.identifying = (async () => {
      owner.identity = await (this.options.identifyBrowser ?? browserIdentity)(owner.pid).catch(() => undefined);
      try { record.worker.postMessage({ type: 'browser-owned', pid, ok: Boolean(owner.identity) && record.owner === owner }); }
      catch { /* The watchdog still retains the ownership record. */ }
    })();
  }
  private ensureWorker() {
    if (this.record) return this.record;
    if (this.disposed || this.disabled || this.retiring) return;
    try {
      const worker = this.options.createWorker?.() ?? new Worker(new URL('./visual-worker.mjs', import.meta.url), {
        resourceLimits: { maxOldGenerationSizeMb: VISUAL_LIMITS.workerMemoryMb }, stdout: true, stderr: true,
      });
      let stopped!: (clean: boolean) => void;
      const record: WorkerRecord = { worker, exited: false, shutdown: new Promise(resolve => { stopped = resolve; }), stopped: clean => stopped(clean) };
      this.record = record;
      this.starts++;
      worker.stdout?.resume();
      worker.stderr?.resume();
      worker.on('message', message => {
        if (message?.type === 'browser-started') { this.ownBrowser(record, message); return; }
        if (message?.type === 'browser-stopped') {
          if (record.owner?.pid === message.pid) record.owner = undefined;
          return;
        }
        if (message?.type === 'shutdown') { record.stopped(!record.owner); return; }
        const job = this.active;
        if (message?.type !== 'result' || this.record !== record || this.disposed || !job || job.id !== message.id) return;
        this.consecutiveTimeouts = 0;
        this.finish(job, validFrame(message.frame, job.request) ? message.frame : undefined);
      });
      worker.on('error', () => { if (this.record === record) this.failAll(); });
      worker.on('exit', () => {
        record.exited = true;
        record.stopped(!record.owner);
        if (this.record === record) this.failAll();
      });
      worker.unref();
      return record;
    } catch { this.failAll(); return; }
  }
  private async killOwned(record: WorkerRecord): Promise<boolean> {
    await record.identifying;
    const owner = record.owner;
    if (!owner) return true;
    const identify = this.options.identifyBrowser ?? browserIdentity;
    let current: string | undefined;
    try { current = await identify(owner.pid); } catch { return false; }
    // A changed identity proves that the original child exited. Never signal
    // the replacement, even if its PID happens to be reused by another Chrome.
    if (current && current === owner.identity) {
      try { (this.options.killBrowser ?? (pid => { process.kill(pid, 'SIGKILL'); }))(owner.pid); }
      catch { return false; }
      for (let i = 0; i < 20; i++) {
        try { if (await identify(owner.pid) !== owner.identity) break; } catch { return false; }
        if (i === 19) return false;
        await wait(50);
      }
    } else if (!owner.identity && current) return false;
    await (this.options.removeProfile ?? removeProfile)(owner.profile).catch(() => {});
    record.owner = undefined;
    return true;
  }
  private stopWorker() {
    const record = this.record;
    this.record = undefined;
    if (!record) return;
    const retiring = Promise.resolve().then(async () => {
      try { record.worker.postMessage({ type: 'shutdown' }); } catch { /* Exited worker: use the PID watchdog. */ }
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([record.shutdown, new Promise<void>(resolve => { timer = setTimeout(resolve, this.shutdownMs); })]);
      } finally { clearTimeout(timer); }
      if (!await this.killOwned(record)) {
        // Fail closed: do not kill an unverified PID or start another browser.
        this.disabled = true;
        this.stranded = record;
        this.cleanupFailures++;
        return;
      }
      if (!record.exited) await record.worker.terminate();
    }).then(() => {}, () => { this.disabled = true; this.cleanupFailures++; });
    this.retiring = retiring;
    void retiring.then(() => {
      if (this.retiring === retiring) {
        this.retiring = undefined;
        if (this.disabled && this.pending.size) this.failAll();
        else this.pump();
      }
    });
  }
  private pump() {
    if (this.disposed || this.disabled || this.retiring || this.active || !this.queue.length) return;
    const record = this.ensureWorker();
    if (!record) return;
    const job = this.queue.shift();
    if (!job) return;
    this.active = job;
    job.started = this.now();
    this.timer = setTimeout(() => {
      if (this.active !== job || this.disposed) return;
      this.timeouts++;
      this.consecutiveTimeouts++;
      this.stopWorker();
      if (this.consecutiveTimeouts >= VISUAL_LIMITS.consecutiveTimeouts) this.failAll();
      else this.finish(job);
    }, this.renderMs);
    this.timer.unref();
    try { record.worker.postMessage({ type: 'render', id: job.id, request: job.request }); }
    catch { this.failAll(); }
  }
  clear(): void {
    clearTimeout(this.timer);
    this.stopWorker();
    if (this.active) this.active.request.source = '';
    for (const job of this.queue) job.request.source = '';
    this.active = undefined;
    this.queue = [];
    this.pending.clear();
    this.pendingBytes = 0;
    this.cache.clear();
    this.negative.clear();
    this.bytes = 0;
    // Fatal lifecycle failures stay disabled until a fresh cache is constructed.
    this.notify();
  }
  dispose(): Promise<void> {
    if (!this.disposed) { this.disposed = true; this.clear(); this.options.onChange = () => {}; }
    // A caller may explicitly retry a previously unverifiable shutdown. Never
    // silently claim disposal succeeded while an owned browser is unclosed.
    if (!this.retiring && this.stranded) {
      this.record = this.stranded;
      this.stranded = undefined;
      this.stopWorker();
    }
    return (this.retiring ?? Promise.resolve()).then(() => {
      if (this.stranded?.owner) throw new Error('Visual browser cleanup could not be verified.');
    });
  }
}
