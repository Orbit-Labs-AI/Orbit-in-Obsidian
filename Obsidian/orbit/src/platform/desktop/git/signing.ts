import { isUtf8 } from "node:buffer";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gitLogin, type SignerLedger, type SigningCommit } from "../../../contracts/guard-team.ts";
import { oid, pathOf } from "./format.ts";
import { objects } from "./objects.ts";
import { GitError, type GitProcess } from "./process.ts";

const sshConfig = ["-c", "gpg.format=ssh", "-c", "gpg.ssh.program=ssh-keygen"];
const batchSize = 128;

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

  async emptyRosterHistory(empty: (text: string) => boolean, signal: AbortSignal): Promise<boolean> {
    const remotes = await this.#git.text(["remote"], { signal });
    if (remotes) {
      const tracked = await this.#git.text(["for-each-ref", "--format=%(refname)", "refs/remotes/"], { signal });
      if (remotes.split("\n").some(name => !tracked.split("\n").some(ref => ref.startsWith("refs/remotes/" + name + "/")))) return false;
    }
    const logs = await this.#git.text(["log", "--all", "--reflog", "--full-history", "-1", "--format=%H", "--", ":(icase,literal)Orbit-Ob/log/"], { signal });
    if (logs) return false;
    const path = "Tools/obsidian/sync.json";
    const history = await this.#git.text(["log", "--all", "--reflog", "--full-history", "--format=%H", "--", ":(icase,literal)" + path], { signal });
    if (!history) return true;
    const ids = history.split("\n").map(id => ({ oid: oid(id), path }));
    for await (const file of objects(this.#git, this.#format, ids, { signal, maxBytes: 512 * 1024 })) {
      if (!file || file.type !== "blob" || file.truncated || !isUtf8(file.bytes) || !empty(file.bytes.toString())) return false;
    }
    return true;
  }

  async ledger(head: string, signal: AbortSignal): Promise<SignerLedger> {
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
    const [signers, rosters] = await Promise.all([versions("Tools/obsidian/allowed_signers"), versions("Tools/obsidian/sync.json")]);
    return { head, order, signers, rosters, verify: (ids, keys) => this.verify(ids, keys, signal) };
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
