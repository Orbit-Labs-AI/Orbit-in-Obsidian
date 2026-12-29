import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Guard } from "../../../contracts/guard.ts";
import { heldReasons, stopCauses, type HeldAction, type Carrier, type CarrierPort, type CarrierState, type FilePlace, type HeldWhy, type Piece, type Transport } from "../../../contracts/sync.ts";
import type { Clock, Name } from "../../../kernel/index.ts";
import { GitError, openGit, type GitRepository } from "../git/index.ts";
import { Exchange, type NoteHost, type Step } from "./exchange.ts";
import { Folder } from "./folder.ts";
import { isPrivate, most, neverMoves } from "./left-out.ts";
import { takeLock } from "./lock.ts";
import { WorkingCopy } from "./working-copy.ts";
import { explained, Trouble } from "./trouble.ts";

export type { Step } from "./exchange.ts";

export interface GitCarrierOptions extends NoteHost {
  readonly root: string;
  readonly configDir: string;
  readonly branch?: string;
  /** Outside the vault, on this device, carried by nothing. */
  readonly deviceDir: () => Promise<string>;
  readonly clock: Clock;
  readonly waits?: (path: string) => HeldWhy | null;
  readonly obsidianSync?: () => boolean;
  readonly passed?: (step: Step) => void | Promise<void>;
}

const pauses = { record: 400, page: 3_000, pages: 15_000, shortest: 10_000, longest: 300_000, retry: 30_000, retries: 600_000, hold: 120_000 } as const;
interface Opened { readonly repo: GitRepository; readonly exchange: Exchange; readonly release: () => Promise<void> }

type Decision = { head: string; follow: boolean; signal: AbortSignal; accepted: boolean; done(accepted: boolean): void };

export class GitCarrier implements Carrier, Transport {
  readonly most = most;
  readonly #is: GitCarrierOptions;
  #port: CarrierPort | undefined;
  readonly #watchers = new Set<() => void>();
  #life: AbortSignal | undefined;
  #run: AbortController | undefined;
  #ended: Promise<void> = Promise.resolve();
  #opened: Opened | undefined;
  #state: CarrierState;
  #guard: Guard | null = null;
  #receive?: ((paths: readonly string[]) => Promise<void>) | undefined;
  readonly #ignored = (path: string) => this.#opened?.exchange.ignored(path) ?? null;
  #wasOff = false;
  #ask = false;
  #all = false;
  #soon = Infinity;
  #calm = Infinity;
  #first = Infinity;
  #bell = new AbortController();
  #waiters: (() => void)[] = [];
  #touched = new Set<string>();
  #pause: number = pauses.shortest;
  #asked = -Infinity;
  #failures = 0;
  #busy = 0;
  #holds = 0;
  #round: Promise<void> = Promise.resolve();
  #decision: Decision | undefined;

  constructor(options: GitCarrierOptions) {
    this.#is = options;
    this.#state = this.#says(new Trouble("off"));
  }

  get kind(): "git" | "folder" { return this.#run ? "git" : "folder"; }
  /** Git programs started since this repository was opened. */
  get processes(): number { return this.#opened?.repo.stats.starts ?? 0; }

  get state(): CarrierState {
    const now = this.#state, waiting = this.#run ? this.#opened?.exchange.waiting ?? this.#touched.size : 0;
    if (waiting && now.phase === "settled") return { ...now, waiting, phase: "working" };
    return waiting === now.waiting ? now : { ...now, waiting };
  }

  async start(port: CarrierPort, signal: AbortSignal): Promise<void> {
    this.#port = port;
    this.#life = signal;
    this.#is.clock.woke(() => this.#arm(0, { ask: true, all: true }), signal);
    if (this.#run) this.#begin(this.#run);
    await new Promise<void>(resolve => signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve(), { once: true }));
    this.#run?.abort();
    for (const tell of this.#waiters.splice(0)) tell();
    await this.#ended;
  }

  use(on: boolean, guard: Guard | null, receive?: (paths: readonly string[]) => Promise<void>): void {
    this.#receive = receive;
    const previous = this.#guard;
    this.#guard = guard;
    if (previous !== guard && this.#run) {
      previous?.ignoresChanged();
      if (on) guard?.ignoresChanged(this.#ignored);
      this.#arm(0, { all: true });
    }
    if (!on && this.#run) this.#wasOff = true;
    if (on === !!this.#run) return;
    if (!on) {
      this.#run!.abort();
      for (const tell of this.#waiters.splice(0)) tell();
      this.#run = undefined;
      this.#show(this.#says(new Trouble("off")));
      this.#port?.proven?.();
      return;
    }
    this.#run = new AbortController();
    guard?.ignoresChanged(this.#ignored);
    if (this.#life) this.#begin(this.#run);
  }

  async now(signal: AbortSignal): Promise<void> {
    if (!this.#run) return;
    const done = Promise.withResolvers<void>();
    this.#waiters.push(done.resolve);
    signal.addEventListener("abort", () => done.resolve(), { once: true });
    this.#arm(0, { ask: true, all: true });
    await done.promise;
    signal.throwIfAborted();
  }

  nudge(): void { this.#arm(pauses.record); }

  touched(path: string, { folder = false, byOrbit = false } = {}): void {
    if (!this.#run || neverMoves(path) === "excluded") return;
    if (/(^|\/)\.(gitignore|gitattributes)$|^\.git\/info\/(exclude|attributes)$/.test(path)) {
      this.#opened?.exchange.invalidateRules();
      return this.#arm(pauses.record, { all: true });
    }
    if (neverMoves(path) === "hidden") return;
    if (folder) {
      this.#opened?.exchange.invalidate(path);
      this.#tell();
      return this.#arm(pauses.page, { all: true });
    }
    if (this.#opened) this.#opened.exchange.touch(path, byOrbit); else this.#touched.add(path);
    this.#tell();
    if (path.startsWith("Orbit/")) return this.nudge();
    const now = this.#is.clock.now();
    this.#first = Math.min(this.#first, now + pauses.pages);
    this.#calm = Math.min(this.#first, now + pauses.page);
    this.#bell.abort();
  }

  attended(front = false): void {
    if (this.#is.clock.now() - this.#asked >= (front ? Math.min(this.#pause, pauses.shortest) : this.#pause)) this.#arm(0, { ask: true });
  }

  closed(): void { if ([...this.held()].some(([, why]) => why === "open")) this.#arm(pauses.record); }

  online(): void { this.#failures = 0; this.#arm(0, { ask: true }); }

  async hold(_why: Name, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    this.#holds++;
    void this.#is.clock.wait(pauses.hold, signal).then(() => { this.#holds--; this.#arm(0); });
    await this.#round;
  }

  carries(path: string, bytes: number): ReturnType<Carrier["carries"]> {
    const why = neverMoves(path) ?? (isPrivate(path) ? "private" : bytes > most ? "too-large" : null);
    return why ? { yes: false, why, says: heldReasons[why] } : { yes: true };
  }

  arrived(piece: Piece) { return this.#run && this.#opened?.exchange.arrived(piece) ? "yes" as const : "not-yet" as const; }

  place(path: string): FilePlace | null { return this.#run && this.#opened ? this.#opened.exchange.place(path) : { at: "here", why: null }; }

  watch(told: () => void) { this.#watchers.add(told); return () => this.#watchers.delete(told); }

  #tell() {
    this.#port?.state?.(this.state);
    for (const tell of this.#watchers) tell();
  }

  choices(path: string) { return this.#opened?.exchange.choices(path) ?? null; }

  async choose(path: string, version: string, action: HeldAction, signal: AbortSignal) {
    await this.#round;
    signal.throwIfAborted();
    const exchange = this.#opened?.exchange;
    return !!this.#run && !!exchange && exchange.choose(path, version, action, () => this.now(signal));
  }

  keepBranch(head: string, signal: AbortSignal) { return this.#decide(head, false, signal); }
  followAgain(head: string, signal: AbortSignal) { return this.#decide(head, true, signal); }

  async #decide(head: string, follow: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!this.#run || this.#holds || this.#decision || this.#opened?.exchange.ownCommits?.head !== head) return false;
    const { promise, resolve } = Promise.withResolvers<boolean>();
    this.#decision = { head, follow, signal, accepted: false, done: resolve };
    this.#bell.abort();
    return promise;
  }

  *held(): Generator<readonly [string, HeldWhy]> {
    if (this.#run && this.#opened) yield* this.#opened.exchange.held;
  }

  #arm(ms: number, { ask = false, all = false } = {}): void {
    if (!this.#run) return;
    this.#ask ||= ask;
    this.#all ||= all;
    this.#soon = Math.min(this.#soon, this.#is.clock.now() + ms);
    this.#bell.abort();
  }

  #begin(run: AbortController): void {
    const signal = AbortSignal.any([run.signal, this.#life!]);
    this.#ask = this.#all = true;
    this.#soon = -Infinity;
    this.#ended = this.#ended.then(() => this.#loop(signal));
  }

  async #loop(signal: AbortSignal): Promise<void> {
    const { clock } = this.#is;
    try {
      while (!signal.aborted) {
        const decision = this.#decision;
        if (decision) {
          this.#decision = undefined;
          try {
            if (!this.#holds && !decision.signal.aborted) {
              this.#round = this.#once(false, false, AbortSignal.any([signal, decision.signal]), decision);
              await this.#round;
            }
          } finally { decision.done(decision.accepted); }
          continue;
        }
        const ms = Math.min(this.#soon, this.#calm) - clock.now();
        if (ms > 0 || this.#holds) {
          this.#bell = new AbortController();
          const either = AbortSignal.any([signal, this.#bell.signal]);
          if (this.#holds) this.#show(this.#says(new Trouble("held")));
          await (ms === Infinity || this.#holds ? new Promise(resolve => either.addEventListener("abort", resolve, { once: true })) : clock.wait(ms, either));
          continue;
        }
        const ask = this.#ask, all = this.#all, waiters = this.#waiters.splice(0);
        this.#ask = this.#all = false;
        this.#soon = this.#calm = this.#first = Infinity;
        this.#round = this.#once(ask, all, signal);
        await this.#round;
        for (const tell of waiters) tell();
      }
    } finally {
      this.#decision?.done(false);
      this.#decision = undefined;
      await this.#close();
    }
  }

  async #once(ask: boolean, all: boolean, signal: AbortSignal, decision?: Decision): Promise<void> {
    const { clock } = this.#is;
    let unlock: (() => Promise<void>) | null = null, before: string | null = null;
    this.#show({ ...this.#state, phase: "working", says: null, cause: null });
    try {
      await this.#alone();
      const { repo, exchange } = this.#opened ??= await this.#open(signal);
      unlock = await takeLock(repo.folder, clock, signal);
      if (!unlock) throw new Trouble("locked");
      if (decision) {
        decision.accepted = await exchange.decide(decision.head, decision.follow, signal);
        this.#show(this.#says(null));
        return;
      }
      before = exchange.tip;
      await exchange.round(all, signal, tries => clock.wait(Math.random() * 200 * 2 ** tries + 50, signal));
      this.#failures = 0;
      const news = exchange.tip !== before;
      if (news || ask) this.#asked = clock.now();
      this.#pause = news ? pauses.shortest : ask ? Math.min(this.#pause * 2, pauses.longest) : this.#pause;
      if (exchange.waiting && this.#soon === Infinity && this.#calm === Infinity) this.#arm(pauses.record);
      if (![...exchange.held.values()].includes("busy")) this.#busy = 0;
      else if (this.#busy < 3) this.#arm(500 * 2 ** this.#busy++);
      this.#show(this.#says(null));
    } catch (error) {
      if (signal.aborted) return;
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOSPC" || code === "EDQUOT") error = new GitError("no-space");
      if (["ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS"].includes(code ?? "")) error = new Trouble("volume");
      const [phase] = explained(error);
      this.#asked = clock.now();
      if (error instanceof Trouble && error.kind === "policy") {
        await this.#close();
        this.#guard?.ignoresChanged(this.#ignored);
        this.#all = true;
      }
      if (all) this.#all = true;
      if (!this.#opened || this.#opened.exchange.waiting || phase === "working" || phase === "paused") {
        const wait = phase === "working" || phase === "paused" ? 5_000 : pauses.retry;
        if (phase !== "not-set-up" && phase !== "stopped") this.#arm(Math.min(wait * 2 ** this.#failures++, pauses.retries), { ask: true });
      }
      this.#show(this.#says(error));
    } finally { await unlock?.(); }
  }

  async #open(signal: AbortSignal): Promise<Opened> {
    const { root, clock, waits = () => null, passed = () => {} } = this.#is;
    const deviceDir = await this.#is.deviceDir(), repo = await openGit(root, signal, { deviceDir });
    let release;
    try {
      const [work, git] = await Promise.all([stat(root), stat(repo.folder)]);
      if (work.dev !== git.dev) throw new Trouble("volume");
      release = await takeLock(repo.folder, clock, signal, ".orbit-owner");
      if (!release) throw new Trouble("locked");
      const copy = new WorkingCopy(repo, root, deviceDir, () => this.#alone());
      const settings = await copy.bind(this.#wasOff, signal, this.#is.branch);
      this.#wasOff = false;
      const owner = this;
      const exchange = new Exchange({
        repo, ...settings, copy, waits, passed, note: this.#is.note, carriedMoves: this.#is.carriedMoves, port: this.#port!,
        get guard() { return owner.#guard!; }, get receive() { return owner.#receive; },
        now: () => clock.now(), folder: new Folder(root, repo.objectFormat, repo.folder, repo.common, settings.excludes),
      });
      for (const path of this.#touched) exchange.touch(path);
      this.#touched.clear();
      return { repo, exchange, release };
    } catch (error) {
      try { await release?.(); } finally { await repo.dispose(); }
      throw error;
    }
  }

  async #alone(): Promise<void> {
    const { root, configDir, obsidianSync } = this.#is;
    const plugins: unknown = await readFile(join(root, configDir, "community-plugins.json"), "utf8").then(JSON.parse)
      .catch(error => { if (error.code === "ENOENT") return []; throw new Trouble("plugins"); });
    if (!Array.isArray(plugins) || !plugins.every(value => typeof value === "string")) throw new Trouble("plugins");
    if (plugins.includes("orbit-sync")) throw new Trouble("old-sync");
    if (obsidianSync?.()) throw new Trouble("second");
    if (!this.#guard) throw new Trouble("unguarded");
  }

  async #close(): Promise<void> {
    const old = this.#opened;
    this.#opened = undefined;
    if (!old) return;
    try { await old.exchange.leave(); }
    finally { try { await old.release(); } finally { await old.repo.dispose(); } }
  }

  #says(error: unknown): CarrierState {
    const waiting = this.#opened?.exchange.waiting ?? 0;
    const ownCommits = this.#run && this.#opened?.exchange.ownCommits;
    const at = (phase: CarrierState["phase"], says: Name | null): CarrierState => {
      const since = this.#state?.phase === phase && this.#state.since ? this.#state.since : new Date(this.#is.clock.now()).toISOString();
      const kind = error instanceof Trouble || error instanceof GitError ? error.kind : null;
      return { phase, waiting, since, says, ...ownCommits && { ownCommits }, cause: error ? stopCauses.find(value => value === kind) ?? "unknown" : null };
    };
    if (error) return at(...explained(error));
    if (waiting) return at("working", null);
    const exchange = this.#opened?.exchange;
    if (ownCommits && !ownCommits.kept) {
      const reason = heldReasons[ownCommits.reason];
      return at("settled", {
        zh: "此分支有无法共享的本地提交。" + reason.zh,
        en: "This branch has commits of its own that can't be shared. " + reason.en,
      });
    }
    if (exchange?.apart && exchange.pendingIncoming) return at("settled", {
      zh: "有收到的修改尚待处理，本地分支还没跟上远端。丢弃修改前请先核对，以免撤销他人的工作",
      en: "The local branch is behind because incoming changes are pending. Review before discarding changes to avoid undoing someone else’s work",
    });
    if (exchange?.apart && !ownCommits) return at("settled", {
      zh: "本地分支有独立提交或暂存修改，未跟进远端。请先核对再丢弃修改",
      en: "The local branch has separate commits or staged edits and did not follow the server. Review before discarding changes",
    });
    const held = [...this.held()], first = held[0];
    if (!first) return at("settled", null);
    const reason = heldReasons[first[1]];
    return at("settled", {
      zh: held.length + " 个文件未同步。" + (held.length > 1 ? "首项原因：" : "") + reason.zh,
      en: held.length + (held.length === 1 ? " file held back. " : " files held back. First reason: ") + reason.en,
    });
  }

  #show(now: CarrierState): void {
    this.#state = now;
    this.#tell();
  }
}
