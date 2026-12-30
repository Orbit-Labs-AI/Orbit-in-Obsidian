import type { Clock } from "../../kernel/index.ts";
import { gitLogin, type GitSignerStatus, type GitTeamFileVerdict, type GuardGit, type TeamChecks, type TrustedTeam } from "../../contracts/guard-team.ts";
import { GITHUB_LOGIN, personOfLogin } from "../../contracts/identity.ts";
import { GitError, openGit, type GitRepository, type Settings } from "./git/index.ts";
import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { sortIgnored } from "./git/private-sort.ts";
import { syncHook } from "./git/hooks.ts";
import { Folder } from "./git-carrier/folder.ts";
import { Conversions } from "./git-carrier/outgoing.ts";

type SignedDraft = (draft: string, env: NodeJS.ProcessEnv) => Promise<string | null>;

export class SigningDelay {
  #key = "";
  #retry = 0;
  #time: () => number;

  constructor(now: () => number) { this.#time = now; }

  state(key: string) {
    if (key !== this.#key) { this.#key = key; this.#retry = 0; }
    const raw = /^(?:key::)?(\S+)\s+(\S+)(?:\s+(.+))?$/.exec(key);
    const label = raw && /^(?:ssh-|ecdsa-|sk-)/.test(raw[1]!) ? raw[3] || raw[1] + " …" + raw[2]!.slice(-12) : key;
    return { key: label.slice(0, 200), unavailable: !key || this.#retry > this.#time(), retryAt: this.#retry ? new Date(this.#retry).toISOString() : null };
  }

  async attempt(key: string, write: () => Promise<string>) {
    if (this.state(key).unavailable) return null;
    const began = this.#time();
    try {
      const result = await write();
      this.#retry = 0;
      return result;
    } catch (error) {
      if (!(error instanceof GitError) || !["timeout", "failed", "authentication", "forbidden"].includes(error.kind)) throw error;
      this.#retry = this.#time() + Math.min(300_000, Math.max(60_000, 10 * (this.#time() - began)));
      return null;
    }
  }
}

export class DesktopGuard implements GuardGit {
  readonly root: string;
  readonly #repository: () => GitRepository | undefined;
  readonly #delay: SigningDelay;
  #source: TeamChecks | undefined;
  #last: { head: string; revision: number; team: TrustedTeam } | undefined;

  readonly #open: () => readonly string[];
  #pass: ((signal: AbortSignal) => Promise<void>) | undefined;
  #sorting = false;

  constructor(root: string, clock: Pick<Clock, "now">, current: () => GitRepository | undefined, open: () => readonly string[] = () => []) {
    this.#open = open;
    this.root = root;
    this.#repository = current;
    this.#delay = new SigningDelay(() => clock.now());
  }

  bind(source: TeamChecks, signal: AbortSignal) {
    signal.throwIfAborted();
    this.#source = source;
    this.#last = undefined;
    signal.addEventListener("abort", () => {
      if (this.#source === source) { this.#source = undefined; this.#last = undefined; }
    }, { once: true });
  }

  async withGit<T>(signal: AbortSignal, read: (repo: GitRepository) => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const active = this.#repository();
    if (active) return read(active);
    const repo = await openGit(this.root, signal);
    try { return await read(repo); }
    finally { await repo.dispose(); }
  }

  async #trust(repo: GitRepository, signal: AbortSignal, tip?: string) {
    const source = this.#source, head = tip ?? await repo.head(signal);
    if (!source || !head) throw new GitError("not-repository");
    const revision = source.revision;
    if (head === this.#last?.head && revision === this.#last.revision) return this.#last;
    const ledger = await repo.signing.ledger(head, signal, source.readRoster);
    const team = await source.inspect(ledger);
    if (source !== this.#source || revision !== source.revision || !tip && head !== await repo.head(signal)) throw new GitError("cancelled");
    return this.#last = { head, revision, team };
  }

  async mayBegin(empty: (text: string) => boolean, signal: AbortSignal): Promise<boolean> {
    signal.throwIfAborted();
    const root = await readdir(this.root, { withFileTypes: true });
    for (const tools of root) {
      if (tools.name.toLowerCase() !== "tools") continue;
      if (!tools.isDirectory()) return false;
      const parent = join(this.root, tools.name);
      for (const folder of await readdir(parent, { withFileTypes: true })) {
        if (folder.name.toLowerCase() !== "obsidian") continue;
        if (!folder.isDirectory()) return false;
        const directory = join(parent, folder.name);
        for (const file of await readdir(directory, { withFileTypes: true })) {
          if (file.name.toLowerCase() !== "sync.json") continue;
          const path = join(directory, file.name);
          if (!file.isFile() || (await lstat(path)).size > 512 * 1024) return false;
          const bytes = await readFile(path, { signal });
          if (!isUtf8(bytes) || !empty(bytes.toString())) return false;
        }
      }
    }
    const marker = root.find(item => item.name.toLowerCase() === ".git");
    if (!marker) return !this.#repository();
    if (!marker.isFile() && !marker.isDirectory()) return false;
    return this.withGit(signal, async repo => {
      if (repo.shallow) return false;
      const urls = await repo.remoteUrls(signal);
      const names = [...urls.keys()];
      const coveredRemotes = new Set<string>();
      if (names.length) {
        const tracked = (await repo.process.text(["for-each-ref", "--format=%(refname)", "refs/remotes/"], { signal, timeout: 15_000 })).split("\n");
        for (const [name, url] of urls) {
          if (tracked.some(ref => ref.startsWith("refs/remotes/" + name + "/"))) continue;
          let remoteRefs: { ref: string; oid: string }[];
          try { remoteRefs = await repo.listRemoteRefs(url, signal, { timeout: 15_000 }); }
          catch (error) {
            if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
            return false;
          }
          if (remoteRefs.length === 0) {
            coveredRemotes.add(name);
            continue;
          }
          let allLocal = true;
          for (const { oid: tip } of remoteRefs) {
            if (!await repo.commitReachable(tip, signal)) { allLocal = false; break; }
          }
          if (!allLocal) return false;
          coveredRemotes.add(name);
        }
      }
      return repo.signing.emptyRosterHistory(empty, names, signal, { coveredRemotes });
    });
  }

  replayMaintainers(signal: AbortSignal) {
    if (this.#source?.active === false) throw new GitError("not-repository");
    return this.withGit(signal, async repo => {
      if (!this.#source) throw new GitError("not-repository");
      const head = await repo.head(signal);
      if (!head) return { verified: false, genesis: null, maintainers: [], diverged: false, terms: [] };
      return (await this.#trust(repo, signal, head)).team.roster;
    });
  }

  signerStatus(signal: AbortSignal): Promise<GitSignerStatus> {
    return this.withGit(signal, async repo => {
      if (!this.#source) throw new GitError("not-repository");
      const [head, config] = await Promise.all([repo.head(signal), repo.settings(signal)]);
      const signing = this.#delay.state(config.sshKey ?? "");
      if (!head) return { state: "off", required: false, pinned: null, candidates: [], untrustedKeys: [], signing };
      const { team } = await this.#trust(repo, signal, head);
      return { ...team.status, signing };
    });
  }

  verifyCommitAuthor(commitId: string, signal: AbortSignal, tip?: string): Promise<string | null> {
    if (!this.#source) return Promise.resolve(null);
    return this.withGit(signal, async repo => {
      let team: TrustedTeam;
      try {
        team = (await this.#trust(repo, signal, tip)).team;
      } catch (error) {
        if (error instanceof GitError && error.kind !== "cancelled" && error.kind !== "disposed") return null;
        throw error;
      }
      const keys = team.keysAt(commitId);
      if (!keys) return null;
      const verified = await repo.signing.verify([commitId], keys, signal);
      const hit = verified.get(commitId);
      if (!hit) return null;
      for (const raw of hit.principal.split(",")) {
        const part = raw.trim();
        if (!part) continue;
        const fromMail = gitLogin(part);
        if (fromMail) return personOfLogin(fromMail);
        const lower = part.toLowerCase();
        if (GITHUB_LOGIN.test(lower)) return personOfLogin(lower);
      }
      return null;
    });
  }

  verifyTeamFile(path: string, signal: AbortSignal, tip?: string): Promise<GitTeamFileVerdict> {
    return this.withGit(signal, async repo => {
      const { head, team, revision } = await this.#trust(repo, signal, tip);
      const version = await repo.signing.last(head, path, signal);
      if (!version) return { path, trusted: false, unverifiable: false, reason: "untracked", author: "", headBlob: "" };
      const permitted = team.allows(version.id), keys = team.keysAt(version.id);
      const valid = permitted === true && keys !== null && (!keys || (await repo.signing.verify([version.id], keys, signal)).has(version.id));
      let sha256: string | undefined;
      if (valid && /\/plugins\/[^/]+\/(main\.js|manifest\.json|styles\.css)$/i.test(path)) {
        for await (const blob of repo.objects([{ oid: version.blob }], { signal })) {
          if (blob?.type === "blob") sha256 = createHash("sha256").update(blob.bytes).digest("hex");
        }
      }
      const current = this.#source?.revision === revision && (tip ?? await repo.head(signal)) === head;
      const trusted = valid && current, unverifiable = permitted === null || !current;
      return { path, trusted, unverifiable, reason: trusted ? "ok" : unverifiable ? "unverified" : "untrusted", author: version.email, headBlob: version.blob, ...(sha256 && { sha256 }) };
    });
  }

  onPass(run: (signal: AbortSignal) => Promise<void>, signal: AbortSignal) {
    this.#pass = run;
    signal.addEventListener("abort", () => { if (this.#pass === run) this.#pass = undefined; }, { once: true });
  }

  async beforePass(signal: AbortSignal) {
    await this.#pass?.(signal);
  }

  syncPreCommitHook(script: string | null, signal: AbortSignal): ReturnType<GuardGit["syncPreCommitHook"]> {
    return this.withGit(signal, async repo => {
      if (await repo.hooksConfigured(signal)) return { status: "skipped", reason: {
        en: "Your Git hooks are configured separately. Nothing was changed.",
        zh: "你的 Git 钩子已单独配置，未作修改。",
      } };
      return syncHook(repo.common, script, signal);
    });
  }

  checkBinaryAttributes(paths: readonly string[], signal: AbortSignal) {
    return this.withGit(signal, async repo => {
      const conversions = new Conversions();
      const unsafe = await conversions.inspect(repo, [...paths], [], signal);
      const files = new Folder(this.root, repo.objectFormat, repo.folder, repo.common);
      await files.look(paths, signal);
      for (const path of paths) {
        const bytes = await files.frozen(path);
        if (files.blocked.has(path) || bytes && await conversions.changes(repo, path, bytes, signal)) unsafe.add(path);
      }
      return paths.filter(path => unsafe.has(path));
    });
  }

  async sortPrivate(folder: string, options: Parameters<GuardGit["sortPrivate"]>[1], signal: AbortSignal) {
    if (this.#sorting) throw new GitError("locked");
    this.#sorting = true;
    try { return await this.withGit(signal, repo => sortIgnored(repo, this.root, folder, options, this.#open, signal)); }
    finally { this.#sorting = false; }
  }

  async prepare(repo: GitRepository, config: Pick<Settings, "signs" | "sshKey">, paths: readonly string[], signal: AbortSignal) {
    const required = new Set<string>(), source = this.#source;
    const key = config.sshKey ?? "";
    let team: TrustedTeam | undefined;
    if (source) {
      const covered = paths.filter(path => source.covers(path));
      if (key || covered.length) {
        try { team = (await this.#trust(repo, signal)).team; }
        catch (error) {
          if (!(error instanceof GitError) || error.kind === "cancelled" || error.kind === "disposed") throw error;
        }
        for (const path of covered) if (team?.status.required !== false || path.toLowerCase() === "tools/obsidian/allowed_signers") required.add(path);
      }
    }
    const wanted = config.signs || team?.status.required === true || required.size > 0;
    const canSign = wanted && !this.#delay.state(key).unavailable && (!required.size || team && team.status.required !== null);
    const revision = source?.revision;
    const sign: SignedDraft | undefined = canSign ? (draft, env) => this.#delay.attempt(key, async () => {
      const id = await repo.signing.sign(draft, key, env, signal);
      if (required.size && team?.keys && !(await repo.signing.verify([id], team.keys, signal, env)).has(id)) throw new GitError("forbidden");
      if (source !== this.#source || source?.revision !== revision) throw new GitError("cancelled");
      return id;
    }) : undefined;
    return { required, sign };
  }
}
