import type { Guard } from "../../../contracts/guard.ts";
import type { HeldWhy } from "../../../contracts/sync.ts";
import { confirmed, type Pending } from "../../host/location.ts";
import type { Local } from "../../host/local.ts";
import { GitError, openGit, type GitRepository } from "../git/index.ts";
import { ownWorktree, withoutOldSync, type GitCarrierOptions } from "../git-carrier/index.ts";
import { Folder } from "../git-carrier/folder.ts";
import { preferredGit } from "./automation.ts";
import { takeLock } from "../git-carrier/lock.ts";
import { Trouble } from "../git-carrier/trouble.ts";
import { WorkingCopy } from "../git-carrier/working-copy.ts";
import { historyBranch, Journal, newBranch, type Proof } from "./checkpoint.ts";
import { snapshot } from "./snapshot.ts";

export interface RecordHost extends Proof {
  options: GitCarrierOptions;
  local: Local;
  guard: Guard;
  program: string;
  mixed(): boolean;
  paused(): boolean | Pending;
  approved(repo: GitRepository, signal: AbortSignal): Promise<string | null>;
  prepare(signal: AbortSignal): Promise<void>;
}

interface Changes {
  paths?: readonly string[];
  deleted?: readonly string[];
}

interface Owner {
  repo: GitRepository;
  release: Awaited<ReturnType<typeof ownWorktree>>;
  copy: WorkingCopy;
  binding: string;
  journal: Journal;
  folder: Folder;
}

export class Recorder {
  readonly #host: RecordHost;
  #owner: Owner | undefined;
  #rescan = true;
  held = new Map<string, HeldWhy>();
  more = false;

  constructor(host: RecordHost) { this.#host = host; }

  get checkpoint() { return this.#owner?.journal.state ?? null; }

  async #open(signal: AbortSignal): Promise<Owner> {
    const { options, local, program } = this.#host;
    await withoutOldSync(options);
    const deviceDir = await options.deviceDir();
    const repo = await openGit(options.root, signal, { deviceDir, gitPath: await preferredGit(options, program) });
    let release;
    try {
      release = await ownWorktree(options, repo, signal);
      const binding = await this.#host.approved(repo, signal);
      if (!binding || !/^[0-9a-f]{64}$/.test(binding)) throw new Trouble("moved");
      const copy = new WorkingCopy(repo, options.root, deviceDir, () => withoutOldSync(options));
      const { excludes } = await copy.check(signal);
      const journal = new Journal(repo, local, binding);
      const folder = new Folder(options.root, repo.objectFormat, repo.folder, repo.common, excludes);
      return { repo, release, copy, binding, journal, folder };
    } catch (error) {
      try { await release?.(); } finally { await repo.dispose(); }
      throw error;
    }
  }

  async close() {
    const old = this.#owner;
    this.#owner = undefined;
    if (old) try { await old.release(); } finally { await old.repo.dispose(); }
  }

  async run(signal: AbortSignal, changes: Changes = {}) {
    const host = this.#host, rescan = this.#rescan;
    this.#rescan = true;
    const confirm = () => {
      signal.throwIfAborted();
      const pause = host.paused();
      if (pause === true) throw new Trouble("held");
      return pause || undefined;
    };
    await confirmed(confirm);
    const owner = this.#owner ??= await this.#open(signal);
    const { repo, release, copy, journal, binding, folder } = owner;
    const { clock } = host.options;
    const unlock = await takeLock(repo.folder, clock, signal);
    if (!unlock) throw new Trouble("locked");
    const mixed = host.mixed();
    const check = async () => {
      await confirmed(confirm);
      await Promise.all([release.verify(), unlock.verify()]);
      const settings = await copy.check(signal);
      if (await host.approved(repo, signal) !== binding || host.mixed() !== mixed) throw new Trouble("moved");
      await confirmed(confirm);
      return settings;
    };
    try {
      const { remote, author, excludes, ignoreCase } = await check();
      await journal.read(signal);
      const fetch = (branch: string) => repo.fetch(remote.fetch, branch, { signal });
      const at = () => new Date(clock.now()).toISOString();
      let branch = journal.state?.branch ?? (mixed ? newBranch() : historyBranch);
      let parent = journal.state?.confirmed?.commit ?? null;
      const tip = await fetch(branch), pending = journal.state?.pending;
      if (pending && tip && (pending.commit === tip || await repo.mergeBase(pending.commit, tip, signal) === pending.commit)) {
        await check();
        await journal.confirm(pending.commit, host, at(), signal);
        parent = pending.commit;
      }
      const removed = new Map<string, string>();
      if (!mixed && !rescan) for (const path of changes.deleted ?? []) {
        const oid = folder.files.get(path)?.oid;
        if (oid) removed.set(path, oid);
      }
      let paths = !rescan && !pending ? changes.paths : undefined;
      if (tip !== parent || mixed && branch === historyBranch || branch === remote.branch || pending && !tip) {
        branch = newBranch();
        parent = null;
      }
      const source = { repo, folder, excludes, ignoreCase, get guard() { return host.guard; } };
      for (let attempt = 0; attempt < 6; attempt++) {
        if (!parent) { paths = undefined; removed.clear(); }
        const policy = await fetch(remote.branch);
        const now = clock.now(), vault = await host.scope();
        await host.prepare(signal);
        const batch = await snapshot(source, { parent, policy, at: now, ...(paths && { paths }), removed }, signal);
        this.held = batch.held;
        this.more = batch.more;
        if (!batch.pages.length) { this.#rescan = false; return; }
        const partial = mixed || batch.more || !!batch.held.size;
        const approve = async () => {
          await check();
          if (!await batch.approve()) throw new Trouble("policy");
          return true;
        };
        try {
          const sent = await repo.build(parent, batch.pages, { author, at: now, message: batch.message }, signal, {
            remote: remote.push, branch, ...(parent ? { expected: parent } : { expected: null, create: "backup" }),
            approve,
            async prepare(commit) {
              await journal.propose(branch, { commit, expected: parent, partial, vault }, signal);
              await check();
              if (await fetch(remote.branch) !== policy) throw new Trouble("policy");
              return approve();
            },
          });
          if (!sent) throw new Trouble("policy");
          await check();
          await journal.confirm(sent, host, at(), signal);
          this.#rescan = false;
          return;
        } catch (error) {
          if (!(error instanceof GitError && error.kind === "rejected") || attempt === 5) throw error;
          await check();
          branch = newBranch();
          parent = null;
        }
      }
    } finally { await unlock(); }
  }
}
