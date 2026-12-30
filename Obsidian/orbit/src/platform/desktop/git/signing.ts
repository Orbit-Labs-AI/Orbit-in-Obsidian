import { isUtf8 } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gitLogin, type SignerLedger, type SigningCommit } from "../../../contracts/guard-team.ts";
import { oldTeamLayouts } from "../../../shared/old.ts";
import { oid, pathOf } from "./format.ts";
import { objects } from "./objects.ts";
import { GitError, type GitProcess } from "./process.ts";

const sshConfig = ["-c", "gpg.format=ssh", "-c", "gpg.ssh.program=ssh-keygen"];
const batchSize = 128;
export const ROSTER_LOG_PATTERN = '(^|[^\\\\])"in"[[:space:]]*:[[:space:]]*"guard\\.maintainers"';
export const ROSTER_SEARCH_TIMEOUT = 15_000;
const rosterLogs = [":(icase,literal)Orbit-Ob/log/", ":(icase,literal)Orbit/log/"];
const foundingPattern = '(^|[^\\\\])"op"[[:space:]]*:[[:space:]]*"guard\\.begin-team"';
const takeoverPattern = '(^|[^\\\\])"op"[[:space:]]*:[[:space:]]*"guard\\.(import-maintainers|hand-over-maintainers)"';

export async function hasRosterInLogHistory(
  git: GitProcess,
  signal: AbortSignal,
  options: { timeout?: number; reflog?: boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<boolean> {
  const timeout = options.timeout ?? ROSTER_SEARCH_TIMEOUT;
  const args = [
    "log", "--all", ...(options.reflog === false ? [] : ["--reflog"]), "--full-history",
    "-m", "--text", "--no-ext-diff", "--no-textconv", "-1", "--format=%H",
    "-G", ROSTER_LOG_PATTERN,
    "--", ...rosterLogs,
  ];
  const hit = await git.text(args, { signal, timeout, ...(options.env && { env: options.env }) });
  return hit.length > 0;
}

export function binds(principal: string, email: string) {
  const login = gitLogin(email);
  return principal.toLowerCase().split(",").some(value =>
    !!value && (value === email.toLowerCase() || !!login && (value === login || gitLogin(value) === login)));
}

export class GitSigning {
  readonly #git: GitProcess;
  readonly #format: string;
  constructor(git: GitProcess, format: string) { this.#git = git; this.#format = format; }

  async verify(ids: readonly string[], keys: string, signal: AbortSignal, env?: NodeJS.ProcessEnv) {
    const verified = new Map<string, { principal: string; fingerprint: string }>();
    if (!keys.trim() || !ids.length) return verified;
    const signed: string[] = [];
    if (env) {
      for (const id of ids) signed.push(oid(id, this.#format));
    } else {
      const specs = [...new Set(ids)].map(id => ({ oid: oid(id, this.#format) }));
      for await (const record of objects(this.#git, this.#format, specs, { signal, maxBytes: 1_048_576 })) {
        if (!record || record.type !== "commit" || record.truncated) throw new GitError("damaged");
        const header = record.bytes.toString().split("\n\n", 1)[0]!;
        if (/^gpgsig(?:-sha256)? -----BEGIN SSH SIGNATURE-----$/m.test(header)) signed.push(record.oid);
      }
    }
    if (!signed.length) return verified;
    const dir = await mkdtemp(join(this.#git.commonView, "signers-"));
    try {
      const file = join(dir, "allowed");
      await writeFile(file, keys, { mode: 0o600, flag: "wx" });
      for (let i = 0; i < signed.length; i += batchSize) {
        const batch = signed.slice(i, i + batchSize);
        const out = await this.#git.text([...sshConfig, "-c", "gpg.ssh.allowedSignersFile=" + file, "log", "--no-walk=unsorted",
          "--format=%H%x00%ae%x00%G?%x00%GS%x00%GF", ...batch, "--"], { signal, timeout: 30_000, ...env && { env } });
        for (const line of out.split("\n")) {
          const [id, email, grade, principal, fingerprint] = line.split("\0");
          if (grade === "G" && id && batch.includes(id) && email && principal && fingerprint?.startsWith("SHA256:") && binds(principal, email)) {
            verified.set(id, { principal, fingerprint });
          }
        }
      }
      return verified;
    } finally { await rm(dir, { recursive: true, force: true }); }
  }

  async last(head: string, path: string, signal: AbortSignal) {
    const tip = oid(head, this.#format), name = pathOf(path);
    const raw = await this.#git.text(["log", "-1", "--format=%H%x00%ae", tip, "--", ":(literal)" + name], { signal });
    if (!raw) return null;
    const [id, email] = raw.split("\0");
    for await (const entry of objects(this.#git, this.#format, [{ oid: tip, path: name }], { signal, check: true })) {
      if (!entry) return null;
      if (entry.type !== "blob") throw new GitError("damaged");
      return { id: oid(id!), email: email ?? "", blob: entry.oid };
    }
    return null;
  }

  async changes(head: string, path: string, signal: AbortSignal) {
    const ids = await this.#git.text(["log", "--full-history", "--reverse", "--topo-order", "--format=%H", oid(head, this.#format), "--", ":(literal)" + pathOf(path)], { signal });
    return ids ? ids.split("\n").map(id => oid(id, this.#format)) : [];
  }

  async emptyRosterHistory(
    empty: (text: string) => boolean,
    remotes: readonly string[],
    signal: AbortSignal,
    options: { timeout?: number; coveredRemotes?: ReadonlySet<string> } = {},
  ): Promise<boolean> {
    const timeout = options.timeout ?? ROSTER_SEARCH_TIMEOUT;
    try {
      if (remotes.length) {
        const tracked = (await this.#git.text(["for-each-ref", "--format=%(refname)", "refs/remotes/"], { signal, timeout })).split("\n");
        if (remotes.some(name => !options.coveredRemotes?.has(name) && !tracked.some(ref => ref.startsWith("refs/remotes/" + name + "/")))) return false;
      }
      if (await hasRosterInLogHistory(this.#git, signal, { timeout, reflog: true })) return false;
      const raw = await this.#git.read([
        "log", "--all", "--reflog", "--full-history", "-m", "--diff-filter=d", "--format=%x1e%H", "--name-only", "-z",
        "--", ":(icase,literal)Tools/obsidian/sync.json",
      ], { signal, timeout });
      if (!raw.length) return true;
      const specs = new Map<string, { oid: string; path: string }>();
      let current = "", afterHeader = false;
      for (const token of raw.toString("utf8").split("\0")) {
        if (!token) continue;
        if (token.startsWith("\x1e") || token.startsWith("\n\x1e")) {
          current = oid(token.replace(/^\n?\x1e/, "").trim(), this.#format);
          afterHeader = true;
        } else if (current) {
          const filePath = afterHeader && token.startsWith("\n") ? token.slice(1) : token;
          afterHeader = false;
          if (!filePath) continue;
          const key = current + "\0" + filePath;
          if (!specs.has(key)) specs.set(key, { oid: current, path: filePath });
        }
      }
      if (!specs.size) return true;
      for await (const file of objects(this.#git, this.#format, [...specs.values()], { signal, maxBytes: 512 * 1024 })) {
        if (!file || file.type !== "blob" || file.truncated || !isUtf8(file.bytes) || !empty(file.bytes.toString())) return false;
      }
      return true;
    } catch (error) {
      if (signal.aborted || (error instanceof GitError && (error.kind === "cancelled" || error.kind === "disposed"))) throw error;
      return false;
    }
  }

  async #rosterChanges(head: string, pattern: string, signal: AbortSignal) {
    const changed = await this.#git.text([
      "log", "--full-history", "-m", "--format=%H", "--text", "--no-ext-diff", "--no-textconv",
      "-G", pattern, head, "--", ...rosterLogs,
    ], { signal, timeout: ROSTER_SEARCH_TIMEOUT });
    return changed ? [...new Set(changed.split("\n").map(id => oid(id, this.#format)))] : [];
  }

  async ledger(head: string, signal: AbortSignal, readRoster = true): Promise<SignerLedger> {
    const history = await this.#git.text(["log", "--topo-order", "--reverse", "--format=%H%x00%P%x00%ae%x00%at", oid(head, this.#format), "--"], { signal });
    const order: SigningCommit[] = history.split("\n").map(row => {
      const [id, parents, email, seconds] = row.split("\0");
      if (!id || !email || !seconds || parents === undefined) throw new GitError("damaged");
      return { id: oid(id), parents: parents ? parents.split(" ").map(parent => oid(parent)) : [], email, at: new Date(Number(seconds) * 1000).toISOString() };
    });
    const byId = new Map(order.map(item => [item.id, item]));
    const versions = async (path: string) => {
      const changes = await this.changes(head, path, signal);
      const ids = [...new Set(changes.flatMap(id => [id, ...byId.get(id)!.parents]))];
      const texts = new Map<string, { blob: string; text: string }>();
      let i = 0;
      for await (const object of objects(this.#git, this.#format, ids.map(id => ({ oid: id, path })), { signal, maxBytes: 512 * 1024 })) {
        const id = ids[i++]!;
        if (!object) continue;
        if (object.type !== "blob" || object.truncated || !isUtf8(object.bytes)) throw new GitError("damaged");
        texts.set(id, { blob: object.oid, text: object.bytes.toString() });
      }
      const result = new Map<string, string | null>();
      for (const id of changes) {
        const current = texts.get(id);
        if (!byId.get(id)!.parents.some(parent => texts.get(parent)?.blob === current?.blob)) result.set(id, current?.text ?? null);
      }
      return result;
    };
    const [signers, rosters] = await Promise.all([
      versions("Tools/obsidian/allowed_signers"),
      readRoster ? versions("Tools/obsidian/sync.json") : new Map<string, string | null>(),
    ]);
    const foundings = readRoster ? await this.#rosterChanges(head, foundingPattern, signal) : [];
    const takeovers = rosters.size ? await this.#rosterChanges(head, takeoverPattern, signal) : [];
    const old = foundings.length && await this.#git.text([
      "log", "--full-history", "-m", "--no-renames", "--diff-filter=A", "--format=%H", head, "--",
      ...new Set(oldTeamLayouts.map(([root]) => ":(icase,literal)" + root + "/")),
    ], { signal, timeout: ROSTER_SEARCH_TIMEOUT });
    const earlierRecords = old ? [...new Set(old.split("\n").map(id => oid(id, this.#format)))] : [];
    return { head, order, signers, rosters, foundings, takeovers, earlierRecords, verify: (ids, keys) => this.verify(ids, keys, signal) };
  }

  async sign(draft: string, key: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
    const raw = await this.#git.text(["cat-file", "commit", oid(draft, this.#format)], { env, signal });
    const tree = /^tree ([a-f\d]+)$/m.exec(raw)?.[1], author = /^author (.+) <([^<>]+)> (\d+ [+-]\d{4})$/m.exec(raw);
    if (!tree || !author || !key || /[\0\r\n]/.test(key)) throw new GitError("invalid-input");
    const parents = raw.slice(0, raw.indexOf("\n\n")).split("\n").filter(line => line.startsWith("parent ")).flatMap(line => ["-p", oid(line.slice(7))]);
    const who = {
      GIT_AUTHOR_NAME: author[1], GIT_AUTHOR_EMAIL: author[2], GIT_AUTHOR_DATE: author[3],
      GIT_COMMITTER_NAME: author[1], GIT_COMMITTER_EMAIL: author[2], GIT_COMMITTER_DATE: author[3],
    };
    const signed = await this.#git.text([...sshConfig, "-c", "user.signingkey=" + key, "commit-tree", "-S", oid(tree), ...parents], {
      env: { ...env, ...who }, signal, input: raw.slice(raw.indexOf("\n\n") + 2), timeout: 30_000,
    });
    return oid(signed, this.#format);
  }
}
