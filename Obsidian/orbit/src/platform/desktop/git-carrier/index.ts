import { logFolder } from "../../../shared/orbit-root.ts";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { GitChoice } from "../../../contracts/git-backup.ts";
import type { Guard } from "../../../contracts/guard.ts";
import { automation, preferredGit, type RunningGit } from "../git-backup/automation.ts";
import { heldReasons, stopCauses, type HeldAction, type Carrier, type CarrierPort, type CarrierState, type FilePlace, type HeldWhy, type Piece, type Transport } from "../../../contracts/sync.ts";
import type { Clock, Name } from "../../../kernel/index.ts";
import { GitError, openGit, type GitRepository } from "../git/index.ts";
import { ensurePrivateFolder, type PrivateFolderState } from "../git/private.ts";
import { DesktopGuard } from "../guard-git.ts";
import { Exchange, type ExclusiveCleanup, type NoteHost, type Step } from "./exchange.ts";
import type { DeviceSummary } from "../../../contracts/transfer.ts";
import { Folder } from "./folder.ts";
import { most, neverMoves } from "./left-out.ts";
import { takeLock } from "./lock.ts";
import { WorkingCopy } from "./working-copy.ts";
import { isKeptCopy } from "./aside.ts";
import { EditWindow, recordDelay, RemoteChecks } from "./timing.ts";
import { explained, Trouble } from "./trouble.ts";

export type { Step } from "./exchange.ts";

export interface GitCarrierOptions extends NoteHost {
  readonly root: string;
  readonly configDir: string;
  readonly runningGit?: () => RunningGit | null;
  readonly reloadGit?: () => Promise<void>;
  readonly openPaths?: () => readonly string[];
  readonly branch?: string;
  /** Outside the vault, on this device, carried by nothing. */
  readonly deviceDir: () => Promise<string>;
  readonly clock: Clock;
  readonly waits?: (path: string) => HeldWhy | null;
  readonly obsidianSync?: () => boolean;
  readonly passed?: (step: Step) => void | Promise<void>;
}

export async function withoutOldSync(options: GitCarrierOptions) {
  const { root, configDir } = options;
  const plugins: unknown = await readFile(join(root, configDir, "community-plugins.json"), "utf8").then(JSON.parse)
    .catch(error => { if (error.code === "ENOENT") return []; throw new Trouble("plugins"); });
  if (!Array.isArray(plugins) || !plugins.every(value => typeof value === "string")) throw new Trouble("plugins");
  if (plugins.includes("orbit-sync")) throw new Trouble("old-sync");
  if (plugins.includes("obsidian-git") && (await automation(options)).active) throw new Trouble("plugins");
}

export async function ownWorktree({ root, clock }: GitCarrierOptions, repo: GitRepository, signal: AbortSignal) {
  const [work, git] = await Promise.all([stat(root), stat(repo.folder)]);
  if (work.dev !== git.dev) throw new Trouble("volume");
  const release = await takeLock(repo.folder, clock, signal, ".orbit-owner");
  if (!release) throw new Trouble("locked");
  return release;
}

export function accepts(choice: GitChoice, mode: "backup" | "sync") {
  return choice[mode] === true && choice[mode === "sync" ? "backup" : "sync"] === false && choice.runner === "orbit"
    && Number.isInteger(choice.interval) && choice.interval >= 5 && choice.interval <= 120
    && typeof choice.branch === "string" && typeof choice.program === "string" && (choice.probe === null || typeof choice.probe === "function");
}

export interface BackupLoop {
  touch(path: string, deleted: boolean): void;
  held(): void;
  round(all: boolean, signal: AbortSignal): Promise<number | null>;
  close(): Promise<void>;
}

const pauses = { retry: 30_000, retries: 600_000, hold: 120_000 } as const;
interface Opened { readonly checks: RemoteChecks; readonly repo: GitRepository; readonly exchange: Exchange; readonly release: Awaited<ReturnType<typeof ownWorktree>> }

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
  #lookup: Parameters<Guard["ignoresChanged"]>[0];
  #wasOff = false;
  #requested: Guard | null | false = false;
  #changing = false;
  #restart = false;
  #choice: GitChoice | null | undefined;
  #look = false;
  readonly #edits = new EditWindow();
  #all = false;
  #soon = Infinity;
  #bell = new AbortController();
  #waiters: (() => void)[] = [];
  #touched = new Set<string>();
  readonly #leaving = new Set<(signal: AbortSignal) => Promise<unknown>>();
  readonly #moves: { from: string; to: string; folder: boolean }[] = [];
  #failures = 0;
  #busy = 0;
  #holds = 0;
  #suspended = false;
  #round: Promise<void> = Promise.resolve();
  #decision: Decision | undefined;
  #backup: BackupLoop | undefined;
  #recording = false;
  #privateExclude: { readonly promise: Promise<PrivateFolderState>; readonly cancel: AbortController; waiters: number } | undefined;

  readonly team: DesktopGuard;

  constructor(options: GitCarrierOptions) {
    this.team = new DesktopGuard(options.root, options.clock, () => this.#opened?.repo, options.openPaths);
    this.#is = options;
    this.#state = this.#says(new Trouble("off"));
  }

  async #openPrivateRepo(signal: AbortSignal) {
    return openGit(this.#is.root, signal, { gitPath: await preferredGit(this.#is, this.#choice?.program), historyOnly: true });
  }

  async privateFolderProof(signal: AbortSignal) {
    const repo = await this.#openPrivateRepo(signal);
    try { return await repo.privateFolderProof(signal); }
    finally { await repo.dispose(); }
  }

  ensurePrivateFolderExcluded(signal: AbortSignal): Promise<PrivateFolderState> {
    if (signal.aborted) return Promise.reject(signal.reason ?? new GitError("cancelled"));
    let flight = this.#privateExclude;
    if (!flight) {
      const cancel = new AbortController();
      let accepted: { readonly exchange: Exchange; readonly epoch: number | null } | undefined;
      const run = ensurePrivateFolder(async runSignal => {
        const repo = await this.#openPrivateRepo(runSignal ?? cancel.signal);
        return {
          prove: sig => repo.privateFolderProof(sig),
          history: sig => repo.privateFolderHistory(sig),
          common: async () => repo.common,
          prefix: async () => "",
          close: () => repo.dispose(),
        };
      }, cancel.signal, {
        onWritten: async write => {
          const exchange = this.#opened?.exchange;
          if (!exchange) return;
          accepted = { exchange, epoch: await exchange.acceptOwnExclude(write) };
        },
        onProven: async write => {
          if (!accepted || this.#opened?.exchange !== accepted.exchange) return;
          await accepted.exchange.confirmOwnExclude(write, accepted.epoch);
        },
      });
      const entry = { cancel, waiters: 0, promise: run.finally(() => { if (this.#privateExclude === entry) this.#privateExclude = undefined; }) };
      entry.promise.catch(() => {});
      this.#privateExclude = flight = entry;
    }
    const active = flight;
    active.waiters++;
    return new Promise<PrivateFolderState>((resolve, reject) => {
      let settled = false;
      const release = () => {
        if (settled) return false;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        active.waiters--;
        return true;
      };
      const onAbort = () => {
        if (!release()) return;
        if (active.waiters === 0) active.cancel.abort();
        reject(signal.reason ?? new GitError("cancelled"));
      };
      signal.addEventListener("abort", onAbort, { once: true });
      active.promise.then(
        value => { if (release()) resolve(value); },
        error => { if (release()) reject(error); },
      );
    });
  }

  async ignored(path: string, signal?: AbortSignal): Promise<boolean | null> {
    const exchange = this.#opened?.exchange, life = signal ?? this.#life;
    return exchange && life ? exchange.ask(path, life) : null;
  }

  get kind(): "git" | "folder" { return this.#run ? "git" : "folder"; }
  get configured(): boolean {
    return Boolean(this.#run || this.#requested !== false || this.#choice?.sync === true || this.#is.obsidianSync?.());
  }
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
    this.#is.clock.woke(() => this.#arm(0, { all: true }), signal);
    if (this.#run) this.#begin(this.#run);
    await new Promise<void>(resolve => signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve(), { once: true }));
    try { this.#apply(); }
    finally { await this.#ended; }
  }

  configure(choice: GitChoice | null): Promise<void> {
    const was = this.#choice, before = this.#run, drained = this.#ended;
    this.#choice = choice;
    const restart = !!before && (was?.program !== choice?.program || was?.branch !== choice?.branch ||
      was?.interval !== choice?.interval || was?.probe !== choice?.probe);
    this.#restart ||= restart;
    this.#apply();
    return !restart && before && this.#run === before ? Promise.resolve() : drained;
  }

  use(on: boolean, guard: Guard | null, receive?: (paths: readonly string[]) => Promise<void>): void {
    this.#requested = on ? guard : false;
    this.#receive = receive;
    this.#apply();
  }

  #apply(refresh = false) {
    if (this.#changing || this.#backup) return;
    this.#changing = true;
    const errors: unknown[] = [];
    const detach = (guard: Guard) => {
      try { guard.ignoresChanged(); }
      catch (error) { errors.push(error); }
    };
    try {
      for (;;) {
        const choice = this.#choice, previous = this.#guard;
        const allowed = choice === undefined || !!choice && accepts(choice, "sync");
        const target = allowed && !this.#life?.aborted ? this.#requested : false;
        if (!target || this.#restart) {
          this.#restart = false;
          this.#guard = null;
          this.#lookup = undefined;
          try { this.#stop(); }
          finally { if (previous) detach(previous); }
          if (previous) continue;
          if (!target) {
            const cause = target === null ? "unguarded" : "off";
            if (this.#state.cause === cause) break;
            this.#show(this.#says(new Trouble(cause)));
            continue;
          }
        }
        if (refresh || target !== this.#guard) {
          refresh = false;
          this.#guard = target;
          const lookup = (path: string): boolean | null => {
            if (this.#guard !== target || this.#lookup !== lookup) return null;
            const exchange = this.#opened?.exchange;
            if (!exchange) return null;
            const known = exchange.ignored(path);
            if (known === null && this.#life) exchange.warm(path, this.#life);
            return known;
          };
          this.#lookup = lookup;
          try { target.ignoresChanged(lookup); }
          catch (error) {
            errors.push(error);
            this.#lookup = undefined;
            this.#guard = previous;
            if (previous !== target) detach(target);
            this.#requested = false;
            continue;
          }
          if (previous && previous !== target) detach(previous);
          if (this.#run && previous !== target) this.#arm(0, { all: true });
          continue;
        }
        if (!this.#run) {
          this.#run = new AbortController();
          if (this.#life) this.#begin(this.#run);
        }
        break;
      }
    } finally { this.#changing = false; }
    if (errors.length > 1) throw new AggregateError(errors, "Git guard change failed");
    if (errors.length) throw errors[0];
  }

  #stop() {
    if (!this.#run) return;
    this.#wasOff = true;
    const run = this.#run;
    this.#run = undefined;
    run.abort();
    this.#edits.reset();
    this.#look = false;
    this.#failures = this.#busy = 0;
    for (const tell of this.#waiters.splice(0)) tell();
    this.#show(this.#says(new Trouble("off")));
    this.#port?.proven?.();
  }

  record(backup: BackupLoop, signal: AbortSignal): Promise<void> {
    if (this.#run || this.#backup || this.#choice !== null) throw new Trouble("second");
    this.#backup = backup;
    this.#all = true;
    this.#soon = -Infinity;
    this.#ended = this.#ended.then(() => this.#loop(this.#life ? AbortSignal.any([signal, this.#life]) : signal, backup));
    return this.#ended;
  }

  get onHold() { return this.#holds > 0; }

  suspend(on: boolean): void {
    if (this.#suspended === on) return;
    this.#suspended = on;
    this.#holds += on ? 1 : -1;
    if (on) for (const finish of this.#waiters.splice(0)) finish();
    this.#arm(0, { all: true });
  }

  async drained(): Promise<void> {
    await this.#round;
    if (this.#cleaning) await Promise.allSettled([this.#cleaning]);
  }

  async recordNow(signal: AbortSignal): Promise<void> {
    if (!this.#backup || this.#holds) return;
    if (this.#recording) await this.#round;
    else await this.#request(signal);
    signal.throwIfAborted();
  }

  async now(signal: AbortSignal): Promise<void> {
    if (this.#run && !this.#holds) await this.#request(signal);
  }

  async #request(signal: AbortSignal) {
    signal.throwIfAborted();
    const done = Promise.withResolvers<void>();
    const finish = () => done.resolve();
    this.#waiters.push(finish);
    signal.addEventListener("abort", finish, { once: true });
    this.#arm(0, { all: true });
    await done.promise;
    signal.removeEventListener("abort", finish);
    signal.throwIfAborted();
  }

  nudge(): void { this.#touch(logFolder); }

  #touch(path: string) {
    if (!this.#run && !this.#backup) return;
    this.#edits.touch(path, this.#is.clock.now());
    if (this.#edits.editing) this.#opened?.checks.edited();
    this.#bell.abort();
  }

  renamed(from: string, to: string, folder = false) {
    if (this.#run) {
      if (this.#opened) this.#opened.exchange.renamed(from, to, folder);
      else this.#moves.push({ from, to, folder });
    }
    this.touched(from, { folder, deleted: true });
    this.touched(to, { folder });
  }

  leaving(prepare: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal): void {
    if (signal.aborted) return;
    this.#leaving.add(prepare);
    signal.addEventListener("abort", () => this.#leaving.delete(prepare), { once: true });
  }

  async prepare(signal: AbortSignal): Promise<void> { for (const prepare of [...this.#leaving]) await prepare(signal); }

  touched(path: string, { folder = false, byOrbit = false, deleted = false } = {}): void {
    if (!this.#run && !this.#backup) return;
    const reason = neverMoves(path);
    if (reason === "excluded") {
      if (this.#run && deleted && isKeptCopy(path)) this.#arm(recordDelay, { all: true });
      return;
    }
    if (/(^|\/)\.(gitignore|gitattributes)$|^\.git\/info\/(exclude|attributes)$/.test(path)) {
      this.#opened?.exchange.invalidateRules();
      return this.#arm(recordDelay, { all: true });
    }
    if (reason === "hidden") return;
    if (this.#backup) {
      this.#all ||= folder;
      this.#backup.touch(path, !folder && deleted);
      return this.#touch(path);
    }
    if (folder) {
      this.#opened?.exchange.invalidate(path);
      this.#tell();
      this.#all = true;
      return this.#touch(path);
    }
    if (this.#opened) {
      this.#opened.exchange.touch(path, byOrbit);
      if (this.#life) this.#opened.exchange.warm(path, this.#life);
    } else this.#touched.add(path);
    this.#tell();
    this.#touch(path);
  }

  attended(front = false, writing = false): void {
    if (!this.#run || !this.#guard || !this.#opened) return;
    if (writing) this.#opened.checks.edited();
    if (this.#look || this.#holds || this.#edits.editing || this.#failures || this.#state.phase === "working") return;
    if (!this.#opened.checks.due(front)) return;
    this.#look = true;
    this.#bell.abort();
  }

  closed(): void { if ([...this.held()].some(([, why]) => why === "open")) this.#arm(recordDelay); }

  online(): void { this.#failures = 0; this.#arm(0); }

  #cleaning: Promise<boolean> | undefined;
  readonly cleanup = {
    ready: () => Boolean(this.#run && this.#opened && this.#guard && !this.onHold && !this.#cleaning &&
      this.state.phase === "settled" && !this.state.waiting && !this.state.ownCommits),
    watch: (tell: () => void) => this.watch(tell),
    review: async (view: DeviceSummary, signal: AbortSignal) => {
      const opened = this.#opened;
      if (!opened || !this.cleanup.ready()) throw new Trouble("held");
      return opened.exchange.cleanup(view, signal, async (stop, work) => {
        const run = this.#run;
        if (this.#cleaning || !run || this.#opened !== opened || !this.#suspended || this.#holds !== 1) return false;
        const held = AbortSignal.any([stop, run.signal]);
        this.#holds++;
        try {
          this.#cleaning = this.#underLock(opened, held, work);
          return await this.#cleaning;
        } finally {
          this.#cleaning = undefined;
          this.#holds--;
          this.#arm(0, { all: true });
        }
      });
    },
  };

  async #underLock(opened: Opened, signal: AbortSignal, work: Parameters<ExclusiveCleanup>[1]) {
    await this.#round;
    const unlock = await takeLock(opened.repo.folder, this.#is.clock, signal);
    if (!unlock) return false;
    try {
      const verify = async () => {
        await unlock.verify();
        await opened.release.verify();
        signal.throwIfAborted();
        if (this.#opened !== opened || !this.#suspended || this.#holds !== 2) throw new Trouble("held");
      };
      await verify();
      return await work(signal, verify);
    } finally { await unlock(); }
  }

  async hold(_why: Name, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    this.#holds++;
    if (this.#backup) this.#bell.abort();
    void this.#is.clock.wait(pauses.hold, signal).then(() => { this.#holds--; this.#arm(0); });
    await this.drained();
  }

  carries(path: string, bytes: number): ReturnType<Carrier["carries"]> {
    const why = neverMoves(path) ?? (bytes > most ? "too-large" : null);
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

  incomingDetails(path: string) { return this.#opened?.exchange.incomingDetails(path) ?? null; }

  compare(path: string, signal: AbortSignal) {
    return this.#opened ? this.#opened.exchange.compare(path, signal) : Promise.resolve(null);
  }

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
    if (!this.#run || !this.#opened) return;
    yield* this.#opened.exchange.held;
    for (const path of this.#opened.exchange.copies) yield [path, "kept-copy"];
  }

  #arm(ms: number, { all = false } = {}): void {
    if (!this.#run && !this.#backup) return;
    this.#all ||= all;
    this.#soon = Math.min(this.#soon, this.#is.clock.now() + ms);
    this.#bell.abort();
  }

  #begin(run: AbortController): void {
    const signal = AbortSignal.any([run.signal, this.#life!]);
    this.#all = true;
    this.#soon = -Infinity;
    this.#ended = this.#ended.then(() => this.#loop(signal));
  }

  async #loop(signal: AbortSignal, backup?: BackupLoop): Promise<void> {
    const { clock } = this.#is;
    try {
      while (!signal.aborted) {
        const decision = this.#decision;
        if (decision) {
          this.#decision = undefined;
          try {
            if (!backup && !this.#holds && !decision.signal.aborted) {
              this.#round = this.#once(false, AbortSignal.any([signal, decision.signal]), decision);
              await this.#round;
            }
          } finally { decision.done(decision.accepted); }
          continue;
        }
        const ms = Math.min(this.#soon, this.#edits.due) - clock.now();
        if (ms > 0 || this.#holds) {
          this.#bell = new AbortController();
          const either = AbortSignal.any([signal, this.#bell.signal]);
          if (this.#look && !this.#holds && this.#opened) {
            const { checks, exchange } = this.#opened;
            if (!this.#edits.editing && !this.#is.obsidianSync?.() && await checks.fetch(exchange.tip, either) && !either.aborted) this.#arm(0);
            this.#look = false;
            continue;
          }
          if (this.#holds) {
            if (backup) backup.held(); else this.#show(this.#says(new Trouble("held")));
          }
          await (ms === Infinity || this.#holds ? new Promise(resolve => either.addEventListener("abort", resolve, { once: true })) : clock.wait(ms, either));
          continue;
        }
        const all = this.#all, waiters = this.#waiters.splice(0);
        this.#look = this.#all = false;
        this.#soon = Infinity;
        this.#edits.take(clock.now());
        this.#recording = !!backup;
        this.#round = backup ? backup.round(all, signal).then(delay => {
          if (!signal.aborted && delay !== null) this.#arm(delay, { all: true });
        }) : this.#once(all, signal);
        try { await this.#round; }
        finally {
          this.#recording = false;
          for (const tell of waiters) tell();
        }
      }
    } finally {
      this.#decision?.done(false);
      this.#decision = undefined;
      if (backup) {
        this.#backup = undefined;
        this.#edits.reset();
        for (const tell of this.#waiters.splice(0)) tell();
        await backup.close();
      } else await this.#close();
    }
  }

  async #once(all: boolean, signal: AbortSignal, decision?: Decision): Promise<void> {
    const { clock } = this.#is;
    let unlock: (() => Promise<void>) | null = null, state: CarrierState;
    this.#show({ ...this.#state, phase: "working", says: null, cause: null });
    try {
      await this.#alone();
      const { repo, exchange, checks } = this.#opened ??= await this.#open(signal);
      unlock = await takeLock(repo.folder, clock, signal);
      if (!unlock) throw new Trouble("locked");
      if (decision) {
        decision.accepted = await exchange.decide(decision.head, decision.follow, signal);
        this.#show(this.#says(null));
        return;
      }
      if (all) await this.team.beforePass(signal);
      const before = exchange.tip;
      await exchange.round(all, signal, tries => clock.wait(Math.random() * 200 * 2 ** tries + 50, signal));
      if (signal.aborted) return;
      this.#failures = 0;
      checks.checked(!!before && exchange.tip !== before);
      if (exchange.waiting && this.#soon === Infinity && this.#edits.due === Infinity) this.#arm(recordDelay);
      if (![...exchange.held.values()].includes("busy")) this.#busy = 0;
      else if (this.#busy < 3) this.#arm(500 * 2 ** this.#busy++);
      state = this.#says(null);
    } catch (error) {
      if (signal.aborted) return;
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOSPC" || code === "EDQUOT") error = new GitError("no-space");
      if (["ENOTSUP", "EOPNOTSUPP", "EXDEV", "ENOSYS"].includes(code ?? "")) error = new Trouble("volume");
      const [phase] = explained(error);
      this.#opened?.checks.checked(false);
      if (error instanceof Trouble && error.kind === "policy") {
        await this.#close();
        if (signal.aborted) return;
        try { this.#apply(true); }
        catch (failure) {
          this.#show(this.#says(this.#run ? failure : new Trouble("unguarded")));
          return;
        }
        if (signal.aborted) return;
        this.#all = true;
      }
      if (all) this.#all = true;
      if (!this.#opened || this.#opened.exchange.waiting || phase === "working" || phase === "paused") {
        const wait = phase === "working" || phase === "paused" ? 5_000 : pauses.retry;
        if (phase !== "not-set-up" && phase !== "stopped") this.#arm(Math.min(wait * 2 ** this.#failures++, pauses.retries));
      }
      state = this.#says(error);
    } finally { await unlock?.(); }
    if (!signal.aborted) this.#show(state);
  }

  async #open(signal: AbortSignal): Promise<Opened> {
    const { root, clock, waits = () => null, passed = () => {} } = this.#is;
    const deviceDir = await this.#is.deviceDir(), repo = await openGit(root, signal, { deviceDir, gitPath: await preferredGit(this.#is, this.#choice?.program) });
    let release;
    try {
      release = await ownWorktree(this.#is, repo, signal);
      const copy = new WorkingCopy(repo, root, deviceDir, () => this.#alone());
      const settings = await copy.bind(this.#wasOff, signal, this.#choice?.branch ?? this.#is.branch);
      this.#wasOff = false;
      const owner = this;
      const folder = new Folder(root, repo.objectFormat, repo.folder, repo.common, settings.excludes);
      await folder.initExclude();
      const exchange = new Exchange({
        repo, ...settings, team: this.team, copy, waits, passed, note: this.#is.note, carriedMoves: this.#is.carriedMoves, port: this.#port!,
        ignoresChanged: () => { if (owner.#opened?.exchange === exchange) owner.#apply(true); },
        prepare: signal => owner.prepare(signal),
        get guard() { if (!owner.#guard) throw new Trouble("unguarded"); return owner.#guard; }, get receive() { return owner.#receive; },
        now: () => clock.now(), folder,
      });
      for (const path of this.#touched) exchange.touch(path);
      for (const { from, to, folder } of this.#moves.splice(0)) exchange.renamed(from, to, folder);
      this.#touched.clear();
      const checks = new RemoteChecks(clock, settings.remote, this.#choice ?? undefined);
      return { repo, exchange, checks, release };
    } catch (error) {
      try { await release?.(); } finally { await repo.dispose(); }
      throw error;
    }
  }

  async #alone(): Promise<void> {
    await withoutOldSync(this.#is);
    const { obsidianSync } = this.#is;
    if (obsidianSync?.()) throw new Trouble("second");
    if (!this.#guard) throw new Trouble("unguarded");
  }

  async #close(): Promise<void> {
    if (this.#cleaning) await Promise.allSettled([this.#cleaning]);
    const old = this.#opened;
    this.#opened = undefined;
    if (!old) return;
    try { this.#apply(true); }
    catch (failure) { this.#show(this.#says(this.#run ? failure : new Trouble("unguarded"))); }
    finally {
      try { await old.exchange.leave(); }
      finally { try { await old.release(); } finally { await old.repo.dispose(); } }
    }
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
        zh: "这个分支有无法共享的本地提交。" + reason.zh,
        en: "This branch has commits of its own that can't be shared. " + reason.en,
      });
    }
    const apart = (says: Name): CarrierState => ({ ...at("settled", says), apart: true });
    if (exchange?.apart && exchange.pendingIncoming) return apart({
      zh: "有收到的修改尚待处理，本地分支尚未跟上远端。丢弃修改前请先核对，以免撤销他人的工作。",
      en: "The local branch is behind because incoming changes are pending. Check before discarding changes to avoid undoing someone else’s work.",
    });
    if (exchange?.apart && !ownCommits) return apart({
      zh: "本地分支有独立提交或暂存修改，尚未跟进远端。请先核对再丢弃修改。",
      en: "The local branch has separate commits or staged edits and did not follow the server. Check before discarding changes.",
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
