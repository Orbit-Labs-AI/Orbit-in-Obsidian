import { guardReasons, type Guard, type Moving } from "../../../contracts/guard.ts";
import type { CarrierPort, FilePlace, HeldWhy, Piece } from "../../../contracts/sync.ts";
import { GitError, type GitRepository, type Settings } from "../git/index.ts";
import { Folder } from "./folder.ts";
import { isNote, isOld, isPrivate, most, neverMoves } from "./left-out.ts";
import type { Apart, PositionFile } from "./position.ts";
import { Trouble } from "./trouble.ts";

export type Step = "fetched" | "written" | "landed" | "brought" | "built" | "pushed" | "saved";
export interface Parts {
  readonly repo: GitRepository;
  readonly remote: NonNullable<Settings["remote"]>;
  readonly author: NonNullable<Settings["author"]>;
  readonly folder: Folder;
  readonly position: PositionFile;
  readonly guard: Guard;
  readonly port: CarrierPort;
  readonly now: () => number;
  readonly waits: (path: string) => HeldWhy | null;
  /** Whoever holds the queue in which the host writes notes. True when the note was as seen and now holds the other version, whole or joined. */
  readonly note: ((path: string, seen: string | null, bytes: Uint8Array | null) => Promise<boolean>) | undefined;
  readonly passed: (step: Step) => void | Promise<void>;
}

interface Hold { readonly why: HeldWhy; readonly here: string | null; readonly there: string | null }
const passing: ReadonlySet<HeldWhy> = new Set([...Object.keys(guardReasons) as (keyof typeof guardReasons)[], "open", "later", "busy"]);
const batchBytes = 64 * 1024 * 1024, batchFiles = 5_000;
const pointer = "version https://git-lfs.github.com/spec/";
const away = (error: unknown): never => {
  throw error instanceof GitError && error.kind === "not-repository" ? new GitError("offline") : error;
};
const inside = (names: readonly string[]) => names.length === 1 ? names[0]! : names.length + " files";

export class Exchange {
  readonly held = new Map<string, Hold>();
  readonly #is: Parts;
  readonly #there = new Map<string, string>();
  readonly #links = new Set<string>();
  readonly #touched = new Set<string>();
  readonly #open = new Set<string>();
  readonly #sending = new Set<string>();
  readonly #removed = new Set<string>();
  readonly #ignored = new Map<string, boolean>();
  readonly #converted = new Map<string, boolean>();
  #apart: Apart = new Map();
  #tip: string | null = null;
  #started = false;

  constructor(parts: Parts) { this.#is = parts; }

  get tip(): string | null { return this.#tip; }

  get waiting(): number {
    let count = 0;
    for (const path of this.#open) if (!this.held.has(path)) count++;
    for (const path of this.#touched) if (!this.#open.has(path)) count++;
    return count;
  }

  touch(path: string, byOrbit = false): void {
    if (neverMoves(path)) return;
    this.#touched.add(path);
    if (byOrbit) this.#removed.add(path); else this.#removed.delete(path);
  }

  async leave(): Promise<void> { if (this.#started && this.#removed.size) await this.#save(); }

  place(path: string): FilePlace | null {
    const never = neverMoves(path), here = this.#is.folder.files.get(path)?.oid, there = this.#there.get(path);
    if (never) return { at: "held-back", why: never };
    if (!here && !there) return this.#touched.has(path) ? { at: "here", why: null } : null;
    const hold = this.held.get(path);
    if (hold) return { at: "held-back", why: hold.why };
    if (isPrivate(path)) return { at: "held-back", why: there ? "shared-before" : "private" };
    if (this.#sending.has(path)) return { at: "on-its-way", why: null };
    return { at: here === there && !this.#touched.has(path) ? "elsewhere" : "here", why: null };
  }

  arrived({ path, bytes, sum }: Piece): boolean {
    const file = this.#is.folder.files.get(path);
    return !!file && !this.#touched.has(path) && file.sum === sum && file.bytes === bytes && this.#there.get(path) === file.oid;
  }

  async round(ask: boolean, all: boolean, signal: AbortSignal, pause: (tries: number) => Promise<void>): Promise<void> {
    await this.#look(all || !this.#started, signal);
    if (!this.#started) await this.#begin(signal);
    if (ask) await this.#ask(signal);
    for (let tries = 0; ; tries++) {
      await this.#bring(signal);
      const sent = await this.#send(signal);
      if (sent === "sent") return;
      if (sent === "turned") continue;
      if (tries === 5) throw new GitError("rejected");
      await pause(tries);
      signal.throwIfAborted();
      await this.#look(false, signal);
      await this.#ask(signal);
    }
  }

  async #look(all: boolean, signal: AbortSignal): Promise<void> {
    const touched = [...this.#touched];
    this.#touched.clear();
    if (all) { this.#ignored.clear(); this.#converted.clear(); }
    try { for (const path of await this.#is.folder.look(all ? "all" : touched, signal)) this.#open.add(path); }
    catch (error) { for (const path of touched) this.#touched.add(path); throw error; }
  }

  async #begin(signal: AbortSignal): Promise<void> {
    const { repo, folder, position } = this.#is, kept = await position.load();
    for (const path of kept?.removed ?? []) this.#removed.add(path);
    const known = kept && await this.#from(kept.tip, kept.apart, signal).then(() => true, error => {
      if (error instanceof GitError && error.kind === "damaged") return false;
      throw error;
    });
    if (!known) {
      const tip = await this.#fetch(signal), head = await repo.head(signal);
      if (head && !tip) throw new Trouble("no-branch");
      const common = head && tip && await repo.mergeBase(head, tip, signal);
      if (head && !common) throw new Trouble("unrelated");
      if (common) await this.#from(common, new Map(), signal);
      for (const path of this.#there.keys()) if (!folder.files.has(path)) this.#apart.set(path, null);
      if (tip) await this.#advance(tip, signal);
    }
    this.#started = true;
  }

  async #from(tip: string, apart: Apart, signal: AbortSignal): Promise<void> {
    this.#there.clear();
    this.#links.clear();
    for await (const { path, mode, oid } of this.#is.repo.tree(tip, signal)) this.#set(path, mode, oid);
    this.#tip = tip;
    this.#apart = new Map(apart);
    const { files } = this.#is.folder;
    for (const path of new Set([...files.keys(), ...this.#there.keys(), ...apart.keys()])) {
      if (files.get(path)?.oid !== this.#there.get(path) || apart.has(path)) this.#open.add(path);
    }
  }

  #set(path: string, mode: string, oid: string | null): void {
    if (neverMoves(path)) return;
    if (oid) this.#there.set(path, oid); else this.#there.delete(path);
    if (oid && !mode.startsWith("100")) this.#links.add(path); else this.#links.delete(path);
  }

  async #fetch(signal: AbortSignal): Promise<string | null> {
    const { repo, remote, passed } = this.#is;
    const tip = await repo.fetch(remote.fetch, remote.branch, { signal }).catch(away);
    await passed("fetched");
    return tip;
  }

  async #ask(signal: AbortSignal): Promise<void> {
    const tip = await this.#fetch(signal);
    if (tip) await this.#advance(tip, signal);
    else if (this.#tip) throw new Trouble("no-branch");
  }

  async #advance(tip: string, signal: AbortSignal): Promise<void> {
    const { repo } = this.#is, old = this.#tip;
    if (tip === old) return;
    const changes: { path: string; mode: string; before: string | null; after: string | null }[] = [];
    if (old) {
      if (await repo.mergeBase(old, tip, signal) !== old) throw new Trouble("rewritten");
      for await (const { path, oldPath, status, mode, before, after } of repo.diff(old, tip, signal)) {
        const moved = status === "R" || status === "C";
        if (status === "R") changes.push({ path: oldPath, mode, before, after: null });
        changes.push({ path, mode, before: moved ? null : before, after });
      }
    } else for await (const { path, mode, oid } of repo.tree(tip, signal)) changes.push({ path, mode, before: null, after: oid });
    for (const { path, mode, before, after } of changes) {
      if (neverMoves(path)) continue;
      if (!this.#apart.has(path)) this.#apart.set(path, before);
      this.#set(path, mode, after);
      this.#open.add(path);
    }
    this.#tip = tip;
  }

  #way(path: string): "settled" | "in" | "out" | "clash" {
    const here = this.#is.folder.files.get(path)?.oid ?? null, there = this.#there.get(path) ?? null;
    const base = this.#apart.has(path) ? this.#apart.get(path)! : there;
    if (here === there) return "settled";
    if (here === base || here === null && there !== base) return "in";
    return there === base || there === null ? "out" : "clash";
  }

  #sort(way: "in" | "out", judged = false): string[] {
    const found: string[] = [];
    for (const path of this.#open) {
      const now = this.#way(path), hold = this.held.get(path);
      if (hold && (now === way && !judged && passing.has(hold.why) || hold.here !== (this.#is.folder.files.get(path)?.oid ?? null) || hold.there !== (this.#there.get(path) ?? null))) this.held.delete(path);
      if (now === "settled") { this.#open.delete(path); this.#apart.delete(path); this.held.delete(path); this.#removed.delete(path); }
      else if (now === way && !this.held.has(path)) found.push(path);
    }
    return found.sort();
  }

  #hold(path: string, why: HeldWhy): void {
    this.held.set(path, { why, here: this.#is.folder.files.get(path)?.oid ?? null, there: this.#there.get(path) ?? null });
  }

  async #judge(way: "going" | "coming", list: readonly string[], signal: AbortSignal): Promise<boolean> {
    const { repo, folder, guard } = this.#is, fresh = list.filter(path => !this.#ignored.has(path));
    const ignored = await repo.ignored(fresh, { signal, noIndex: true }).then(paths => new Set(paths), error => {
      if (error instanceof GitError && ["failed", "submodule"].includes(error.kind)) return null;
      throw error;
    });
    if (ignored) for (const path of fresh) this.#ignored.set(path, ignored.has(path));
    const files = list.map((path): Moving => {
      const here = folder.files.get(path)?.oid, there = this.#there.get(path), gone = way === "going" ? !here : !there, version = way === "going" ? there : here;
      return {
        path, gone, ignored: this.#ignored.get(path) ?? null, tracked: this.#there.has(path),
        ...(gone && version && { version }), ...(this.#removed.has(path) && { byOrbit: true as const }),
      };
    });
    let turned = false;
    for (const [path, why] of await guard[way](files, signal)) {
      if (why === "restore") { this.#apart.set(path, null); turned = true; } else this.#hold(path, why);
    }
    for (const path of list) if (isPrivate(path) && !this.held.has(path)) this.#hold(path, "private");
    return turned;
  }

  async #bring(signal: AbortSignal): Promise<void> {
    const { repo, folder, waits, passed, port } = this.#is;
    const before = this.#tip && JSON.stringify([this.#tip, [...this.#apart]]);
    await this.#judge("coming", this.#sort("in"), signal);
    const list = this.#sort("in", true);
    for (const path of list) {
      const why = this.#links.has(path) ? "type-off" : waits(path);
      if (why && !this.held.has(path)) this.#hold(path, why);
    }
    const brought: { path: string; gone?: true }[] = [];
    const land = async (path: string, bytes: Uint8Array | null) => {
      signal.throwIfAborted();
      const later = waits(path);
      if (later) return this.#hold(path, later);
      try {
        const seen = folder.files.get(path)?.oid ?? null;
        const put = this.#is.note && isNote(path) ? await this.#is.note(path, seen, bytes) && (await folder.look([path], signal), true) : await folder.put(path, seen, bytes, () => passed("written"));
        if (put) {
          this.#apart.delete(path);
          if (this.#way(path) === "settled") this.#open.delete(path);
          brought.push(bytes ? { path } : { path, gone: true });
          await passed("landed");
          return;
        }
        await folder.look([path], signal);
        if (this.#way(path) === "in") this.#hold(path, this.#is.note && isNote(path) ? "open" : "name");
      } catch (error) { this.#hold(path, this.#whyNot(error)); }
    };
    const wanted = list.filter(path => !this.held.has(path)), files = wanted.filter(path => this.#there.has(path));
    for (const path of wanted) if (!this.#there.has(path)) await land(path, null);
    let at = 0;
    if (files.length) for await (const object of repo.objects(files.map(path => ({ oid: this.#there.get(path)! })), { signal })) {
      const path = files[at++]!;
      if (!object) throw new GitError("damaged");
      if (object.bytes.length < 1_024 && Buffer.from(object.bytes).toString("latin1").startsWith(pointer)) this.#hold(path, "type-off");
      else await land(path, object.bytes);
      if (brought.length === 500) port.brought(brought.splice(0), false);
    }
    if (list.length) port.brought(brought, true);
    await this.#clashes(signal);
    await passed("brought");
    if (this.#tip && before !== JSON.stringify([this.#tip, [...this.#apart]])) await this.#save();
  }

  async #clashes(signal: AbortSignal): Promise<void> {
    const { repo, folder, port } = this.#is;
    for (const path of this.#open) {
      if (this.held.has(path) || this.#way(path) !== "clash") continue;
      const ours = await folder.read(path).catch(() => null), base = this.#apart.get(path) ?? null;
      if (!ours || ours.seen.oid !== folder.files.get(path)?.oid) { this.#touched.add(path); continue; }
      const found: Uint8Array[] = [];
      for await (const object of repo.objects([this.#there.get(path)!, ...base ? [base] : []].map(oid => ({ oid })), { signal })) {
        if (!object) throw new GitError("damaged");
        found.push(object.bytes);
      }
      this.#hold(path, "clash");
      port.clashed(path, found[1] ?? null, ours.bytes, found[0]!);
    }
  }

  async #send(signal: AbortSignal): Promise<"sent" | "refused" | "turned"> {
    const { repo, folder, remote, author, now, passed, port } = this.#is;
    for (const path of this.#sort("out")) {
      if (isOld(path)) this.#hold(path, "old");
      else if (this.#links.has(path)) this.#hold(path, "type-off");
      else if ((folder.files.get(path)?.bytes ?? 0) > most) this.#hold(path, "too-large");
    }
    const turned = await this.#judge("going", this.#sort("out"), signal);
    const fresh = this.#sort("out", true).filter(path => folder.files.has(path) && !this.#converted.has(path)), converted = await repo.converted(fresh, signal);
    for (const path of fresh) this.#converted.set(path, converted.has(path));
    for (const path of this.#sort("out", true)) if (this.#converted.get(path) && folder.files.has(path)) this.#hold(path, "type-off");
    const going = this.#sort("out", true).map(path => ({ path, gone: !folder.files.has(path) }));
    while (going.length) {
      const pages: { path: string; bytes: Uint8Array | null }[] = [];
      for (let size = 0; going.length && size < batchBytes && pages.length < batchFiles;) {
        const { path, gone } = going.shift()!;
        try {
          const read = await folder.read(path);
          if (!read === gone) {
            if (read) folder.files.set(path, read.seen);
            pages.push({ path, bytes: read?.bytes ?? null });
            size += read?.bytes.length ?? 0;
          } else this.#touched.add(path);
        } catch (error) { this.#hold(path, this.#whyNot(error)); }
      }
      if (!pages.length) continue;
      const message = "docs(sync): " + inside(pages.map(({ path }) => path));
      const commit = await repo.build(this.#tip, pages, { author, message, at: now() }, signal);
      await passed("built");
      if (commit) {
        for (const { path } of pages) this.#sending.add(path);
        try { await repo.push(remote.push, remote.branch, commit, { signal }).catch(away); }
        catch (error) {
          if (error instanceof GitError && error.kind === "rejected") return "refused";
          throw error;
        } finally { this.#sending.clear(); }
        await passed("pushed");
        this.#tip = commit;
      }
      for (const { path, bytes } of pages) {
        this.#set(path, "100644", bytes && folder.files.get(path)!.oid);
        this.#apart.delete(path);
        if (!bytes) this.#removed.delete(path);
        if (this.#way(path) === "settled") this.#open.delete(path);
      }
      await this.#save();
      port.proven();
    }
    return turned ? "turned" : "sent";
  }

  async #save(): Promise<void> {
    if (!this.#tip) return;
    await this.#is.position.save({ tip: this.#tip, apart: this.#apart, removed: this.#removed });
    await this.#is.passed("saved");
  }

  #whyNot(error: unknown): HeldWhy {
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ENOSPC" || code === "EDQUOT") throw new GitError("no-space");
    if (["EBUSY", "EACCES", "EPERM", "EMFILE", "ENFILE"].includes(code ?? "")) return "busy";
    if (["EINVAL", "ENAMETOOLONG", "ENOTDIR", "EISDIR", "EILSEQ", "ENOENT"].includes(code ?? "")) return "name";
    throw error;
  }
}
