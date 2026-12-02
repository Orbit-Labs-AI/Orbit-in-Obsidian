import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertExactLocalDescriptor, rasterData } from './assets.ts';
import { boundedRaster } from './raster.ts';

interface ImageDimensions { widthPx: number; heightPx: number }
export interface DraftImage {
  state: 'loading' | 'blocked' | 'ready' | 'unavailable';
  data?: string;
  mime?: string;
  dimensions?: ImageDimensions;
}
export interface DraftImagesOptions {
  cwd: string;
  dimensions: (base64: string, mime: string) => ImageDimensions | undefined;
  onChange: () => void;
}

interface ExactFile { target: string; metadata: BigIntStats }
interface Entry {
  href: string;
  image: DraftImage;
  bytes: number;
  file?: ExactFile;
  approved?: boolean;
}
interface Job {
  entry: Entry;
  generation: number;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  expires: number;
}
interface Approval { generation: number; controller: AbortController }

const MAX_FILES = 4;
const MAX_HREF = 8192;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL = 16 * 1024 * 1024; // Decoded base64 bytes, not encoded string length.
const DEADLINE_MS = 5000;
const UNSAFE_TEXT = /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;

function checkPath(path: string) {
  if (!path || path.length > MAX_HREF || UNSAFE_TEXT.test(path) || /^[\\/]{2}/.test(path) || /^\/?[a-z]:[\\/]/i.test(path)) {
    throw new Error('Not a supported local image path.');
  }
}

/** Draft parser output is already unquoted. Percent signs in ordinary paths
 * are literal; only an explicit local file:/// URL is URL-decoded. */
function localPath(href: string, cwd: string): string {
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    throw new Error('Local image verification is only supported on macOS and Linux.');
  }
  checkPath(cwd);
  checkPath(href);
  let reference = href;
  if (SCHEME.test(href)) {
    if (!/^file:\/\/\//i.test(href)) throw new Error('Not a local image.');
    let url: URL;
    try { url = new URL(href); } catch { throw new Error('Not a local file URL.'); }
    if (url.hostname || url.search || url.hash) throw new Error('Not a local file URL.');
    reference = fileURLToPath(url);
    checkPath(reference);
  }
  const path = resolve(cwd, reference);
  checkPath(path);
  return path;
}

function inside(root: string, target: string) {
  const child = relative(root, target);
  return !isAbsolute(child) && child !== '..' && !child.startsWith('../');
}

function regular(metadata: BigIntStats) {
  if (!metadata.isFile() || metadata.size < 1n || metadata.size > BigInt(MAX_BYTES)) {
    throw new Error('Image is not a bounded regular file.');
  }
}

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** No I/O in update/get. One asynchronous reader (including its descriptor
 * cleanup) at a time. A timeout invalidates the result, but never starts a
 * second reader while an uninterruptible OS operation is still retiring.
 * Ready/failed entries are snapshots, not file watches; removal forgets both
 * cached bytes and exact-file consent. No source or failure is logged. */
export class DraftImages {
  private cwd: string;
  private dimensions: DraftImagesOptions['dimensions'];
  private onChange: () => void;
  private entries = new Map<string, Entry>();
  private signature = '';
  private generation = 0;
  private active?: Job;
  private approval?: Approval;
  private disposed = false;

  constructor(options: DraftImagesOptions) {
    this.cwd = options.cwd;
    this.dimensions = options.dimensions;
    this.onChange = options.onChange;
  }

  /** Track the first four distinct bounded references, in source order.
   * Changes anywhere in the supplied list invalidate an in-flight approval.
   * Unchanged references retain terminal results, even across other edits. */
  update(hrefs: readonly string[]): void {
    if (this.disposed) return;
    const hash = createHash('sha256');
    const selected = new Set<string>();
    for (const href of hrefs) {
      hash.update(`${href.length}:`).update(href, 'utf16le');
      if (selected.size < MAX_FILES && href.length <= MAX_HREF) selected.add(href);
    }
    const signature = hash.digest('hex');
    if (signature === this.signature) return;
    this.signature = signature;
    this.generation++;
    this.cancelApproval();
    this.active?.controller.abort();
    clearTimeout(this.active?.timer);
    const next = new Map<string, Entry>();
    for (const href of selected) {
      const previous = this.entries.get(href);
      next.set(href, previous ? { ...previous } : { href, image: { state: 'loading' }, bytes: 0 });
    }
    for (const entry of this.entries.values()) if (!next.has(entry.href)) this.forget(entry);
    this.entries = next;
    this.pump();
  }

  /** Results are detached from internal state; only ready entries carry bytes. */
  get(href: string): DraftImage | undefined {
    const image = this.entries.get(href)?.image;
    if (!image) return undefined;
    return image.dimensions ? { ...image, dimensions: { ...image.dimensions } } : { ...image };
  }

  /** One dialog for the currently blocked, verified exact targets (at most
   * four). Resolves after consent is applied and reads are queued, not after
   * loading. Denial/errors leave them blocked. Draft edits/disposal cancel the
   * wait even if the caller's dialog promise has not settled yet. */
  async approve(confirm: (names: string[], signal: AbortSignal) => Promise<boolean>): Promise<void> {
    if (this.disposed || this.approval) return;
    const entries = [...this.entries.values()].filter(
      (entry): entry is Entry & { file: NonNullable<Entry['file']> } => entry.image.state === 'blocked' && Boolean(entry.file),
    );
    if (!entries.length) return;
    const approval: Approval = { generation: this.generation, controller: new AbortController() };
    this.approval = approval;
    const names = [...new Set(entries.map(entry => entry.file.target))];
    const signal = approval.controller.signal;
    const accepted = await new Promise<boolean>(done => {
      const finish = (value: boolean) => { signal.removeEventListener('abort', cancel); done(value); };
      const cancel = () => finish(false);
      signal.addEventListener('abort', cancel, { once: true });
      // Do not show a dialog if the draft changes in the calling stack.
      void Promise.resolve().then(() => signal.aborted ? false : confirm(names, signal)).then(
        value => finish(value === true), () => finish(false));
    });
    if (this.approval !== approval) return;
    this.approval = undefined;
    if (!accepted || this.disposed || signal.aborted || approval.generation !== this.generation) return;
    for (const entry of entries) {
      entry.approved = true;
      entry.image = { state: 'loading' };
    }
    this.pump();
    this.notify();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.cancelApproval();
    this.active?.controller.abort();
    clearTimeout(this.active?.timer);
    for (const entry of this.entries.values()) this.forget(entry);
    this.entries.clear();
    this.signature = '';
    this.onChange = () => {};
  }

  private cancelApproval() {
    this.approval?.controller.abort();
    this.approval = undefined;
  }

  private forget(entry: Entry) {
    // An aborted job/dialog may still hold this entry until its promise drains.
    Object.assign(entry, { image: { state: 'unavailable' }, file: undefined, approved: false, bytes: 0 });
  }

  private current(job: Job) {
    return !this.disposed && job.generation === this.generation && this.entries.get(job.entry.href) === job.entry;
  }

  private notify() {
    if (!this.disposed) {
      try { this.onChange(); } catch { /* A repaint cannot break cleanup. */ }
    }
  }

  private check(job: Job) {
    if (!this.current(job) || performance.now() >= job.expires) job.controller.abort();
    job.controller.signal.throwIfAborted();
  }

  private finish(job: Job, image: DraftImage, file?: ExactFile, bytes = 0) {
    if (!this.current(job) || job.entry.image.state !== 'loading') return;
    Object.assign(job.entry, { image, file, bytes, approved: false });
    this.notify();
  }

  private pump() {
    if (this.disposed || this.active) return;
    const entry = [...this.entries.values()].find(candidate => candidate.image.state === 'loading');
    if (!entry) return;
    const job: Job = { entry, generation: this.generation, controller: new AbortController(), expires: performance.now() + DEADLINE_MS };
    this.active = job;
    job.timer = setTimeout(() => {
      job.controller.abort();
      this.finish(job, { state: 'unavailable' });
    }, DEADLINE_MS);
    job.timer.unref();
    void this.load(job).catch(() => this.finish(job, { state: 'unavailable' })).finally(() => {
      clearTimeout(job.timer);
      this.active = undefined;
      this.pump();
    });
  }

  private async load(job: Job) {
    await Promise.resolve();
    this.check(job);
    const { entry } = job;
    const { signal } = job.controller;
    const path = localPath(entry.href, this.cwd);
    const root = await realpath(this.cwd);
    this.check(job);
    checkPath(root);
    const target = await realpath(path);
    this.check(job);
    checkPath(target);
    const expected = entry.approved ? entry.file : undefined;
    if (expected && expected.target !== target) throw new Error('The image target changed.');
    const before = await lstat(target, { bigint: true });
    this.check(job);
    regular(before);
    if (expected && !sameFile(expected.metadata, before)) throw new Error('The authorized file changed.');
    const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      this.check(job);
      const metadata = await file.stat({ bigint: true });
      this.check(job);
      regular(metadata);
      if (!sameFile(before, metadata)) throw new Error('The opened file changed.');
      await assertExactLocalDescriptor(file, target, signal);
      this.check(job);
      const verifyPaths = async () => {
        if (await realpath(this.cwd) !== root) throw new Error('The working directory changed.');
        this.check(job);
        if (await realpath(path) !== target) throw new Error('The image target changed.');
        this.check(job);
        if (!sameFile(metadata, await lstat(target, { bigint: true }))) throw new Error('The image file changed.');
        this.check(job);
      };
      await verifyPaths();
      if (!inside(root, target) && !expected) {
        // Descriptor/stat verification only. Never read external source bytes
        // until this exact canonical path AND file identity have been approved.
        this.finish(job, { state: 'blocked' }, { target, metadata });
        return;
      }
      const size = Number(metadata.size);
      const cached = [...this.entries.values()].reduce((total, item) => total + item.bytes, 0);
      if (cached + size > MAX_TOTAL) throw new Error('Draft image byte limit exceeded.');
      const bytes = Buffer.alloc(size + 1);
      let total = 0;
      for (; total < bytes.length;) {
        this.check(job);
        const { bytesRead } = await file.read(bytes, total, Math.min(64 * 1024, bytes.length - total), total);
        this.check(job);
        if (!bytesRead) break;
        total += bytesRead;
      }
      if (total !== size || !sameFile(metadata, await file.stat({ bigint: true }))) throw new Error('The image changed during reading.');
      this.check(job);
      await assertExactLocalDescriptor(file, target, signal);
      this.check(job);
      await verifyPaths();
      const dataURL = rasterData(bytes.subarray(0, total));
      const mime = dataURL.slice(5, dataURL.indexOf(';'));
      const validated = boundedRaster(bytes.subarray(0, total), mime);
      const data = validated.bytes.toString('base64');
      const measured = this.dimensions(data, mime);
      const dimensions = measured ? { widthPx: measured.widthPx, heightPx: measured.heightPx } : undefined;
      this.check(job);
      if (!dimensions || !Number.isInteger(dimensions.widthPx) || !Number.isInteger(dimensions.heightPx) ||
          dimensions.widthPx < 1 || dimensions.heightPx < 1 || dimensions.widthPx > 8192 || dimensions.heightPx > 8192 ||
          dimensions.widthPx * dimensions.heightPx > 4_000_000 ||
          dimensions.widthPx !== validated.widthPx || dimensions.heightPx !== validated.heightPx) throw new Error('Invalid image dimensions.');
      this.finish(job, { state: 'ready', data, mime, dimensions }, undefined, size);
    } finally { await file.close(); }
  }
}
