import { changed, connection, rotate, type Account, type Entry, type Mode, type Problem } from "../../contracts/forge.ts";
import { net, secrets } from "../../contracts/services.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { empty, GitHub } from "./client.ts";

export const account = "connection:github";
export class Session implements Entry {
  readonly #ctx: Context;
  readonly #name: string;
  #client: GitHub | undefined;
  #revision = 0;
  #problem: Problem = "signed-out";
  #login = "";
  #loading: Promise<void> | undefined;
  #retryRead = false;

  constructor(context: Context) {
    this.#ctx = context;
    this.#name = "github.com/" + digest(JSON.stringify([context.device, context.me]));
    this.#revision = context.get(connection, account)?.revision ?? 0;
    context.live(connection, {}, () => this.#sync());
  }
  get login() { return this.#login; }
  #sync() {
    const revision = this.#ctx.get(connection, account)?.revision ?? 0;
    if (revision !== this.#revision) {
      this.#revision = revision;
      this.#loading = undefined;
      this.#retryRead = false;
      this.#stop("signed-out");
    }
    return revision;
  }
  #stop(problem: Problem) {
    this.#client?.end();
    this.#client = undefined;
    this.#problem = problem;
    this.#login = "";
    this.#ctx.emit(changed, { reset: true, problem });
  }
  #save(revision: number, value: string | null) {
    return this.#ctx.work.run({ lane: "now", keys: [this.#name] }, async () => {
      if (revision !== this.#sync()) return false;
      await this.#ctx.use(secrets).set(this.#name, value);
      return revision === this.#sync();
    });
  }
  #start(token: string, revision: number): GitHub {
    const client = new GitHub(this.#ctx, this.#ctx.use(net), token, () => {
      if (client !== this.#client || revision !== this.#sync()) return;
      this.#stop("rejected");
      void this.#save(revision, null).catch(() => { if (this.#revision === revision) this.#problem = "storage"; });
    });
    this.#client = client;
    return client;
  }
  change: Entry["change"] = async (token, caller, press): Promise<Account> => {
    const { out: { revision } } = await caller.call(rotate, {}, { press });
    if (this.#sync() !== revision) return { problem: "signed-out" };
    try {
      if (!await this.#save(revision, null) || token === null) return { problem: "signed-out" };
      token = token.trim();
      if (!/^[\x21-\x7e]{1,1000}$/.test(token)) return { problem: "rejected" };
      const client = this.#start(token, revision), answer = await client.verify();
      if (revision !== this.#sync()) return { problem: "signed-out" };
      if ("problem" in answer) { this.#stop(answer.problem); return answer; }
      if (!await this.#save(revision, JSON.stringify([revision, answer.login, token]))) return { problem: "signed-out" };
      this.#login = answer.login;
      this.#ctx.emit(changed, { reset: true });
      return answer;
    } catch {
      if (revision === this.#revision && !this.#ctx.signal.aborted) this.#stop("storage");
      return { problem: "storage" };
    }
  };
  async #restore(revision: number) {
    try {
      this.#retryRead = false;
      const raw = await this.#ctx.use(secrets).get(this.#name);
      if (this.#sync() !== revision || this.#client) return;
      this.#problem = "signed-out";
      if (!raw) return;
      const saved: unknown = JSON.parse(raw);
      if (!Array.isArray(saved) || saved[0] !== revision || typeof saved[1] !== "string" || typeof saved[2] !== "string") return;
      this.#start(saved[2], revision);
      this.#login = saved[1];
    } catch {
      if (this.#revision === revision && !this.#ctx.signal.aborted) {
        this.#loading = undefined;
        this.#retryRead = true;
        this.#stop("storage");
      }
    }
  }
  find(repo: string, number: number) { return this.#login ? this.#client?.find(repo, number) : undefined; }
  async read(repo: string, number?: number, mode?: Mode) {
    const revision = this.#sync();
    if (revision && !this.#client && (this.#problem === "signed-out" || (mode === "refresh" && this.#retryRead))) await (this.#loading ??= this.#restore(revision));
    const client = this.#client;
    if (revision !== this.#sync() || !client || !this.#login) return empty(this.#problem);
    const answer = await client.read(repo, number, mode);
    if (revision !== this.#sync() || client !== this.#client) return empty(this.#problem);
    const point = { repository: repo, ...(number && { number }) };
    if (answer.source === "live") this.#ctx.emit(changed, { ...point, reset: false });
    else if (answer.source === "none" && answer.problem && ["denied", "missing", "gone", "moved"].includes(answer.problem))
      this.#ctx.emit(changed, { ...point, reset: true, problem: answer.problem });
    return answer;
  }
}
