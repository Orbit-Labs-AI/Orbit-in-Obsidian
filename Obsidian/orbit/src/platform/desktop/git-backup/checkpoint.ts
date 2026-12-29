import { randomUUID } from "node:crypto";
import type { BackupCheckpoint, SignedReceipt } from "../../../contracts/git-backup.ts";
import type { Local } from "../../host/local.ts";
import type { GitRepository } from "../git/index.ts";
import { Trouble } from "../git-carrier/trouble.ts";

export const historyBranch = "orbit/history";
export const newBranch = () => "orbit/device/" + randomUUID();
const valid = /^orbit\/(?:history|device\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127})$/;
const key = (binding: string) => "git/backup/" + binding;
const base = (binding: string, branch: string) => "refs/orbit/backup/" + binding + "/" + branch.split("/").at(-1) + "/";

type Proposed = NonNullable<BackupCheckpoint["pending"]> & { vault: string | null; partial: boolean };
type Entry = Omit<BackupCheckpoint, "pending"> & { pending: Proposed | null };

export interface Proof {
  scope(): Promise<string | null>;
  sign(line: string): Promise<SignedReceipt | null>;
}

export class Journal {
  readonly #local: Local;
  readonly #repo: GitRepository;
  readonly #refs = new Map<string, string>();
  readonly #binding: string;
  #state: Entry | null = null;

  constructor(repo: GitRepository, local: Local, binding: string) {
    this.#local = local;
    this.#repo = repo;
    this.#binding = binding;
  }

  get state() { return this.#state; }

  async read(signal: AbortSignal) {
    const name = key(this.#binding), saved = (await this.#local.read([name])).get(name) as Entry | undefined;
    this.#refs.clear();
    for await (const { name, oid, target } of this.#repo.refs(signal)) {
      if (!name.startsWith("refs/orbit/backup/" + this.#binding + "/")) continue;
      if (target) throw new Trouble("owner");
      this.#refs.set(name, oid);
    }
    if (saved === undefined) {
      this.#state = null;
      return;
    }
    if (saved?.binding !== this.#binding || !valid.test(saved.branch)) throw new Trouble("owner");
    const prefix = base(this.#binding, saved.branch), confirmed = this.#refs.get(prefix + "confirmed") ?? null;
    const { pending } = saved;
    if (pending && (pending.commit !== this.#refs.get(prefix + "pending") || pending.expected !== (saved.confirmed?.commit ?? null))) throw new Trouble("owner");
    if (confirmed !== (saved.confirmed?.commit ?? null) && confirmed !== pending?.commit) throw new Trouble("owner");
    if (!pending && !saved.confirmed) throw new Trouble("owner");
    this.#state = saved;
  }

  async #publish(state: Entry, kind: "confirmed" | "pending", signal: AbortSignal) {
    const ref = base(this.#binding, state.branch) + kind;
    const value = state[kind]!.commit, expected = this.#refs.get(ref) ?? null;
    signal.throwIfAborted();
    if (expected !== value) await this.#repo.checkpoint([{ ref, value, expected }], signal);
    this.#refs.set(ref, value);
    await this.#local.write(new Map([[key(this.#binding), state]]));
    this.#state = state;
  }

  async propose(branch: string, pending: Proposed, signal: AbortSignal) {
    const previous = this.#state?.branch === branch ? this.#state : null;
    if (pending.expected !== (previous?.confirmed?.commit ?? null)) throw new Trouble("moved");
    await this.#publish({
      binding: this.#binding, branch, pending, confirmed: previous?.confirmed ?? null, receipt: previous?.receipt ?? null,
    }, "pending", signal);
  }

  async confirm(commit: string, proof: Proof, at: string, signal: AbortSignal) {
    const state = this.#state, pending = state?.pending;
    if (!state || !pending || pending.commit !== commit) throw new Trouble("moved");
    signal.throwIfAborted();
    const { vault, partial } = pending;
    const receipt = vault && vault === await proof.scope() && /^[a-f0-9]{64}$/.test(vault)
      ? await proof.sign(JSON.stringify({ vault, commit, at, partial })) : null;
    await this.#publish({ ...state, confirmed: { commit, at }, pending: null, receipt }, "confirmed", signal);
  }
}
