import type { Clock } from "../../kernel/index.ts";
import type { GitSignerStatus, GitTeamFileVerdict, TeamChecks, TrustedTeam } from "../../contracts/guard-team.ts";
import { GitError, openGit, type GitRepository, type Settings } from "./git/index.ts";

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

export class DesktopGuard {
  readonly root: string;
  readonly #repository: () => GitRepository | undefined;
  readonly #delay: SigningDelay;
  #source: TeamChecks | undefined;
  #last: { head: string; revision: number; team: TrustedTeam } | undefined;

  constructor(root: string, clock: Pick<Clock, "now">, current: () => GitRepository | undefined) {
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

  async #trust(repo: GitRepository, signal: AbortSignal) {
    const source = this.#source, head = await repo.head(signal);
    if (!source || !head) throw new GitError("not-repository");
    const revision = source.revision;
    if (head === this.#last?.head && revision === this.#last.revision) return this.#last;
    const ledger = await repo.signing.ledger(head, signal);
    const team = await source.inspect(ledger);
    if (source !== this.#source || revision !== source.revision || head !== await repo.head(signal)) throw new GitError("cancelled");
    return this.#last = { head, revision, team };
  }

  replayMaintainers(signal: AbortSignal) {
    return this.withGit(signal, async repo => (await this.#trust(repo, signal)).team.roster);
  }

  signerStatus(signal: AbortSignal): Promise<GitSignerStatus> {
    return this.withGit(signal, async repo => {
      const [{ team }, config] = await Promise.all([this.#trust(repo, signal), repo.settings(signal)]);
      return { ...team.status, signing: this.#delay.state(config.sshKey ?? "") };
    });
  }

  verifyTeamFile(path: string, signal: AbortSignal): Promise<GitTeamFileVerdict> {
    return this.withGit(signal, async repo => {
      const { head, team, revision } = await this.#trust(repo, signal);
      const version = await repo.signing.last(head, path, signal);
      if (!version) return { path, trusted: false, unverifiable: false, reason: "untracked", author: "", headBlob: "" };
      const permitted = team.allows(version.id);
      const valid = permitted === true && (team.status.required === false || team.status.required === true &&
        (await repo.signing.verify([version.id], team.keys, signal)).has(version.id));
      const current = this.#source?.revision === revision && await repo.head(signal) === head;
      const trusted = valid && current, unverifiable = permitted === null || !current;
      return { path, trusted, unverifiable, reason: trusted ? "ok" : unverifiable ? "unverified" : "untrusted", author: version.email, headBlob: version.blob };
    });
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
