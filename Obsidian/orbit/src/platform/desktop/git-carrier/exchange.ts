import { isUtf8 } from "node:buffer";
import { moveGroups, type MoveJournal } from "../../pages/carried-moves.ts";
import type { Guard, Moving } from "../../../contracts/guard.ts";
import type { CarrierPort, FilePlace, HeldAction, HeldWhy, Piece } from "../../../contracts/sync.ts";
import { merge } from "../../../shared/merge/index.ts";
import { blobId, GitError, type GitRepository, type Page, type Settings } from "../git/index.ts";
import { fileIssue, type Folder } from "./folder.ts";
import { isNote, isPrivate, most, neverMoves } from "./left-out.ts";
import { differences, noteRenames, type Rename } from "./renames.ts";
import { Trouble } from "./trouble.ts";
import type { WorkingCopy } from "./working-copy.ts";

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
  readonly guard: Guard;
  readonly receive: ((paths: readonly string[]) => Promise<void>) | undefined;
  readonly port: CarrierPort;
  readonly now: () => number;
  readonly waits: (path: string) => HeldWhy | null;
  readonly note: NoteHost["note"];
  readonly carriedMoves: NoteHost["carriedMoves"];
  readonly passed: (step: Step) => void | Promise<void>;
}

const pointer = "version https://git-lfs.github.com/spec/";
const lfs = (bytes: Uint8Array) => bytes.length < 1024 && Buffer.from(bytes).toString("latin1").startsWith(pointer);
const empty = (bytes: Buffer) => !bytes.length || bytes.subarray(-16).every(byte => !byte)
  || (bytes.length <= 65_536 && !bytes.toString().replace(/^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\n)?---[ \t]*(?:\r?\n|$)/, "").trim());
const away = (error: unknown): never => {
  throw error instanceof GitError && error.kind === "not-repository" ? new GitError("offline") : error;
};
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

export class Exchange {
  readonly held = new Map<string, HeldWhy>();
  readonly #is: Parts;
  readonly #there = new Map<string, string>();
  readonly #links = new Set<string>();
  readonly #rules = new Map<string, string>();
  readonly #coverage = new Map<string, boolean | null>();
  #refresh = true;
  #generation = -1;
  #guard?: Guard;
  readonly #attributes = new Set<string>();
  readonly #localEnds = new Set<string>();
  readonly #remoteEnds = new Set<string>();
  readonly #touched = new Set<string>();
  readonly #open = new Set<string>();
  readonly #picks = new Map<string, { version: string; action: HeldAction; applied: boolean }>();
  readonly #sending = new Set<string>();
  readonly #renames = new Map<string, string>();
  #moves: readonly Rename[] = [];
  readonly #occupied = new Set<string>();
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

  readonly ignored = (path: string) => this.#coverage.get(path) ?? null;

  invalidateRules() {
    this.#coverage.clear();
    this.#refresh = true;
    this.#is.guard.ignoresChanged(this.ignored);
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

  async leave() { if (this.#is.copy.removed.size) await this.#is.copy.save(); }

  place(path: string): FilePlace | null {
    const why = neverMoves(path) ?? this.held.get(path);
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
          for (const path of await folder.look(all || this.#refresh || copy.previousHead ? "all" : new Set([...touched, ...this.#open]), signal, path => this.#open.add(path), this.#there)) {
            this.#open.add(path);
            if (this.held.get(path) !== "uncertain") this.held.delete(path);
          }
        } catch (error) { for (const path of touched) this.#touched.add(path); throw error; }
        if (this.#started && !this.#refresh && policy !== folder.policy) this.invalidateRules();
        for (const [path, why] of folder.blocked) { this.#open.add(path); this.held.set(path, why); }
        await this.#ask(signal);
        this.#started = true;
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
        if (tries === 5) throw new GitError("rejected");
        await pause(tries);
        all = false;
      }
    } finally { folder.release(); }
  }

  async #begin(signal: AbortSignal) {
    const { repo, copy } = this.#is, { shared, common } = copy.points;
    this.#there.clear();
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
      if (this.#started && !this.#refresh) this.invalidateRules();
      if (oid) this.#rules.set(path, oid); else this.#rules.delete(path);
    }
    if (/(^|\/)\.gitattributes$/.test(path)) {
      if (oid) this.#attributes.add(path); else this.#attributes.delete(path);
    }
    if (why === "hidden") return false;
    if (oid) this.#there.set(path, oid); else this.#there.delete(path);
    if (oid && !mode.startsWith("100")) this.#links.add(path); else this.#links.delete(path);
    return true;
  }

  async #ask(signal: AbortSignal) {
    const { repo, remote, copy, passed } = this.#is;
    const tip = await repo.fetch(remote.fetch, remote.branch, { signal, head: copy.head }).catch(away);
    await passed("fetched");
    if (!tip) throw new Trouble("no-branch");
    await copy.verify(signal);
    if (!copy.points.shared) {
      await copy.begin(tip, this.#is.folder.files, this.#is.author, signal);
      await this.#begin(signal);
    }
    const { shared } = copy.points, pending = copy.pending;
    if (tip !== shared && await repo.mergeBase(shared, tip, signal) !== shared) throw new Trouble("rewritten");
    if (pending?.from === shared && await repo.known(pending.to, signal) && await repo.mergeBase(pending.to, tip, signal) === pending.to)
      await this.#advance(pending.to, true, signal);
    await this.#advance(tip, false, signal);
    await this.#save(signal);
    if (pending) { copy.pending = undefined; await copy.save(); }
  }

  async #advance(tip: string, sent: boolean, signal: AbortSignal) {
    if (tip === this.#tip) return;
    const changes = await differences(this.#is.repo, this.#tip, tip, sent ? undefined : this.#renames, signal);
    for (const [path, { mode, before, after }] of changes) {
      if (!this.#set(path, mode, after)) continue;
      if (sent) this.#apart.delete(path);
      else if (!this.#apart.has(path)) this.#apart.set(path, before);
      this.held.delete(path);
      this.#open.add(path);
    }
    this.#tip = tip;
    this.#dirty = true;
  }

  #version(path: string) { return (this.#is.folder.files.get(path)?.oid ?? "-") + ":" + (this.#there.get(path) ?? "-"); }

  choices(path: string) {
    const reason = this.held.get(path);
    return reason === "clash" || reason === "emptied" || reason === "uncertain" || reason === "checkout"
      ? { version: this.#version(path), actions: ["send", "take"] as const } : null;
  }

  async choose(path: string, version: string, action: HeldAction, run: () => Promise<void>) {
    if (this.choices(path)?.version !== version || this.#picks.has(path) || !await this.#is.folder.unchanged(path)) return false;
    const pick = { version, action, applied: false };
    this.#picks.set(path, pick);
    try { await run(); return pick.applied; } finally { this.#picks.delete(path); }
  }

  #way(path: string) {
    const here = this.#is.folder.files.get(path)?.oid ?? null, there = this.#there.get(path) ?? null;
    const base = this.#apart.has(path) ? this.#apart.get(path)! : there;
    if (here === there) return "settled";
    const pick = this.#picks.get(path);
    if (pick?.version === this.#version(path)) return pick.action === "send" ? "out" : "in";
    if (here === base || here === null && there !== base) return "in";
    return there === base || there === null ? "out" : "clash";
  }

  #list(way: "in" | "out" | "clash") {
    return [...this.#open].filter(path => !this.#touched.has(path) && !this.held.has(path) && this.#way(path) === way).sort();
  }

  #settle() {
    for (const path of this.#open) if (!this.#occupied.has(path) && !this.#touched.has(path) && !this.#is.folder.blocked.has(path) && !this.#pendingLog(path) && this.#way(path) === "settled") {
      if (this.#is.folder.doubtful(path) || this.held.get(path) === "uncertain") {
        const pick = this.#picks.get(path);
        if (!pick?.applied && pick?.version !== this.#version(path)) { this.held.set(path, "uncertain"); continue; }
        pick.applied = true;
      }
      this.#open.delete(path);
      this.#is.folder.resolved(path);
      this.held.delete(path);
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
      if (expected !== (folder.files.get(path)?.oid ?? null) || expected === (this.#there.get(path) ?? null)) {
        versions.delete(path);
        changed = true;
      }
    }
    for (const head of [copy.previousHead, this.apart ? copy.head : undefined]) {
      if (!head) continue;
      const paths = this.#list("out");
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
    this.#localEnds.clear();
    this.#remoteEnds.clear();
    const { folder } = this.#is;
    const folding = new Set<string>();
    if (this.#is.carriedMoves) {
      this.#moves = noteRenames(this.#apart, this.#there, this.#renames);
      this.#occupied.clear();
      for (const { from, to, seen } of this.#moves) {
        if (folder.files.has(from) && folder.files.get(to)?.oid === this.#there.get(to)) this.#occupied.add(to);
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
    const names = new Map<string, string | null>();
    if (this.#open.size) {
      for (const [paths, skip] of [[folder.files.keys(), folding], [this.#there.keys(), outgoingGone]] as const) {
        for (const path of paths) {
          if (folding.has(path) || skip.has(path)) continue;
          for (let end = path.length; end > 0; end = path.lastIndexOf("/", end - 1)) {
            const key = foldPath(path.slice(0, end)), spelling = path.slice(0, end + 1);
            const other = names.get(key);
            if (other === spelling) break;
            names.set(key, other === undefined ? spelling : null);
          }
        }
      }
    }
    for (const path of this.#open) {
      if (folder.doubtful(path)) this.held.set(path, "uncertain");
      const prior = this.held.get(path);
      if ((prior === "clash" || prior === "uncertain") && this.#picks.get(path)?.version !== this.#version(path)) continue;
      let end = path.length;
      while (end > 0 && names.get(path.slice(0, end).normalize("NFC").toLowerCase()) !== null) end = path.lastIndexOf("/", end - 1);
      if (end > 0 || this.#occupied.has(path) || folder.blocked.has(path)) { this.held.set(path, folder.blocked.get(path) ?? "name"); continue; }
      this.held.delete(path);
      let eligible;
      try { eligible = await folder.eligible(path); } catch (error) { this.held.set(path, fileIssue(error)); continue; }
      const why = neverMoves(path) ?? (this.#links.has(path) ? "type-off" :
        (folder.files.get(path)?.bytes ?? 0) > most ? "too-large" :
        !eligible ? "name" : null);
      if (why) this.held.set(path, why);
    }
    await this.#checkouts(signal);
    await this.#inspect(signal);
    const current = await this.#readLog(signal);
    await this.#judge("coming", this.#list("in"), signal);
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
    return !!this.#is.receive && path.startsWith("Orbit/log/") && this.#there.has(path) && this.#apart.has(path);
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
        await receive(ready.map(path => path.slice(6)));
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

  async #ignored(paths: string[], signal: AbortSignal) {
    const { repo, folder, excludes, ignoreCase } = this.#is;
    return repo.ignored(paths, { signal, noIndex: true, excludes, ignoreCase }, folder.matches(this.#rules) ? undefined : this.#rules).catch(error => {
      if (error instanceof GitError && ["failed", "unsupported", "submodule"].includes(error.kind)) return null;
      throw error;
    });
  }

  async #inspect(signal: AbortSignal) {
    const { folder, guard } = this.#is;
    this.#guard = guard;
    this.#generation = guard.generation;
    const candidates = this.#refresh ? new Set([...folder.files.keys(), ...this.#there.keys(), ...this.#open]) : this.#open;
    const paths = [...candidates].filter(path => {
      const why = neverMoves(path);
      return !why || why === "name" && folder.blocked.has(path) && Buffer.from(path).toString() === path;
    });
    if (!paths.length) return;
    const ignored = await this.#ignored(paths, signal);
    this.#authorized();
    const blocked = new Set(ignored);
    for (const path of paths) this.#coverage.set(path, ignored && blocked.has(path));
    this.#refresh = !ignored;
  }

  async #conversions(list: string[], signal: AbortSignal) {
    const { repo } = this.#is;
    const [converted, remote] = await Promise.all([
      repo.converted(list, signal, undefined, this.#localEnds),
      this.#attributes.size ? repo.converted(list, signal, this.#tip, this.#remoteEnds) : [],
    ]);
    return [...converted, ...remote];
  }

  async #judge(way: "going" | "coming", list: string[], signal: AbortSignal) {
    const { repo, folder, guard, copy } = this.#is;
    for (const path of await this.#conversions(list, signal)) this.held.set(path, "type-off");
    if (way === "coming") {
      await this.#objects(list.filter(path => this.#there.has(path)), signal);
      for (const path of await folder.inUse(list.filter(path => folder.files.has(path)))) this.held.set(path, "busy");
      for (const path of list) {
        const wait = this.#is.waits(path);
        if (wait) this.held.set(path, wait);
      }
    }
    const candidates = way === "going" ? list.filter(path => folder.files.has(path) && this.#way(path) === "out") : [];
    const earlier = new Set<string>();
    if (candidates.length > guard.limit) for await (const commit of repo.history(this.#tip, { paths: candidates, signal })) {
      for (const diff of commit.diffs) for (const { path, before } of diff.changes) if (before === folder.files.get(path)?.oid) earlier.add(path);
    }
    const files = list.filter(path => !this.held.has(path)).map((path): Moving => {
      const here = folder.files.get(path)?.oid, there = this.#there.get(path);
      const [arriving, current] = way === "going" ? [here, there] : [there, here], version = arriving ?? current;
      return {
        path, gone: !arriving, ignored: this.ignored(path), tracked: !!there,
        ...(version && { version }), ...(arriving && !current && { created: true }),
        ...(earlier.has(path) && { earlier: true }), ...(!arriving && current && copy.removed.get(path) === current && { byOrbit: true }),
      };
    });
    let turned = false;
    const logs = await this.#logs(files, signal);
    this.#authorized();
    for (const [path, why] of await guard[way](files, signal, logs)) {
      if (why === "restore") { this.#apart.set(path, way === "going" ? folder.files.get(path)?.oid ?? null : null); turned = true; }
      else this.held.set(path, why);
    }
    for (const path of list) if (!this.held.has(path)) {
      if (isPrivate(path)) this.held.set(path, "private");
      else if (this.ignored(path) === null) this.held.set(path, "unknown");
      else if (this.ignored(path)) this.held.set(path, "excluded");
      else if (way === "going" && guard.privacy(path, false) !== "shared") this.held.set(path, "unknown");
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

  async #logs(files: Moving[], signal: AbortSignal) {
    const { repo, folder } = this.#is;
    const missing = new Map(files.flatMap(file => file.gone && file.version && /^Orbit\/log\/[^/]+\/[^/]+\.jsonl$/.test(file.path)
      ? [[file.path, file.version] as const] : []));
    if (!missing.size) return;
    const devices = new Set([...missing.keys()].map(path => path.split("/")[2]));
    const versions = new Map(missing);
    for (const [path, oid] of this.#there) if (path.startsWith("Orbit/log/") && devices.has(path.split("/")[2])
      && folder.files.get(path)?.oid === oid && !this.#open.has(path)) versions.set(path, oid);
    const removed = new Map<string, string>(), kept = new Map<string, string>();
    const names = [...versions.keys()], specs = [...versions.values()].map(oid => ({ oid }));
    let total = 0, i = 0;
    for await (const object of repo.objects(specs, { signal, check: true })) {
      if (!object || (total += object.size) > 64 * 1024 * 1024) return;
    }
    for await (const object of repo.objects(specs, { signal })) {
      const path = names[i++]!;
      if (!object || !isUtf8(object.bytes)) return;
      if (missing.has(path)) removed.set(path, object.bytes.toString());
      else if (await folder.unchanged(path)) kept.set(path, object.bytes.toString());
    }
    return { removed, kept };
  }

  async #converted(path: string, bytes: Uint8Array, signal: AbortSignal) {
    if (lfs(bytes)) return true;
    const local = this.#localEnds.has(path), remote = this.#remoteEnds.has(path);
    if (!(local || remote) || !Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).includes("\r\n")) return false;
    const { repo } = this.#is;
    return local && await repo.normalizes(path, bytes, signal) || remote && await repo.normalizes(path, bytes, signal, this.#tip);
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
        edits.push({ path, gone: false, tracked: this.#there.has(path), version: after, ...!replaced && { created: true } });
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
    const ignored = await this.#ignored(names, signal);
    if (!ignored) return "unknown";
    const excluded = new Set(ignored);
    const files = edits.map(edit => ({ ...edit, ignored: excluded.has(edit.path) }));
    const held = await guard.going(files, signal, undefined, "history");
    this.#authorized();
    for (const path of names) {
      const why = held.get(path);
      if (why) return why;
      if (excluded.has(path)) return "excluded";
      if (isPrivate(path)) return "private";
      if (guard.privacy(path, false) !== "shared") return "unknown";
    }
    if ((await this.#conversions(names, signal)).length) return "type-off";
    const specs = [...blobs.keys()].map(oid => ({ oid }));
    for await (const blob of repo.objects(specs, { signal, check: true })) {
      if (blob?.type !== "blob") return "unknown";
      if (blob.size > most) return "too-large";
    }
    for await (const blob of repo.objects(specs, { signal })) {
      if (!blob) return "unknown";
      for (const { path, replaced } of blobs.get(blob.oid)!) {
        if (await this.#converted(path, blob.bytes, signal)) return "type-off";
        if (replaced && empty(blob.bytes)) return "emptied";
      }
    }
    return names;
  }

  async #send(signal: AbortSignal) {
    const { repo, folder, copy, remote, author, now, passed, port } = this.#is;
    const paths = this.#list("out");
    let history: string[] | undefined;
    if (await copy.unpublished(signal)) {
      const result = await this.#history(signal);
      if (typeof result === "string") copy.refuse(result);
      else history = result;
    }
    for (let offset = 0; offset < paths.length || history;) {
      const pages: Page[] = [];
      for (let size = 0; offset < paths.length && size < 64 * 1024 * 1024 && pages.length < 5000;) {
        const path = paths[offset++]!;
        let bytes;
        try { bytes = await folder.frozen(path); }
        catch (error) { this.held.set(path, fileIssue(error)); continue; }
        if (bytes && await this.#converted(path, bytes, signal)) this.held.set(path, "type-off");
        else if (bytes && this.#there.has(path) && empty(bytes) && this.#picks.get(path)?.version !== this.#version(path)) this.held.set(path, "emptied");
        else { pages.push({ path, bytes }); size += bytes?.length ?? 0; }
      }
      if (!pages.length && !history) continue;
      const checked = history;
      history = undefined;
      const names = pages.map(page => page.path);
      await copy.verify(signal);
      if (!await this.#approved(names, signal, checked)) continue;
      this.#authorized();
      const message = "docs(sync): " + (!names.length ? "include local commits" : names.length === 1 ? "1 file" : names.length + " files");
      let commit;
      try {
        commit = await repo.build(this.#tip, pages, { author, message, at: now() }, signal, {
          remote: remote.push, branch: remote.branch, expected: this.#tip, ...checked && { include: copy.head }, approve: async to => {
            await passed("built");
            if (!await this.#approved(names, signal, checked)) return false;
            await copy.publishing(signal);
            if (checked && await repo.staged(copy.head, signal)) return false;
            this.#authorized();
            copy.pending = { from: this.#tip, to };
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
      for (const path of names) {
        const pick = this.#picks.get(path);
        if (pick?.version === this.#version(path) && pick.action === "send") pick.applied = true;
        this.#newLog ||= path.startsWith("Orbit/log/") && folder.files.has(path);
        this.#set(path, "100644", folder.files.get(path)?.oid ?? null);
        this.#apart.delete(path);
      }
      this.#tip = commit;
      this.#dirty = true;
      this.#settle();
      await this.#save(signal);
      this.#delivered();
      port.proven?.();
    }
    return true;
  }

  async #approved(paths: string[], signal: AbortSignal, history?: string[]) {
    const { folder } = this.#is;
    signal.throwIfAborted();
    if (!await folder.unchangedRules(history ? paths.concat(history) : paths)) { this.invalidateRules(); return false; }
    for (const path of paths) if (this.#touched.has(path) || !await folder.unchanged(path)) {
      this.touch(path);
      return false;
    }
    return true;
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
    if (!carriedMoves || !this.#moves.length || !list.some(isNote)) return list;
    const pending = new Set(list);
    const targets = this.#moves.filter(({ to }) => pending.has(to));
    let at = 0;
    for await (const object of repo.objects(targets.map(({ to }) => ({ oid: this.#there.get(to)! })), { signal })) {
      if (!object) throw new GitError("damaged");
      const { to } = targets[at++]!;
      if (await this.#converted(to, object.bytes, signal)) this.held.set(to, "type-off");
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
      const moved = await carriedMoves(pairs, verify, folder.moveJournal);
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
          }, ready);
        };
        if (note && isNote(path)) {
          if (!await note(path, seen, bytes, install, guard)) { this.held.set(path, "open"); return; }
        } else {
          if (seen) await guard.beforeWrite(path, (await folder.frozen(path))!, "carrier");
          await install();
        }
        if (chosen) { pick.applied = true; folder.resolved(path); }
        await passed("landed");
        this.#newLog ||= path.startsWith("Orbit/log/") && !!bytes;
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
      if (await this.#converted(path, object.bytes, signal)) this.held.set(path, "type-off");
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
    const mergedPaths: { path: string }[] = [];
    const verify = async () => {
      await copy.verify(signal);
      this.#authorized();
    };
    const decode = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("utf8");
    for (const path of await this.#objects(this.#list("clash"), signal)) {
      let ours: Buffer | null;
      try { ours = await folder.frozen(path); }
      catch (error) { this.held.set(path, fileIssue(error)); continue; }
      const baseOid = this.#apart.get(path);
      if (!ours) throw new GitError("damaged");
      const found: Uint8Array[] = [];
      for await (const object of repo.objects([this.#there.get(path)!, ...baseOid ? [baseOid] : []].map(oid => ({ oid })), { signal })) {
        if (!object) throw new GitError("damaged");
        found.push(object.bytes);
      }
      this.#authorized();
      const theirs = found[0]!, base = found[1] ?? null;
      const kind = /\.(?:md|markdown)$/i.test(path) ? "note" : /\.canvas$/i.test(path) ? "canvas" : null;
      if (kind && (await this.#converted(path, theirs, signal) || await this.#converted(path, ours, signal))) {
        this.held.set(path, "type-off");
        continue;
      }
      if (kind && isUtf8(ours) && isUtf8(theirs) && (!base || isUtf8(base))) {
        const result = merge(kind, { base: base ? decode(base) : null, ours: decode(ours), theirs: decode(theirs) });
        if (result.clashes.length === 0) {
          const later = waits(path);
          if (later) { this.held.set(path, later); continue; }
          if ((await folder.inUse([path])).size) { this.held.set(path, "busy"); continue; }
          const incoming: Moving = { path, gone: false, ignored: this.ignored(path), tracked: true, version: this.#there.get(path)! };
          const judged = await guard.coming([incoming], signal);
          this.#authorized();
          const refused = judged.get(path);
          if (refused && refused !== "restore") { this.held.set(path, refused); continue; }
          if (this.#touched.has(path)) continue;
          const mergedBytes = Buffer.from(result.text, "utf8");
          const mergedOid = blobId(repo.objectFormat, mergedBytes);
          if (Buffer.compare(mergedBytes, ours) === 0) {
            this.#apart.delete(path);
            this.#dirty = true;
            mergedPaths.push({ path });
            continue;
          }
          const seen = folder.files.get(path)?.oid ?? null;
          try {
            await copy.verify(signal);
            this.#authorized();
            const install = async (ready?: () => boolean) => {
              await folder.put(path, seen, mergedBytes, async () => {
                await passed("written");
                await verify();
              }, ready);
            };
            if (note && isNote(path)) {
              if (!await note(path, seen, mergedBytes, install, guard)) { this.held.set(path, "open"); continue; }
            } else {
              if (seen) await guard.beforeWrite(path, ours, "carrier");
              await install();
            }
            await passed("landed");
            const { doubtful } = await folder.recover();
            this.#uncertain(doubtful);
            await folder.look([path], signal, failedPath => this.held.set(failedPath, "busy"), this.#there);
            this.#uncertain(await folder.finish());
            if (!this.held.has(path) && folder.files.get(path)?.oid === mergedOid) {
              this.#touched.delete(path);
              this.#apart.delete(path);
              this.#dirty = true;
              mergedPaths.push({ path });
            }
          } catch (error) {
            if (folder.pending) {
              const { doubtful } = await folder.recover();
              this.#uncertain(doubtful);
              this.#uncertain(await folder.finish());
            }
            this.held.set(path, fileIssue(error));
          }
          continue;
        }
      }
      this.held.set(path, "clash");
      port.clashed?.(path, base, ours, theirs);
    }
    if (mergedPaths.length) {
      this.#settle();
      await this.#save(signal);
      port.brought(mergedPaths, true);
    }
  }

  async #save(signal: AbortSignal) {
    if (!this.#dirty) return;
    const { repo, author, now, copy, passed } = this.#is, shared = this.#tip;
    const common = await repo.project(shared, this.#apart, { author, message: "Retain pending versions", at: now() }, signal);
    await copy.advance({ common, shared }, signal);
    this.#dirty = false;
    await passed("saved");
  }
}
