import { isPrivateVaultPath, logFolder, orbitFolder, privateFolders } from "../../../shared/orbit-root.ts";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { moveGroups, type MoveJournal } from "../../pages/carried-moves.ts";
import type { Guard, IncomingHoldInfo, IncomingProof, Moving, RuleRecord } from "../../../contracts/guard.ts";
import type { CarrierPort, FilePlace, HeldAction, HeldWhy, IncomingComparison, Piece } from "../../../contracts/sync.ts";
import { versions } from "./joins.ts";
import { blobId, GitError, type GitRepository, type Page, type Settings } from "../git/index.ts";
import type { PrivateExcludeWrite } from "../git/private.ts";
import { fileIssue, type Folder } from "./folder.ts";
import { isNote, isPrivate, most, neverMoves } from "./left-out.ts";
import { caseRenames, differences, noteRenames, type Rename } from "./renames.ts";
import { commitTitle, Conversions, revisions, empty, freezeBatch, ignoredPaths, pathIssue, retiredBlobs, reversions, shareIssue, Spellings, unchanged, logPieces } from "./outgoing.ts";
import { Trouble } from "./trouble.ts";
import { verifyRetirement } from "./retirement.ts";
import type { DesktopGuard } from "../guard-git.ts";
import { untracked } from "./aside.ts";
import type { WorkingCopy } from "./working-copy.ts";
import type { DeviceSummary } from "../../../contracts/transfer.ts";
import { reviewCleanup } from "../../services/obsolete.ts";

export type ExclusiveCleanup = (stop: AbortSignal, work: (held: AbortSignal, verify: () => Promise<void>) => Promise<boolean>) => Promise<boolean>;

interface LiveBatch {
  readonly cut: AbortController;
  readonly items: Map<string, PromiseWithResolvers<boolean | null>>;
  listening: number;
}
interface LiveAsk {
  readonly deferred: PromiseWithResolvers<boolean | null>;
  readonly batch: LiveBatch;
}

export type Step = "fetched" | "written" | "landed" | "brought" | "built" | "pushed" | "saved";
export interface NoteHost {
  readonly note?: (path: string, seen: string | null, bytes: Uint8Array | null, install: (ready?: () => boolean) => Promise<void>, guard: Guard) => Promise<boolean>;
  readonly carriedMoves?: (pairs: readonly Rename[], verify: () => Promise<void>, journal?: MoveJournal) => Promise<ReadonlyMap<string, HeldWhy | null>>;
}

interface Parts {
  readonly repo: GitRepository;
  readonly remote: NonNullable<Settings["remote"]>;
  readonly author: NonNullable<Settings["author"]>;
  readonly excludes: string | undefined;
  readonly ignoreCase: boolean | undefined;
  readonly folder: Folder;
  readonly copy: WorkingCopy;
  readonly team: DesktopGuard;
  readonly signing: Pick<Settings, "signs" | "sshKey">;
  readonly guard: Guard;
  ignoresChanged(): void;
  prepare(signal: AbortSignal): Promise<void>;
  readonly receive: ((paths: readonly string[]) => Promise<void>) | undefined;
  readonly port: CarrierPort;
  readonly now: () => number;
  readonly waits: (path: string) => HeldWhy | null;
  readonly note: NoteHost["note"];
  readonly carriedMoves: NoteHost["carriedMoves"];
  readonly passed: (step: Step) => void | Promise<void>;
}


const away = (error: unknown): never => {
  throw error instanceof GitError && error.kind === "not-repository" ? new GitError("offline") : error;
};
const insideVault = (path: string) => path.length > 0 && !path.includes("\\") && !path.includes("\0")
  && !(process.platform === "win32" && path.includes(":"))
  && path.split("/").every(part => part && part !== "." && part !== ".." && !/^\.git$/i.test(part))
  && Buffer.from(path).toString() === path;
async function soundPath(root: string, path: string): Promise<boolean> {
  const parts = path.split("/");
  try {
    for (let at = 0; at < parts.length; at++) {
      const current = join(root, ...parts.slice(0, at + 1));
      const info = await lstat(current);
      if (info.isSymbolicLink()) return false;
      if (!info.isDirectory()) { if (at < parts.length - 1) return false; continue; }
      const nested = await lstat(join(current, ".git")).then(() => true, (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false;
        throw error;
      });
      if (nested) return false;
    }
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}
const foldPath = (path: string) => path.normalize("NFC").toLowerCase();
function sharesCaseRename(from: string, to: string): boolean {
  if (foldPath(from) === foldPath(to)) return true;
  const fParts = from.split("/"), tParts = to.split("/");
  const limit = Math.min(fParts.length, tParts.length) - 1;
  for (let i = 0; i < limit; i++) {
    if (fParts[i] !== tParts[i] && foldPath(fParts[i]!) === foldPath(tParts[i]!)) return true;
    if (fParts[i] !== tParts[i]) break;
  }
  return false;
}

interface Origin {
  readonly commit: string; readonly parent: string | null; readonly at: number; readonly before: string | null; readonly after: string | null;
  readonly from?: string; readonly priorLogs?: readonly { readonly path: string; readonly oid: string }[];
}

export class Exchange {
  readonly held = new Map<string, HeldWhy>();
  readonly #is: Parts;
  readonly #there = new Map<string, string>();
  readonly #roots = new Map<string, number>();
  readonly #links = new Set<string>();
  readonly #executable = new Set<string>();
  readonly #reported: { from: string; to: string; folder: boolean }[] = [];

  renamed(from: string, to: string, folder: boolean) {
    this.#reported.push({ from, to, folder });
    if (this.#started) this.#collectMoves();
  }

  #collectMoves() {
    const { moves } = this.#is.copy;
    for (const { from, to, folder } of this.#reported.splice(0)) {
      if (!folder) moves.note(from, to, this.#there);
      else for (const path of this.#there.keys()) if (path.startsWith(from + "/")) moves.note(path, to + path.slice(from.length), this.#there);
    }
  }

  readonly #rules = new Map<string, string>();
  readonly #coverage = new Map<string, boolean | null>();
  readonly #wanted = new Set<string>();
  readonly #asking = new Map<string, LiveAsk>();
  #batch: LiveBatch | undefined;
  readonly #cuts = new Set<AbortController>();
  #warming: Promise<void> | undefined;
  #epoch = 0;
  #privateEpoch = 0;
  #privateExcluded = false;
  #refresh = true;
  #generation = -1;
  #guard?: Guard;
  readonly #attributes = new Set<string>();
  #conversions = new Conversions();
  readonly #touched = new Set<string>();
  readonly #open = new Set<string>();
  readonly #picks = new Map<string, { version: string; action: HeldAction; why?: HeldWhy; applied: boolean; group: readonly string[] }>();
  /** Null: no commit explains the change that arrives. */
  readonly #origins = new Map<string, Origin | null>();
  readonly #logTrees = new Map<string, string | null>();
  readonly #sshAuthors = new Map<string, string | null>();
  readonly #sending = new Set<string>();
  readonly #renames = new Map<string, string>();
  #moves: readonly Rename[] = [];
  readonly #occupied = new Set<string>();
  readonly #reviewed = new Map<string, string>();
  #aside = new Set<string>();
  get copies() { return this.#is.folder.copies; }
  readonly #apart = new Map<string, string | null>();
  readonly #decisions = new Map<"going" | "coming", string[]>();
  #newLog = false;
  #tip = "";
  #started = false;
  #dirty = false;

  constructor(parts: Parts) { this.#is = parts; }
  get tip() { return this.#tip; }
  get apart() { return this.#is.copy.apart; }
  get ownCommits() { return this.#is.copy.ownCommits; }
  decide(head: string, follow: boolean, signal: AbortSignal) { return this.#is.copy.decide(head, follow, signal); }
  get pendingIncoming() { return this.#apart.size > 0; }
  get waiting() { return this.#open.size - this.held.size; }

  readonly ignored = (path: string) => {
    if (this.#privateExcluded && privateFolders.some(folder => path.startsWith(folder))) return true;
    return this.#coverage.get(path) ?? null;
  };

  ask(path: string, signal: AbortSignal): Promise<boolean | null> {
    if (!insideVault(path) || signal.aborted) return Promise.resolve(null);
    if (this.#privateExcluded && privateFolders.some(folder => path.startsWith(folder))) return Promise.resolve(true);
    if (this.#coverage.has(path)) return Promise.resolve(this.#coverage.get(path)!);
    const running = this.#asking.get(path);
    if (running && !running.batch.cut.signal.aborted) return this.#caller(running, signal);
    if (!this.#batch || this.#batch.cut.signal.aborted) {
      const batch: LiveBatch = { cut: new AbortController(), items: new Map(), listening: 0 };
      this.#batch = batch;
      this.#cuts.add(batch.cut);
      queueMicrotask(() => { void this.#flushAsk(batch); });
    }
    const batch = this.#batch, deferred = Promise.withResolvers<boolean | null>();
    const ask: LiveAsk = { deferred, batch };
    batch.items.set(path, deferred);
    this.#asking.set(path, ask);
    return this.#caller(ask, signal);
  }

  #caller(ask: LiveAsk, signal: AbortSignal): Promise<boolean | null> {
    if (signal.aborted) return Promise.resolve(null);
    ask.batch.listening++;
    return new Promise<boolean | null>(resolve => {
      let done = false;
      const finish = (value: boolean | null) => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", onAbort);
        ask.batch.listening--;
        if (ask.batch.listening === 0) ask.batch.cut.abort();
        resolve(value);
      };
      const onAbort = (): void => finish(null);
      signal.addEventListener("abort", onAbort, { once: true });
      void ask.deferred.promise.then(finish, () => finish(null));
    });
  }

  async #flushAsk(batch: LiveBatch): Promise<void> {
    if (this.#batch === batch) this.#batch = undefined;
    const paths = [...batch.items.keys()];
    const epoch = this.#epoch, privateEpoch = this.#privateEpoch;
    try {
      const ready = batch.cut.signal.aborted ? [] : (await Promise.all(paths.map(path => soundPath(this.#is.repo.root, path)))).flatMap((ok, i) => ok ? [paths[i]!] : []);
      const sound = new Set(ready);
      const ignored = ready.length && !batch.cut.signal.aborted
        ? await ignoredPaths(this.#is, ready, this.#rules, batch.cut.signal).catch(() => null)
        : null;
      const ok = ignored !== null && epoch === this.#epoch && !batch.cut.signal.aborted;
      if (ignored && ok) for (const path of ready) {
        if (privateEpoch === this.#privateEpoch || !isPrivateVaultPath(path)) this.#coverage.set(path, ignored.has(path));
      }
      for (const [path, d] of batch.items) {
        d.resolve(ok && sound.has(path) ? (privateEpoch !== this.#privateEpoch && isPrivateVaultPath(path) ? this.ignored(path) : ignored.has(path)) : null);
      }
    } finally {
      this.#cuts.delete(batch.cut);
      for (const [path, d] of batch.items) {
        if (this.#asking.get(path)?.batch === batch) this.#asking.delete(path);
        d.resolve(null);
      }
    }
  }

  warm(path: string, signal: AbortSignal): void {
    if (this.ignored(path) !== null || !insideVault(path) || this.#wanted.has(path) || this.#wanted.size >= 5000) return;
    this.#wanted.add(path);
    this.#warming ??= this.#drain(signal).finally(() => { this.#warming = undefined; });
  }

  async #drain(signal: AbortSignal): Promise<void> {
    while (this.#wanted.size && !signal.aborted) {
      const paths = [...this.#wanted].splice(0, 500);
      for (const path of paths) this.#wanted.delete(path);
      const ready = (await Promise.all(paths.map(path => soundPath(this.#is.repo.root, path))))
        .flatMap((ok, at) => ok ? [paths[at]!] : []);
      if (!ready.length) continue;
      const epoch = this.#epoch, privateEpoch = this.#privateEpoch;
      const ignored = await ignoredPaths(this.#is, ready, this.#rules, signal).catch(() => null);
      if (!ignored) { this.#wanted.clear(); return; }
      if (epoch === this.#epoch) for (const path of ready) {
        if (privateEpoch === this.#privateEpoch || !isPrivateVaultPath(path)) this.#coverage.set(path, ignored.has(path));
      }
    }
  }

  invalidateRules() {
    this.#epoch++;
    this.#privateEpoch++;
    this.#privateExcluded = false;
    this.#wanted.clear();
    this.#coverage.clear();
    for (const cut of this.#cuts) cut.abort();
    this.#is.folder.clearOwnPolicy();
    this.#refresh = true;
    const synced = !this.#started && this.#guard !== undefined && this.#generation === this.#guard.generation;
    this.#is.ignoresChanged();
    if (synced && this.#guard) this.#generation = this.#guard.generation;
  }

  async acceptOwnExclude(write: PrivateExcludeWrite): Promise<number | null> {
    if (!await this.#is.folder.acceptOwnExclude(write.before, write.after)) {
      this.invalidateRules();
      return null;
    }
    this.#privateEpoch++;
    for (const path of this.#coverage.keys()) if (isPrivateVaultPath(path)) this.#coverage.delete(path);
    for (const path of this.#wanted) if (isPrivateVaultPath(path)) this.#wanted.delete(path);
    return this.#epoch;
  }

  async confirmOwnExclude(write: PrivateExcludeWrite, epoch: number | null): Promise<void> {
    if (epoch === null || epoch !== this.#epoch) return;
    if (!await this.#is.folder.excludeMatches(write.after)) {
      this.invalidateRules();
      return;
    }
    if (epoch !== this.#epoch) return;
    this.#privateExcluded = true;
    for (const path of this.#coverage.keys()) if (isPrivateVaultPath(path)) this.#coverage.delete(path);
  }

  #authorized() {
    const { guard } = this.#is;
    if (this.#guard !== guard || this.#generation !== guard.generation) throw new Trouble("policy");
  }

  touch(path: string, byOrbit = false) {
    const why = neverMoves(path);
    if (why && why !== "name") return;
    this.#open.add(path);
    if (why) { this.held.set(path, why); this.#refresh = true; return; }
    this.#touched.add(path);
    const was = this.#is.folder.files.get(path)?.oid ?? this.#there.get(path);
    if (byOrbit && was) this.#is.copy.removed.set(path, was);
  }

  invalidate(folder: string) {
    for (const path of this.#there.keys()) if (path.startsWith(folder + "/")) this.touch(path);
  }

  async leave() {
    const { copy } = this.#is;
    if (copy.points.shared && (copy.removed.size || copy.moves.dirty)) await copy.save();
  }

  place(path: string): FilePlace | null {
    const why = this.copies.has(path) ? "kept-copy" : neverMoves(path) ?? this.held.get(path);
    if (why) return { at: "held-back", why };
    const here = this.#is.folder.files.get(path)?.oid, there = this.#there.get(path);
    if (isPrivate(path)) return { at: "held-back", why: there ? "shared-before" : "private" };
    if (this.#sending.has(path)) return { at: "on-its-way", why: null };
    if (this.#open.has(path)) return { at: "here", why: null };
    return here || there ? { at: here === there ? "elsewhere" : "here", why: null } : null;
  }

  arrived({ path, bytes, sum }: Piece) {
    const file = this.#is.folder.files.get(path);
    return !!file && !this.#open.has(path) && file.sum === sum && file.bytes === bytes && this.#there.get(path) === file.oid;
  }

  async round(all: boolean, signal: AbortSignal, pause: (tries: number) => Promise<void>) {
    const { folder, copy } = this.#is;
    try {
      await copy.verify(signal, true);
      await copy.finishSaving(signal);
      if (!this.#started && copy.points.shared) await this.#begin(signal);
      else if (folder.pending) await this.#resume(signal);
      for (let tries = 0; ; tries++) {
        const touched = [...this.#touched], policy = folder.policy;
        this.#touched.clear();
        try {
          for (const path of await folder.look(all || this.#refresh || copy.previousHead ? "all" : new Set([...touched, ...this.#open]), signal, path => this.#open.add(path), this.#there, new Set(touched))) {
            this.#open.add(path);
            if (this.held.get(path) !== "uncertain") this.held.delete(path);
          }
        } catch (error) { for (const path of touched) this.#touched.add(path); throw error; }
        if (folder.policyChanged(policy)) this.invalidateRules();
        for (const [path, why] of folder.blocked) { this.#open.add(path); this.held.set(path, why); }
        if (copy.points.shared && copy.moves.dirty) await copy.save();
        await this.#ask(signal);
        this.#started = true;
        this.#collectMoves();
        this.#newLog = false;
        if (!await this.#plan(signal)) {
          await this.#bring(signal);
          throw new Trouble("unread-log");
        }
        if (await this.#send(signal)) {
          await this.#bring(signal);
          if (!this.#apart.size && !this.waiting) await copy.follow(signal);
          if (!this.#newLog || ![...this.held.values()].includes("unexpected")) return;
        }
        if (tries === 4 && this.#withdrawTakeBacks(true)) {
          await this.#plan(signal);
          return;
        }
        if (tries === 5) throw new GitError("rejected");
        await pause(tries);
        all = false;
      }
    } finally { folder.release(); }
  }

  async #begin(signal: AbortSignal) {
    const { repo, copy } = this.#is, { shared, common } = copy.points;
    this.#there.clear();
    this.#roots.clear();
    this.#renames.clear();
    this.#apart.clear();
    for await (const { path, oid, mode } of repo.tree(shared, signal)) this.#set(path, mode, oid);
    if (common !== shared) {
      for (const [path, { before }] of await differences(repo, common, shared, this.#renames, signal)) this.#apart.set(path, before);
      for (const path of this.#apart.keys()) if (neverMoves(path) === "excluded") {
        this.#apart.delete(path);
        this.#dirty = true;
      }
    }
    this.#tip = shared;
    await this.#resume(signal);
    for (const path of this.#there.keys()) this.#open.add(path);
    for (const path of this.#apart.keys()) this.#open.add(path);
  }

  async #resume(signal: AbortSignal) {
    const { folder } = this.#is;
    const { landed, doubtful } = await folder.recover();
    this.#uncertain(doubtful);
    for (const path of landed) {
      if (this.#pendingLog(path)) continue;
      this.#apart.delete(path);
      this.#dirty = true;
    }
    await this.#save(signal);
    this.#uncertain(await folder.finish());
  }

  #uncertain(paths: Set<string>) {
    for (const path of paths) { this.#open.add(path); this.held.set(path, "uncertain"); }
  }

  #set(path: string, mode: string, oid: string | null) {
    const why = neverMoves(path);
    if (why === "excluded") return false;
    if (/(^|\/)\.gitignore$/.test(path)) {
      if (oid !== (this.#rules.get(path) ?? null)) {
        if (oid) this.#rules.set(path, oid); else this.#rules.delete(path);
        this.invalidateRules();
      }
    }
    if (/(^|\/)\.gitattributes$/.test(path)) {
      if (oid) this.#attributes.add(path); else this.#attributes.delete(path);
    }
    if (why === "hidden") return false;
    if (path.includes("/") && !!oid !== this.#there.has(path)) {
      const root = path.slice(0, path.indexOf("/"));
      const count = (this.#roots.get(root) ?? 0) + (oid ? 1 : -1);
      if (count) this.#roots.set(root, count); else this.#roots.delete(root);
    }
    if (oid) this.#there.set(path, oid); else this.#there.delete(path);
    if (oid && !mode.startsWith("100")) this.#links.add(path); else this.#links.delete(path);
    if (oid && mode === "100755") this.#executable.add(path); else this.#executable.delete(path);
    return true;
  }

  async #ask(signal: AbortSignal) {
    const { repo, remote, copy, passed } = this.#is;
    const tip = await repo.fetch(remote.fetch, remote.branch, { signal, head: copy.head }).catch(away);
    await passed("fetched");
    await copy.verify(signal);
    if (!tip) {
      if (!await copy.canStart(signal) || !await repo.emptyRemote(remote.fetch, { signal })) throw new Trouble("no-branch");
      return;
    }
    if (!copy.points.shared) {
      if (copy.pending?.from === "") {
        const first = copy.pending.to;
        if (!await repo.known(first, signal) || await repo.mergeBase(first, tip, signal) !== first) throw new Trouble("rewritten");
        await copy.advance({ shared: first, common: first, track: first }, signal);
      } else {
        if (!copy.head) throw new Trouble("no-branch");
        await copy.begin(tip, this.#is.folder.files, this.#is.author, signal);
      }
      await this.#begin(signal);
    }
    const { shared } = copy.points, pending = copy.pending;
    if (tip !== shared && await repo.mergeBase(shared, tip, signal) !== shared) throw new Trouble("rewritten");
    if (pending?.from === shared && await repo.known(pending.to, signal) && await repo.mergeBase(pending.to, tip, signal) === pending.to) {
      await this.#advance(pending.to, true, signal);
      if (pending.moves) copy.moves.complete(pending.moves);
    }
    await this.#advance(tip, false, signal);
    await this.#save(signal);
    if (pending) { copy.pending = undefined; await copy.save(); }
  }

  async #verifySshAuthor(commitId: string, signal: AbortSignal, tip?: string): Promise<string | null> {
    if (this.#sshAuthors.has(commitId)) return this.#sshAuthors.get(commitId)!;
    const author = await this.#is.team.verifyCommitAuthor(commitId, signal, tip);
    if (this.#sshAuthors.size >= 64) this.#sshAuthors.clear();
    this.#sshAuthors.set(commitId, author);
    return author;
  }

  async #logTreeOf(commitId: string, signal: AbortSignal): Promise<string | null> {
    if (this.#logTrees.has(commitId)) return this.#logTrees.get(commitId)!;
    let oid: string | null = null;
    for await (const item of this.#is.repo.objects([{ oid: commitId, path: logFolder.slice(0, -1) }], { signal, check: true })) {
      if (item?.type === "tree") oid = item.oid;
    }
    if (this.#logTrees.size >= 64) this.#logTrees.clear();
    this.#logTrees.set(commitId, oid);
    return oid;
  }

  async #priorLogsFor(
    origin: { readonly commit: string; readonly parent: string | null; readonly priorLogs?: readonly { readonly path: string; readonly oid: string }[] },
    signal: AbortSignal,
  ): Promise<readonly { readonly path: string; readonly oid: string }[]> {
    const seen = new Set<string>();
    const out: { readonly path: string; readonly oid: string }[] = [];
    const add = (path: string, oid: string) => {
      const key = path + "\0" + oid;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ path, oid });
    };
    for (const item of origin.priorLogs ?? []) add(item.path, item.oid);
    for (const [path, before] of this.#apart) {
      if (before && path.startsWith(logFolder) && path.endsWith(".jsonl")) add(path, before);
    }
    if (!origin.priorLogs && origin.parent) {
      const parentTree = await this.#logTreeOf(origin.parent, signal);
      const commitTree = await this.#logTreeOf(origin.commit, signal);
      if (parentTree && parentTree !== commitTree) {
        for await (const entry of this.#is.repo.tree(origin.parent, signal, [logFolder.slice(0, -1)])) {
          if (entry.type === "blob" && entry.path.startsWith(logFolder) && entry.path.endsWith(".jsonl")) {
            add(entry.path, entry.oid);
          }
        }
      }
    }
    return out;
  }

  async #readLogsAt(
    commitId: string,
    priorLogs: readonly { readonly path: string; readonly oid: string }[],
    signal: AbortSignal,
  ): Promise<RuleRecord> {
    const { repo } = this.#is;
    const entries: { path: string; oid: string }[] = [];
    const currentOids = new Map<string, string>();
    for await (const entry of repo.tree(commitId, signal, [logFolder.slice(0, -1)])) {
      if (entry.type === "blob" && entry.path.startsWith(logFolder) && entry.path.endsWith(".jsonl")) {
        entries.push({ path: entry.path, oid: entry.oid });
        currentOids.set(entry.path, entry.oid);
      }
    }
    const files = new Map<string, string>();
    if (!entries.length && !priorLogs.length) return { files, isWhole: !await this.#hadLog(commitId, signal) };
    let isWhole = true;
    if (entries.length) {
      let index = 0;
      for await (const object of repo.objects(entries.map(entry => ({ oid: entry.oid })), { signal, maxBytes: 5_000_000 })) {
        const entry = entries[index++]!;
        if (object && !object.truncated && isUtf8(object.bytes)) {
          files.set(entry.path.slice(orbitFolder.length), object.bytes.toString());
        } else isWhole = false;
      }
    }
    const extras = priorLogs.filter(item => currentOids.get(item.path) !== item.oid);
    if (extras.length) {
      let index = 0;
      let extraIndex = 0;
      for await (const object of repo.objects(extras.map(item => ({ oid: item.oid })), { signal, maxBytes: 5_000_000 })) {
        const item = extras[index++]!;
        if (!object || object.truncated || !isUtf8(object.bytes)) { isWhole = false; continue; }
        const priorText = object.bytes.toString();
        const rel = item.path.slice(orbitFolder.length);
        const existing = files.get(rel);
        if (existing === undefined) {
          files.set(rel, priorText);
        } else if (!existing.startsWith(priorText)) {
          const slash = rel.lastIndexOf("/");
          const dir = slash >= 0 ? rel.slice(0, slash + 1) : "";
          const sum = createHash("sha256").update(priorText.replaceAll("\r\n", "\n")).digest("hex").slice(0, 20);
          const tag = "prior" + String(++extraIndex).padStart(10, "0");
          files.set(dir + tag + "-1-1." + sum + ".jsonl", priorText);
        }
      }
    }
    return { files, isWhole };
  }

  /** Whether there was a log at or before this commit. Before the first one there were no rules. */
  async #hadLog(commitId: string, signal: AbortSignal) {
    return !!(await this.#is.repo.process.text(["rev-list", "--full-history", "-1", commitId, "--", logFolder.slice(0, -1)], { signal })).trim();
  }

  async #originOf(path: string, signal: AbortSignal): Promise<Origin | null> {
    const cached = this.#origins.get(path);
    if (cached !== undefined) return cached;
    const found = await this.#lastChange(path, signal), origin = found && await this.#wasHere(path, found.commit, signal) ? null : found;
    this.#origins.set(path, origin);
    return origin;
  }

  /** Whether this commit had arrived before: a later one still has the version that was last agreed on. */
  async #wasHere(path: string, commitId: string, signal: AbortSignal) {
    const agreed = this.#apart.get(path);
    if (agreed === undefined) return false;
    for await (const { diffs } of this.#is.repo.history(this.#tip, { after: commitId, paths: [path], signal }))
      if (diffs.some(({ changes }) => changes.some(change => change.path === path && change.after === agreed))) return true;
    return false;
  }

  async #lastChange(path: string, signal: AbortSignal): Promise<Origin | null> {
    if (!this.#tip) return null;
    for await (const commit of this.#is.repo.history(this.#tip, { firstParent: true, paths: [path], limit: 1, signal })) {
      const diff = commit.diffs[0];
      if (!diff) break;
      const parent = commit.parents[0] ?? null;
      const at = Number.isFinite(commit.author.at) ? commit.author.at : this.#is.now();
      for (const { path: current, oldPath, status, before, after } of diff.changes) {
        if (status === "R") {
          if (current === path) return { commit: commit.oid, parent, at, before: null, after, from: oldPath };
          if (oldPath === path) return { commit: commit.oid, parent, at, before, after: null };
        } else if (current === path) return { commit: commit.oid, parent, at, before, after };
      }
    }
    return null;
  }

  async #advance(tip: string, sent: boolean, signal: AbortSignal) {
    if (tip === this.#tip) return;
    const { repo, guard } = this.#is;
    const changes = await differences(repo, this.#tip, tip, sent ? undefined : this.#renames, signal);
    if (!sent && changes.size) {
      const seen = new Map<string, { readonly commit: string; readonly parent: string | null; readonly at: number; readonly before: string | null; readonly after: string | null; readonly from?: string }>();
      const commitLogPriors: { readonly commit: string; readonly items: { readonly path: string; readonly oid: string }[] }[] = [];
      const legacyAudit = !guard.incomingInfo ? guard.audit : undefined;
      for await (const commit of repo.history(tip, { after: this.#tip, firstParent: true, signal })) {
        const diff = commit.diffs[0];
        if (!diff) continue;
        const parent = commit.parents[0] ?? null;
        const at = Number.isFinite(commit.author.at) ? commit.author.at : this.#is.now();
        const auditFiles: Moving[] = [];
        const logPriors: { readonly path: string; readonly oid: string }[] = [];
        for (const { path, oldPath, status, before, after } of diff.changes) {
          if (before && path.startsWith(logFolder) && path.endsWith(".jsonl") && before !== after) {
            logPriors.push({ path, oid: before });
          }
          if (status === "R" && before && oldPath.startsWith(logFolder) && oldPath.endsWith(".jsonl")) {
            logPriors.push({ path: oldPath, oid: before });
          }
          if (status === "R") {
            if (!seen.has(path)) seen.set(path, { commit: commit.oid, parent, at, before: null, after, from: oldPath });
            if (!seen.has(oldPath)) seen.set(oldPath, { commit: commit.oid, parent, at, before, after: null });
          } else if (!seen.has(path)) {
            seen.set(path, { commit: commit.oid, parent, at, before, after });
          }
          if (legacyAudit && Number.isFinite(commit.author.at) && !neverMoves(path) && guard.privacy(path, false) === "shared") {
            auditFiles.push({ path, gone: !after, tracked: !!before, ignored: false, ...(!before && { created: true }),
              ...(status === "R" && { from: oldPath }), ...(after && { version: after }),
              ...revisions(repo, signal, path, before, after) });
          }
        }
        commitLogPriors.push({ commit: commit.oid, items: logPriors });
        if (legacyAudit && auditFiles.length) {
          const person = await this.#verifySshAuthor(commit.oid, signal, tip);
          await legacyAudit({ commit: commit.oid, at: commit.author.at, person, files: auditFiles });
        }
      }
      const priorAt = new Map<string, readonly { readonly path: string; readonly oid: string }[]>();
      const accumulated: { readonly path: string; readonly oid: string }[] = [];
      for (const entry of commitLogPriors.toReversed()) {
        for (const item of entry.items) accumulated.push(item);
        if (accumulated.length) priorAt.set(entry.commit, [...accumulated]);
      }
      for (const [path, origin] of seen) {
        const priorLogs = priorAt.get(origin.commit);
        this.#origins.set(path, priorLogs ? { ...origin, priorLogs } : { ...origin, priorLogs: [] });
      }
      for (const path of changes.keys()) if (!seen.has(path)) this.#origins.set(path, null);
    }
    for (const [path, { mode, before, after }] of changes) {
      if (!this.#set(path, mode, after)) continue;
      if (sent) {
        this.#apart.delete(path);
        this.#origins.delete(path);
      } else if (!this.#apart.has(path)) this.#apart.set(path, before);
      this.held.delete(path);
      this.#open.add(path);
    }
    this.#tip = tip;
    this.#dirty = true;
  }

  #version(path: string) { return (this.#is.folder.files.get(path)?.oid ?? "-") + ":" + (this.#there.get(path) ?? "-"); }

  incomingDetails(path: string): IncomingHoldInfo | null {
    if (this.held.get(path) !== "incoming-rights") return null;
    return this.#is.guard.incomingInfo?.(path) ?? null;
  }

  async compare(path: string, signal: AbortSignal): Promise<IncomingComparison | null> {
    if (this.held.get(path) !== "incoming-rights") return null;
    const info = this.#is.guard.incomingInfo?.(path);
    if (!info) return null;
    const { repo, folder } = this.#is;
    const readBlob = async (oid: string | null | undefined): Promise<{ text: string | null; binary: boolean }> => {
      if (!oid) return { text: null, binary: false };
      for await (const object of repo.objects([{ oid }], { signal, maxBytes: 2_000_000 })) {
        if (!object) return { text: null, binary: false };
        if (object.truncated || !isUtf8(object.bytes)) return { text: null, binary: true };
        return { text: object.bytes.toString(), binary: false };
      }
      return { text: null, binary: false };
    };
    let local: string | null = null;
    let binary = false;
    if (folder.files.has(path)) {
      let bytes: Uint8Array | null = null;
      try {
        bytes = await folder.prior(path);
      } catch {
        if (insideVault(path) && await soundPath(repo.root, path)) {
          bytes = await readFile(join(repo.root, path)).catch(() => null);
        }
      }
      if (bytes) {
        if (bytes.byteLength > 2_000_000 || !isUtf8(bytes)) binary = true;
        else local = Buffer.from(bytes).toString();
      }
    }
    const incomingBlob = await readBlob(this.#there.get(path));
    const baseOid = this.#apart.has(path) ? this.#apart.get(path) : null;
    const baseBlob = await readBlob(baseOid);
    return {
      path,
      version: this.#version(path),
      local,
      incoming: incomingBlob.text,
      base: baseBlob.text,
      binary: binary || incomingBlob.binary || baseBlob.binary,
      info,
    };
  }

  choices(path: string) {
    const reason = this.held.get(path);
    if (reason === "rights") return { version: this.#version(path), actions: ["take"] as const };
    return reason === "incoming-rights" || reason === "emptied" || reason === "uncertain" || reason === "checkout"
      ? { version: this.#version(path), actions: ["send", "take"] as const } : null;
  }

  async choose(path: string, version: string, action: HeldAction, run: () => Promise<void>) {
    const reason = this.held.get(path);
    const offered = this.choices(path);
    if (!offered || offered.version !== version || !offered.actions.some(one => one === action)) return false;
    const group = reason === "incoming-rights"
      ? [...new Set([path, ...(this.#is.guard.incomingInfo?.(path)?.group ?? [])])]
      : [path];
    const picks = group.map(member => [member, { version: this.#version(member), action, ...(reason && { why: reason }), applied: false, group }] as const);
    for (const member of group) if (!await this.#is.folder.unchanged(member)) return false;
    if (picks.some(([member, pick]) => this.#picks.has(member) || this.held.get(member) !== reason || pick.version !== this.#version(member))) return false;
    for (const [member, pick] of picks) this.#picks.set(member, pick);
    try {
      await run();
      return picks.every(([, pick]) => pick.applied);
    } finally {
      for (const [member, pick] of picks) if (this.#picks.get(member) === pick) this.#picks.delete(member);
    }
  }

  #withdrawTakeBacks(exhausted: boolean) {
    let withdrawn = false;
    for (const [path, pick] of this.#picks) {
      if (pick.applied || pick.why !== "incoming-rights" || pick.action !== "send") continue;
      if (!exhausted && pick.version === this.#version(path)) continue;
      for (const member of pick.group) this.#picks.delete(member);
      withdrawn = true;
    }
    return withdrawn;
  }

  #takingBack(path: string) {
    const pick = this.#picks.get(path);
    return pick?.why === "incoming-rights" && pick.action === "send" && pick.version === this.#version(path) ? pick : undefined;
  }

  #way(path: string) {
    const here = this.#is.folder.files.get(path)?.oid ?? null, there = this.#there.get(path) ?? null;
    const base = this.#apart.has(path) ? this.#apart.get(path)! : there;
    if (this.#is.folder.joining.has(path)) return "clash";
    if (here === there) return "settled";
    const pick = this.#picks.get(path);
    if (pick?.version === this.#version(path)) return pick.action === "send" ? "out" : "in";
    if (this.#aside.has(path) || here === base) return "in";
    return there === base ? "out" : "clash";
  }

  #list(way: "in" | "out" | "clash") {
    return [...this.#open].filter(path => !this.#touched.has(path) && !this.held.has(path) && this.#way(path) === way).sort();
  }

  #underBlocked(path: string): boolean {
    const blocked = this.#is.folder.blocked;
    for (let at = path.indexOf("/"); at >= 0; at = path.indexOf("/", at + 1)) if (blocked.has(path.slice(0, at))) return true;
    return false;
  }

  #settle() {
    for (const path of this.#open) if (!this.#occupied.has(path) && !this.#touched.has(path) && !this.#is.folder.blocked.has(path) && !this.#underBlocked(path) && !this.#pendingLog(path) && this.#way(path) === "settled") {
      if (this.#is.folder.doubtful(path) || this.held.get(path) === "uncertain") {
        const pick = this.#picks.get(path);
        if (!pick?.applied && pick?.version !== this.#version(path)) { this.held.set(path, "uncertain"); continue; }
        pick.applied = true;
      }
      this.#open.delete(path);
      this.#reviewed.delete(path);
      this.#is.folder.resolved(path);
      this.held.delete(path);
      this.#origins.delete(path);
      if (this.#apart.delete(path)) this.#dirty = true;
      this.#is.copy.removed.delete(path);
    }
  }

  async #checkouts(signal: AbortSignal) {
    const { repo, copy, folder } = this.#is;
    const versions = copy.checkouts;
    let changed = !!copy.previousHead;
    for (const [path, expected] of versions) {
      if (folder.blocked.has(path) || this.#touched.has(path)) continue;
      if (expected !== (folder.files.get(path)?.oid ?? null) || expected === (this.#there.get(path) ?? null) || expected === this.#apart.get(path)) {
        versions.delete(path);
        changed = true;
      }
    }
    for (const head of [copy.previousHead, this.apart ? copy.head : undefined]) {
      if (!head) continue;
      const paths = this.#list("out").filter(path => !this.#takingBack(path));
      const base = paths.length && await repo.mergeBase(head, this.#tip, signal);
      if (!base || base === this.#tip) continue;
      const specs = paths.flatMap(path => [{ oid: head, path }, { oid: base, path }]);
      let i = 0, checkout: string | undefined;
      for await (const item of repo.objects(specs, { signal, check: true })) {
        const path = paths[i >> 1]!;
        if (i++ % 2 === 0) checkout = item?.oid;
        else if (checkout === folder.files.get(path)?.oid && item?.oid !== this.#there.get(path) && !versions.has(path)) {
          versions.set(path, checkout ?? null);
          changed = true;
        }
      }
    }
    for (const path of versions.keys()) if (this.#open.has(path) && !this.held.has(path)
      && this.#picks.get(path)?.version !== this.#version(path)) this.held.set(path, "checkout");
    if (changed) {
      copy.previousHead = undefined;
      await copy.save();
    }
  }

  async #plan(signal: AbortSignal) {
    this.#withdrawTakeBacks(false);
    this.#aside.clear();
    this.#conversions = new Conversions();
    const { folder } = this.#is;
    const folding = new Set<string>();
    {
      const notes = this.#is.carriedMoves ? noteRenames(this.#apart, this.#there, this.#renames) : [];
      this.#moves = notes.concat(caseRenames(this.#apart, this.#there, notes));
      this.#occupied.clear();
      const departing = new Map(this.#moves.map(({ from, seen }) => [from, seen]));
      for (const { from, to, seen } of this.#moves) {
        const occupant = folder.files.get(to);
        if (folder.files.has(from) && occupant && departing.get(to) !== occupant.oid) this.#occupied.add(to);
        if (!folder.files.has(from) && folder.files.get(to)?.oid === seen && !this.#there.has(from)) {
          this.#apart.set(to, seen);
          this.#dirty = true;
        }
        if (sharesCaseRename(from, to) && !folder.files.has(to) && !this.#there.has(from) && folder.files.get(from)?.oid === seen) folding.add(from);
      }
    }
    this.#settle();
    const outgoingGone = new Set<string>();
    for (const path of this.#there.keys()) {
      if (!folder.files.has(path) && this.#way(path) === "out") outgoingGone.add(path);
    }
    let names = new Spellings();
    if (this.#open.size) {
      names.add(this.#there.keys());
      let stop = false;
      for (const path of this.#there.keys()) if (names.conflicts(path)) {
        this.#open.add(path);
        this.held.set(path, "name");
        stop = true;
      }
      if (stop) throw new Trouble("name-clash");
      names = new Spellings();
      names.add([...this.#there.keys()].filter(path => !folding.has(path) && !outgoingGone.has(path)));
      names.add([...folder.files.keys()].filter(path => !folding.has(path)));
    }
    for (const path of this.#open) {
      if (folder.doubtful(path)) this.held.set(path, "uncertain");
      const prior = this.held.get(path);
      if (prior === "uncertain" && this.#picks.get(path)?.version !== this.#version(path)) continue;
      const why = this.#occupied.has(path) || names.conflicts(path) ? "name" : await pathIssue(folder, path, this.#links.has(path));
      if (why) this.held.set(path, why); else this.held.delete(path);
    }
    await this.#checkouts(signal);
    const collisions = this.#list("clash").filter(path => this.#apart.get(path) === null && !path.startsWith(orbitFolder));
    this.#aside = await untracked(this.#is.repo, this.#is.copy.head, collisions, signal);
    for (const path of collisions) if (!this.#aside.has(path)) this.held.set(path, "busy");
    await this.#inspect(signal);
    const current = await this.#readLog(signal);
    await this.#judge("coming", this.#list("in").concat(this.#list("clash")), signal);
    if (!current) {
      for (const path of this.#list("clash")) if (this.#pendingLog(path)) this.held.set(path, "clash");
      return false;
    }
    if (await this.#judge("going", this.#list("out").concat(this.#list("clash")), signal)) await this.#judge("coming", this.#list("in"), signal);
    const stuckOld = [...outgoingGone].filter(path => this.held.has(path) || this.#way(path) !== "out");
    if (stuckOld.length) {
      const stuckKeys = new Map<string, string>();
      for (const path of stuckOld) {
        for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
          stuckKeys.set(foldPath(path.slice(0, end)), path.slice(0, end + 1));
        }
      }
      for (const path of this.#open) {
        if (stuckOld.includes(path)) continue;
        for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
          const expected = stuckKeys.get(foldPath(path.slice(0, end)));
          if (expected !== undefined && expected !== path.slice(0, end + 1)) {
            this.held.set(path, "name");
            break;
          }
        }
      }
    }
    await this.#clashes(signal);
    return true;
  }

  #pendingLog(path: string) {
    return !!this.#is.receive && path.startsWith(logFolder) && this.#there.has(path) && this.#apart.has(path);
  }

  async #readLog(signal: AbortSignal) {
    const { folder, receive } = this.#is;
    if (!receive) return true;
    const pending = [...this.#apart.keys()].filter(path => this.#pendingLog(path));
    if (!pending.length) return true;
    const incoming = this.#list("in").filter(path => this.#pendingLog(path));
    await this.#judge("coming", incoming, signal);
    await this.#bring(signal, incoming.filter(path => !this.held.has(path)));
    const ready = [];
    for (const path of pending) if (!this.held.has(path) && !this.#touched.has(path) && this.#way(path) === "settled" && await folder.unchanged(path)) ready.push(path);
    if (ready.length) {
      try {
        await receive(ready.map(path => path.slice(orbitFolder.length)));
        for (const path of ready) if (!this.#touched.has(path) && await folder.unchanged(path)) {
          this.#apart.delete(path);
          this.#dirty = true;
        }
      } catch {
        signal.throwIfAborted();
        for (const path of ready) this.held.set(path, "unknown");
      }
      await this.#inspect(signal);
      this.#settle();
    }
    return !pending.some(path => this.#pendingLog(path));
  }

  async #inspect(signal: AbortSignal, extra?: readonly string[]) {
    const { folder, guard } = this.#is;
    if (guard !== this.#guard || guard.generation !== this.#generation) this.#reviewed.clear();
    this.#guard = guard;
    this.#generation = guard.generation;
    const candidates = extra ?? (this.#refresh ? new Set([...folder.files.keys(), ...this.#there.keys(), ...this.#open]) : this.#open);
    const paths = [...candidates].filter(path => {
      const why = neverMoves(path);
      return !why || why === "name" && folder.blocked.has(path) && Buffer.from(path).toString() === path;
    });
    if (!paths.length) return;
    const privateEpoch = this.#privateEpoch;
    const ignored = await ignoredPaths(this.#is, paths, this.#rules, signal);
    this.#authorized();
    if (ignored === null) { this.invalidateRules(); return; }
    for (const path of paths) {
      if (privateEpoch === this.#privateEpoch || !isPrivateVaultPath(path)) this.#coverage.set(path, ignored.has(path));
    }
    if (!extra) this.#refresh = false;
  }

  async #judge(way: "going" | "coming", list: string[], signal: AbortSignal) {
    const { repo, folder, guard, copy } = this.#is;
    const converted = await this.#conversions.inspect(repo, list, this.#attributes.size ? [this.#tip] : [], signal);
    for (const path of converted) this.held.set(path, "type-off");
    if (way === "coming") {
      await this.#objects(list.filter(path => this.#there.has(path)), signal);
      for (const path of await folder.inUse(list.filter(path => folder.files.has(path)))) this.held.set(path, "busy");
      for (const path of list) {
        const wait = this.#is.waits(path);
        if (wait) this.held.set(path, wait);
      }
    }
    const candidates = way === "going" ? list.filter(path => folder.files.has(path) && this.#way(path) === "out" && !this.#takingBack(path)) : [];
    const earlier = await reversions(this.#is, this.#tip, candidates, guard.limit, signal);
    const roots = new Map<string, number>();
    if (way === "going") for (const path of list) {
      if (this.held.has(path) || !path.includes("/")) continue;
      const root = path.slice(0, path.indexOf("/"));
      roots.set(root, (roots.get(root) ?? this.#roots.get(root) ?? 0) + Number(folder.files.has(path)) - Number(this.#there.has(path)));
    }
    const renameFrom = new Map<string, string>();
    if (way === "coming") for (const [oldPath, newPath] of this.#renames) renameFrom.set(newPath, oldPath);
    const active = list.filter(path => !this.held.has(path));
    const proofs = new Map<string, { readonly proof: IncomingProof | null; readonly from?: string }>();
    if (way === "coming" && guard.incomingInfo) {
      for (const path of active) {
        if (path.startsWith(logFolder) || neverMoves(path)) continue;
        const origin = await this.#originOf(path, signal), from = origin?.from ?? renameFrom.get(path);
        if (!origin) { proofs.set(path, { proof: null, ...(from && { from }) }); continue; }
        const [rawLogTree, sshAuthor, priorLogs] = await Promise.all([
          this.#logTreeOf(origin.commit, signal),
          this.#verifySshAuthor(origin.commit, signal, this.#tip || undefined),
          this.#priorLogsFor(origin, signal),
        ]);
        const logTree = priorLogs.length
          ? (rawLogTree ?? "none") + "+" + priorLogs.map(item => item.path + ":" + item.oid).sort().join(",")
          : rawLogTree;
        proofs.set(path, {
          proof: {
            commit: origin.commit,
            parent: origin.parent,
            at: origin.at,
            logTree,
            commitBefore: origin.before,
            commitAfter: origin.after,
            sshAuthor,
            readLogs: () => this.#readLogsAt(origin.commit, priorLogs, signal),
          },
          ...(from && { from }),
        });
      }
    }
    const files = active.map((path): Moving => {
      const here = folder.files.get(path)?.oid, there = this.#there.get(path);
      const [arriving, current] = way === "going" ? [here, there] : [there, here], version = arriving ?? current;
      const root = path.slice(0, path.indexOf("/"));
      const takingBack = way === "going" && this.#takingBack(path);
      const base = this.#apart.has(path) ? this.#apart.get(path)! : there ?? null;
      const revertsToBase = takingBack && (here ?? null) === base;
      const incomingData = way === "coming" ? proofs.get(path) : undefined;
      return {
        path, gone: !arriving, ignored: this.ignored(path), tracked: !!there,
        ...(way === "going" && revisions(repo, signal, path, there, here, folder)),
        ...(way === "coming" && incomingData && revisions(repo, signal, path, incomingData.proof?.commitBefore ?? base, incomingData.proof?.commitAfter ?? there)),
        ...(way === "coming" && incomingData?.from && { from: incomingData.from }),
        ...(way === "coming" && incomingData && { incoming: incomingData.proof }),
        ...(way === "coming" && this.#tip && { tip: this.#tip }),
        ...(takingBack && { takingBack: true as const }),
        ...(revertsToBase && { revertsToBase: true as const }),
        ...(roots.has(root) && (!this.#roots.has(root) || !roots.get(root)) && { topLevelChange: true }),
        ...(version && { version }), ...(arriving && !current && { created: true }),
        ...(earlier.has(path) && { earlier: true }), ...(!arriving && current && copy.removed.get(path) === current && { byOrbit: true }),
      };
    });
    let turned = false;
    const logs = await this.#logs(way, files, signal);
    this.#authorized();
    for (const [path, why] of await guard[way](files, signal, logs)) {
      if (why === "restore") { this.#apart.set(path, way === "going" ? folder.files.get(path)?.oid ?? null : null); turned = true; }
      else this.held.set(path, why);
    }
    for (const path of list) if (!this.held.has(path)) {
      const why = shareIssue(path, this.ignored(path), way === "going" ? guard : undefined);
      if (why) this.held.set(path, why);
    }
    this.#decisions.set(way, files.filter(file => (file.gone || file.earlier) && !this.held.has(file.path)).map(file => file.path));
    return turned;
  }

  #delivered() {
    for (const [way, paths] of this.#decisions) if (paths.length && paths.every(path => this.#way(path) === "settled")) {
      this.#guard!.delivered(way);
      this.#decisions.delete(way);
    }
  }

  async #logs(way: "going" | "coming", files: Moving[], signal: AbortSignal) {
    return logPieces(this.#is, files, this.#there, this.#open, way === "going", path => this.#way(path) === (way === "going" ? "out" : "in"), signal);
  }

  async #history(signal: AbortSignal): Promise<string[] | HeldWhy> {
    const { repo, copy, folder, guard } = this.#is;
    const edits: Omit<Moving, "ignored">[] = [], blobs = new Map<string, { path: string; replaced: boolean }[]>();
    let found = false;
    for await (const commit of repo.history(copy.head, { after: this.#tip, signal })) {
      found ||= commit.oid === copy.head;
      for (const { changes } of commit.diffs) for (const { path, oldPath, status, mode, before, after } of changes) {
        if (before && (!after || status === "R")) edits.push({ path: oldPath, gone: true, tracked: this.#there.has(oldPath), version: before });
        if (!after) continue;
        if (mode !== "100644" && mode !== "100755") return "type-off";
        const replaced = !!before && oldPath === path;
        edits.push({ path, gone: false, tracked: this.#there.has(path), version: after, ...!replaced && { created: true },
          ...(status === "R" && { from: oldPath }), ...revisions(repo, signal, path, before, after) });
        const uses = blobs.get(after) ?? [];
        uses.push({ path, replaced });
        blobs.set(after, uses);
      }
    }
    if (!found) return "unknown";
    const names = [...new Set(edits.map(edit => edit.path))];
    if (!names.length) return names;
    for (const path of names) {
      const why = neverMoves(path);
      if (why) return why;
      if (!await folder.eligible(path)) return "name";
    }
    const ignored = await ignoredPaths(this.#is, names, this.#rules, signal);
    if (!ignored) return "unknown";
    const files = edits.map(edit => ({ ...edit, ignored: ignored.has(edit.path) }));
    const held = await guard.going(files, signal, undefined, "history");
    this.#authorized();
    for (const path of names) {
      const why = held.get(path) ?? shareIssue(path, ignored.has(path), guard);
      if (why) return why;
    }
    if ((await this.#conversions.inspect(repo, names, this.#attributes.size ? [this.#tip] : [], signal)).size) return "type-off";
    const specs = [...blobs.keys()].map(oid => ({ oid }));
    for await (const blob of repo.objects(specs, { signal, check: true })) {
      if (blob?.type !== "blob") return "unknown";
      if (blob.size > most) return "too-large";
    }
    for await (const blob of repo.objects(specs, { signal })) {
      if (!blob) return "unknown";
      for (const { path, replaced } of blobs.get(blob.oid)!) {
        if (await this.#conversions.changes(repo, path, blob.bytes, signal)) return "type-off";
        if (replaced && empty(blob.bytes)) return "emptied";
      }
    }
    return names;
  }

  async #send(signal: AbortSignal): Promise<boolean> {
    const { repo, folder, copy, remote, author, now, passed, port } = this.#is;
    await this.#is.prepare(signal);
    const move = await copy.moves.plan(repo, this.#is.guard, this.#there, folder.files, new Set(this.#list("out")),
      this.#open, this.held, this.ignored, this.#conversions, this.#executable, signal);
    if (copy.points.shared && copy.moves.dirty) await copy.save();
    const moving = move.pages.length > 0, paths = moving ? [] : this.#list("out");
    let history: string[] | undefined;
    if (!moving && await copy.unpublished(signal)) {
      const result = await this.#history(signal);
      if (typeof result === "string") copy.refuse(result);
      else history = result;
    }
    for (let offset = 0; offset < paths.length || history || moving && !offset;) {
      const batch = moving ? { pages: move.pages, offset: 1 } : await freezeBatch(this.#is, this.#conversions, paths, offset, this.held,
        path => this.#there.has(path) && this.#picks.get(path)?.version !== this.#version(path), signal);
      const { pages } = batch;
      offset = batch.offset;
      if (!pages.length && !history) continue;
      const plan = await this.#is.team.prepare(repo, this.#is.signing, [...pages.map(page => page.path), ...history ?? []], signal);
      const selected = plan.sign ? pages : pages.filter(({ path }) => {
        if (!plan.required.has(path)) return true;
        this.held.set(path, "unsigned");
        return false;
      });
      if (moving && selected.length !== pages.length) {
        for (const { path } of selected) this.held.set(path, "move-blocked");
        continue;
      }
      const checked = !plan.sign && history?.some(path => plan.required.has(path)) ? undefined : history;
      history = undefined;
      if (!selected.length && !checked) continue;
      const outbound: Page[] = [...selected];
      if (this.#picks.size) {
        const included = new Set(outbound.map(page => page.path));
        if (outbound.some(({ path }) => this.#takingBack(path)?.group.some(member => !included.has(member)))) continue;
      }
      const nonLogs = outbound.filter(page => !page.path.startsWith(logFolder));
      if (nonLogs.length && this.#is.guard.attestOutgoing) {
        const attested = await this.#is.guard.attestOutgoing({
          base: this.#tip,
          files: nonLogs.map(page => ({
            path: page.path,
            before: this.#there.get(page.path) ?? null,
            after: page.bytes ? blobId(repo.objectFormat, page.bytes) : null,
          })),
        }, signal);
        if (attested) {
          const dir = join(repo.root, logFolder, attested.device);
          const entries = await readdir(dir).catch(() => [] as string[]);
          const logPaths = entries.filter(name => name.endsWith(".jsonl")).map(name => logFolder + attested.device + "/" + name);
          if (logPaths.length) {
            await folder.look(logPaths, signal);
            for (const logPath of logPaths) {
              this.#touched.delete(logPath);
              const oidNow = folder.files.get(logPath)?.oid;
              if (!oidNow || oidNow === this.#there.get(logPath)) continue;
              const bytes = await folder.frozen(logPath);
              if (!bytes) continue;
              this.#open.add(logPath);
              const existing = outbound.findIndex(page => page.path === logPath);
              if (existing >= 0) outbound[existing] = { path: logPath, bytes };
              else outbound.push({ path: logPath, bytes });
            }
          }
        }
      }
      const names = outbound.map(page => page.path);
      await copy.verify(signal);
      if (!await this.#approved(names, signal, checked)) continue;
      this.#authorized();
      const at = now(), message = commitTitle("sync", at, names);
      const first = !this.#tip;
      let commit;
      try {
        commit = await repo.build(this.#tip || null, outbound, { author, message, at }, signal, {
          sign: plan.sign && (async (draft, env) => {
            const signed = await plan.sign!(draft, env);
            if (!signed) {
              for (const path of plan.required) this.held.set(path, "unsigned");
              const remaining = names.filter(name => !plan.required.has(name));
              if (moving) for (const path of remaining) this.held.set(path, "move-blocked");
              else paths.splice(offset, 0, ...remaining);
            }
            return signed;
          }),
          remote: remote.push, branch: remote.branch,
          ...first ? { expected: null, create: "empty" as const } : { expected: this.#tip, ...checked && { include: copy.head } },
          approve: async to => {
            await passed("built");
            if (!await this.#approved(names, signal, checked)) return false;
            await copy.publishing(signal);
            if ((first || checked) && await repo.staged(copy.head || null, signal)) return false;
            if (first) copy.firstHead = copy.head;
            this.#authorized();
            copy.pending = { from: this.#tip, to, ...moving && { moves: move.selected } };
            await copy.save();
            this.#authorized();
            for (const path of names) this.#sending.add(path);
            return true;
          },
        });
      }
      catch (error) {
        if (error instanceof GitError && error.kind === "rejected") return false;
        throw error;
      } finally { this.#sending.clear(); }
      if (!commit) continue;
      await passed("pushed");
      if (moving) copy.moves.complete(move.selected);
      for (const { path, bytes, mode } of outbound) {
        if (moving) {
          this.#set(path, mode ?? "100644", bytes && blobId(repo.objectFormat, bytes));
          this.#apart.delete(path);
          this.#open.add(path);
          continue;
        }
        const pick = this.#picks.get(path);
        if (pick?.version === this.#version(path) && pick.action === "send") pick.applied = true;
        this.#newLog ||= path.startsWith(logFolder) && folder.files.has(path);
        this.#set(path, "100644", folder.files.get(path)?.oid ?? null);
        this.#apart.delete(path);
      }
      this.#tip = commit;
      this.#dirty = true;
      this.#settle();
      await this.#save(signal);
      this.#delivered();
      port.proven?.();
      if (moving) {
        await copy.save();
        if (!await this.#plan(signal)) throw new Trouble("unread-log");
        return this.#send(signal);
      }
      if (first && copy.head) return this.#send(signal);
    }
    for (const [path, pick] of this.#picks) {
      if (!pick.applied && !this.held.has(path) && this.#takingBack(path)) return false;
    }
    return true;
  }

  cleanup(view: DeviceSummary, signal: AbortSignal, exclusive: ExclusiveCleanup) {
    const { copy, guard, folder, repo, remote, author, team, signing, waits, now } = this.#is;
    const generation = () => {
      this.#authorized();
      if (this.#is.guard !== guard || !this.#tip || this.#tip !== copy.head || copy.points.shared !== this.#tip || copy.pending ||
          this.#apart.size || this.waiting || this.#touched.size || this.#refresh || this.#dirty || this.ownCommits) throw new Trouble("moved");
      return this.#tip + ":" + guard.generation;
    };
    const allowed = (path: string) => neverMoves(path) === "excluded" && !this.held.has(path) && !waits(path) && !shareIssue(path, false, guard);
    return reviewCleanup({
      read: async (stop, wanted) => {
        const before = generation(), tip = this.#tip;
        await verifyRetirement(repo, tip, view, now(), stop);
        const tracked = await retiredBlobs(repo, tip, wanted, stop);
        const ignored = await ignoredPaths(this.#is, [...tracked.keys()], this.#rules, stop);
        if (!ignored) throw new Trouble("policy");
        for (const path of tracked.keys()) if (ignored.has(path) || !allowed(path)) tracked.delete(path);
        const files = await folder.retired(stop, tracked);
        if (before !== generation()) throw new Trouble("moved");
        return { generation: before, files };
      },
      commit: (expected, selected, approve, stop) => exclusive(stop, async (held, stillHeld) => {
        const names = selected.map(file => file.path), tip = this.#tip;
        if (generation() !== expected || !names.every(allowed) || !await approve()) return false;
        const changes = selected.map(({ path, version }) => ({ path, version, gone: true, tracked: true, ignored: false, byOrbit: true as const }));
        if ((await guard.going(changes, held)).size) return false;
        const plan = await team.prepare(repo, signing, names, held);
        if (!plan.sign && plan.required.size) return false;
        const at = now(), message = commitTitle("sync", at, names);
        const committed = await repo.build(tip, names.map(path => ({ path, bytes: null })), { author, at, message }, held, {
          expected: tip, remote: remote.push, branch: remote.branch, sign: plan.sign,
          approve: async () => {
            await copy.publishing(held);
            if (await repo.staged(copy.head, held)) return false;
            if (!await approve() || !await folder.unchangedRules(names) || !await folder.stillRetired(selected)) return false;
            await stillHeld();
            return generation() === expected && names.every(allowed);
          },
        });
        if (!committed) return false;
        guard.delivered("going");
        return true;
      }),
    }, view, now(), signal);
  }

  async #approved(paths: string[], signal: AbortSignal, history?: string[]) {
    const issue = await unchanged(this.#is.folder, paths, signal, this.#touched, history);
    if (!issue) return true;
    if (issue.changed === "rules") this.invalidateRules(); else this.touch(issue.path);
    return false;
  }

  async #objects(paths: string[], signal: AbortSignal) {
    const { repo } = this.#is;
    const specs = paths.map(path => ({ oid: this.#there.get(path)! })), small: string[] = [];
    let i = 0;
    for await (const object of repo.objects(specs, { signal, check: true })) {
      const path = paths[i++]!;
      if (!object) throw new GitError("damaged");
      if (object.size > most) this.held.set(path, "too-large"); else small.push(path);
    }
    return small;
  }

  async #moveNotes(list: string[], signal: AbortSignal, verify: () => Promise<void>, brought: { path: string; gone?: true }[]) {
    const { carriedMoves, folder, repo } = this.#is;
    if (!this.#moves.length || !list.length) return list;
    const pending = new Set(list);
    const targets = this.#moves.filter(({ to }) => pending.has(to));
    let at = 0;
    for await (const object of repo.objects(targets.map(({ to }) => ({ oid: this.#there.get(to)! })), { signal })) {
      if (!object) throw new GitError("damaged");
      const { to } = targets[at++]!;
      if (await this.#conversions.changes(repo, to, object.bytes, signal)) this.held.set(to, "type-off");
    }
    const pairs: Rename[] = [];
    for (const group of moveGroups(this.#moves)) {
      if (group.every(({ from }) => !folder.files.has(from))) continue;
      const names = group.flatMap(({ from, to }) => [from, to]);
      if (names.every(path => pending.has(path) && !this.held.has(path) && !this.#touched.has(path))
        && group.every(({ from, seen }) => folder.files.get(from)?.oid === seen)) pairs.push(...group);
      else {
        const why = names.some(path => this.held.get(path) === "open") ? "open" : "name";
        for (const path of names) if (pending.has(path) && !this.held.has(path)) this.held.set(path, why);
      }
    }
    if (pairs.length) {
      const moved = carriedMoves ? await carriedMoves(pairs, verify, folder.moveJournal) : await folder.respell(pairs, verify);
      const paths = new Set<string>();
      for (const { from, to, seen } of pairs) {
        const why = moved.get(from);
        if (why !== null) {
          this.held.set(from, why ?? "busy");
          this.held.set(to, why ?? "busy");
          continue;
        }
        this.#renames.delete(from);
        this.#apart.set(to, seen);
        this.#dirty = true;
        this.#touched.delete(from);
        this.#touched.delete(to);
        if (foldPath(from) === foldPath(to)) folder.files.delete(from);
        else paths.add(from);
        paths.add(to);
      }
      await folder.look(paths, signal, path => this.held.set(path, "busy"));
      for (const { from, to } of pairs) if (moved.get(from) === null) {
        for (const member of [from, to]) {
          const pick = this.#picks.get(member);
          if (pick && pick.action === "take") pick.applied = true;
        }
        if (!this.#there.has(from) && !folder.files.has(from)) brought.push({ path: from, gone: true });
        if (this.#way(to) === "settled") brought.push({ path: to });
      }
      await this.#save(signal);
    }
    return list.filter(path => !this.held.has(path) && this.#way(path) === "in");
  }

  async #bring(signal: AbortSignal, list = this.#list("in")) {
    const { repo, copy, folder, waits, passed, port, note, guard } = this.#is;
    const brought: { path: string; gone?: true }[] = [], missing = new Set<string>();
    const verify = async () => {
      await copy.verify(signal);
      this.#authorized();
    };
    const land = async ({ path, bytes }: Page) => {
      const later = waits(path);
      if (later) { this.held.set(path, later); return; }
      if (this.#touched.has(path)) return;
      const seen = folder.files.get(path)?.oid ?? null, pick = this.#picks.get(path);
      const chosen = pick?.version === this.#version(path) && pick.action === "take";
      signal.throwIfAborted();
      this.#authorized();
      try {
        const install = async (ready?: () => boolean) => {
          await folder.put(path, seen, bytes, async () => {
            if (bytes) await passed("written");
            await verify();
            if (this.#aside.has(path) && await repo.staged(copy.head, signal)) throw new Trouble("locked");
          }, ready, undefined, this.#aside.has(path));
        };
        if (note && isNote(path)) {
          if (!await note(path, seen, bytes, install, guard)) { this.held.set(path, "open"); return; }
        } else {
          if (seen) await guard.beforeWrite(path, (await folder.frozen(path))!, "carrier");
          await install();
        }
        if (chosen) { pick.applied = true; folder.resolved(path); }
        await passed("landed");
        this.#newLog ||= path.startsWith(logFolder) && !!bytes;
        brought.push(bytes ? { path } : { path, gone: true });
      } catch (error) {
        this.held.set(path, fileIssue(error));
        if (bytes) missing.add(this.#there.get(path)!);
      }
    };
    if (list.length) await copy.verify(signal);
    list = await this.#moveNotes(list, signal, verify, brought);
    const batch: Page[] = [];
    const flush = async () => {
      const results = await Promise.allSettled(batch.splice(0).map(land));
      for (const result of results) if (result.status === "rejected") throw result.reason;
    };
    const wanted = list.filter(path => this.#there.has(path));
    let at = 0, size = 0;
    for await (const object of repo.objects(wanted.map(path => ({ oid: this.#there.get(path)! })), { signal })) {
      const path = wanted[at++]!;
      if (!object) throw new GitError("damaged");
      if (await this.#conversions.changes(this.#is.repo, path, object.bytes, signal)) this.held.set(path, "type-off");
      else batch.push({ path, bytes: object.bytes });
      if (batch.length >= 8 || (size += object.bytes.length) >= most) { await flush(); size = 0; }
    }
    await flush();
    for (const path of wanted) if (this.held.has(path) || this.#touched.has(path)) missing.add(this.#there.get(path)!);
    for (const path of list) if (!this.#there.has(path)) {
      if (missing.has(folder.files.get(path)?.oid ?? "")) this.held.set(path, "busy");
      else batch.push({ path, bytes: null });
      if (batch.length >= 8) await flush();
    }
    await flush();
    const { doubtful } = await folder.recover();
    this.#uncertain(doubtful);
    await folder.look(list, signal, path => this.held.set(path, "busy"));
    const confirmed = brought.filter(({ path }) => !this.held.has(path));
    for (const { path } of confirmed) if (!this.#pendingLog(path) && this.#apart.delete(path)) this.#dirty = true;
    this.#settle();
    await this.#save(signal);
    if (list.length || confirmed.length) port.brought(confirmed.sort((a, b) => Number(!!b.gone) - Number(!!a.gone)), true);
    await passed("brought");
    this.#uncertain(await folder.finish());
    this.#delivered();
  }

  async #clashes(signal: AbortSignal) {
    const { repo, copy, folder, port, waits, note, guard, passed } = this.#is;
    const merged: { path: string; gone?: true }[] = [];
    const verify = async () => { await copy.verify(signal); this.#authorized(); };
    for (const path of this.#list("clash")) {
      if (!port.join) { this.held.set(path, "clash"); continue; }
      const base = this.#apart.get(path) ?? null, peer = this.#there.get(path) ?? null;
      const pending = folder.joining.get(path);
      const version = (base ?? "-") + ":" + this.#version(path);
      if (!pending && this.#reviewed.get(path) === version) { this.held.set(path, "clash"); continue; }
      this.#reviewed.delete(path);
      const oid = () => folder.files.get(path)?.oid ?? null;
      const seen = oid();
      if (pending && (pending.base !== base || pending.peer !== peer || pending.result !== seen)) {
        this.held.set(path, "clash");
        continue;
      }
      const current = () => !signal.aborted && !this.#touched.has(path) && guard === this.#is.guard &&
        guard.generation === this.#generation && guard.privacy(path) === "shared" && !waits(path);
      const allowCopy = async (name: string) => {
        if (!current() || neverMoves(name) || !await folder.eligible(name)) return false;
        await this.#inspect(signal, [name]);
        return current() && this.ignored(name) === false && guard.privacy(name) === "shared";
      };
      let installed = false;
      try {
        const ours = await folder.prior(path);
        const entry = await versions(repo, path, ours, base, peer, signal);
        if (!entry) { this.held.set(path, "too-large"); continue; }
        if (ours && await this.#conversions.changes(repo, path, ours, signal) ||
            entry.theirs.bytes && await this.#conversions.changes(repo, path, entry.theirs.bytes, signal)) {
          this.held.set(path, "type-off"); continue;
        }
        const land = async (name: string, bytes: Uint8Array | null) => {
          if (name !== path || installed || !current() || !await this.#approved([path], signal)) return false;
          const expected = bytes && blobId(repo.objectFormat, bytes);
          if (pending && pending.result !== expected) return false;
          if (bytes && (bytes.length > most || await this.#conversions.changes(repo, path, bytes, signal))) return false;
          await verify();
          if (!current()) return false;
          if (expected === seen) return installed = true;
          const install = async (ready?: () => boolean) => {
            await folder.put(path, seen, bytes, async () => { await passed("written"); await verify(); },
              () => current() && (!ready || ready()), { base, peer });
          };
          if (note && isNote(path)) {
            if (!await note(path, seen, bytes, install, guard)) { this.held.set(path, "open"); return false; }
          } else {
            if (ours) await guard.beforeWrite(path, ours, "carrier");
            await install();
          }
          await passed("landed");
          this.#uncertain((await folder.recover()).doubtful);
          await folder.look([path], signal, failed => this.held.set(failed, "busy"), this.#there);
          if (this.held.has(path) || oid() !== expected || !await folder.unchanged(path)) return false;
          this.#touched.delete(path);
          return installed = current();
        };
        const [result] = await port.join([entry], signal, { land, current, copy: allowCopy });
        if (!result || result.path !== path || "hold" in result || !installed || !current() ||
            (result.bytes && blobId(repo.objectFormat, result.bytes)) !== oid() || !await this.#approved([path], signal)) {
          if (result?.path === path && "hold" in result && result.hold === "clash" && !result.retry && !installed && !pending && current()) {
            this.#reviewed.set(path, version);
          }
          if (!this.held.has(path)) this.held.set(path, result && "hold" in result ? result.hold : "clash");
          continue;
        }
        await verify();
        await folder.confirmJoin(path);
        this.#apart.delete(path);
        this.#dirty = true;
        merged.push(result.bytes ? { path } : { path, gone: true });
      } catch (error) {
        signal.throwIfAborted();
        if (folder.pending) this.#uncertain((await folder.recover()).doubtful);
        this.held.set(path, fileIssue(error));
      }
    }
    if (merged.length) {
      this.#settle();
      await this.#judge("going", this.#list("out"), signal);
      await this.#save(signal);
      port.brought(merged, true);
    }
  }

  async #save(signal: AbortSignal) {
    if (!this.#dirty) return;
    const { repo, author, now, copy, passed } = this.#is, shared = this.#tip;
    const common = await repo.project(shared, this.#apart, { author, message: "Retain pending versions", at: now() }, signal);
    await copy.advance({ common, shared, ...!copy.points.shared && { track: shared } }, signal);
    this.#dirty = false;
    await passed("saved");
  }
}
