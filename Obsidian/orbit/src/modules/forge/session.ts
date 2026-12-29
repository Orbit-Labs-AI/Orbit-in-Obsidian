import { changed, connection, keepCopies, rotate, type Account, type Entry, type Item, type Mode, type Problem } from "../../contracts/forge.ts";
import { net, secrets } from "../../contracts/services.ts";
import { digest, type Context } from "../../kernel/index.ts";
import { empty, GitHub } from "./client.ts";
import type { Account as Identity } from "../../contracts/forge-act.ts";
import { refuse, type Line } from "./once.ts";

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
    const saved = context.get(connection, account);
    this.#revision = saved?.revision ?? 0;
    context.live(connection, {}, () => this.#sync());
  }
  get login() { return this.#login; }
  get problem(): Problem { return this.#problem; }
  get account(): Identity | undefined {
    const connection = this.#sync();
    return this.#login ? { host: "github.com", login: this.#login, connection } : undefined;
  }

  async openLine(refresh = false): Promise<{ readonly line: Line } | { readonly problem: Problem }> {
    const revision = this.#sync();
    if (revision && !this.#client && (this.#problem === "signed-out" || (refresh && this.#retryRead))) await (this.#loading ??= this.#restore(revision));
    const client = this.#client, login = this.#login;
    if (revision !== this.#sync() || !client || !login) return { problem: this.#problem };
    const identity = Object.freeze({ host: "github.com", login, connection: revision });
    const current = () => this.#sync() === revision && !!this.#login && this.#login === login && this.#client === client;
    return { line: client.line(identity, current) };
  }

  lineOf = async (confirmed: Identity): Promise<Line> => {
    const account = Object.freeze({ ...confirmed }), revision = this.#sync();
    if (revision !== account.connection || account.host !== "github.com") throw refuse("account");
    if (!this.#client && this.#problem === "signed-out") await (this.#loading ??= this.#restore(revision));
    const client = this.#client;
    const current = () => this.#sync() === revision && !!this.#login && this.#login === account.login && this.#client === client;
    if (!client || !current()) throw refuse("account");
    return client.line(account, current);
  };
  get copies() { return this.#login ? this.#client?.copies : this.#problem === "rejected" ? [] : undefined; }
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
  #remember(revision: number) {
    return this.#ctx.work.run({ lane: "now", keys: [this.#name] }, async caller => {
      await caller.call(keepCopies, { revision });
    });
  }
  #start(token: string, revision: number, viewer?: string): GitHub {
    const client = new GitHub(this.#ctx, this.#ctx.use(net), token, async () => {
      if (client !== this.#client || revision !== this.#sync()) return;
      this.#stop("rejected");
      const gone = await Promise.allSettled([this.#save(revision, null), this.#remember(revision)]);
      if (this.#revision === revision && gone.some(result => result.status === "rejected")) this.#problem = "storage";
    }, viewer);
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
      const client = this.#start(saved[2], revision, saved[1]);
      this.#login = saved[1];
      const copies = this.#ctx.get(connection, account)?.copies;
      if (copies?.length) {
        client.restore(copies);
        for (const repository of new Set(copies.map(copy => copy.key.split("#")[0]!)))
          this.#ctx.emit(changed, { repository, reset: false });
      }
    } catch {
      if (this.#revision === revision && !this.#ctx.signal.aborted) {
        this.#loading = undefined;
        this.#retryRead = true;
        this.#stop("storage");
      }
    }
  }
  find(repo: string, number: number): Item | undefined {
    if (this.#client) return this.#login ? this.#client.find(repo, number) : undefined;
    const revision = this.#sync();
    if (!revision || this.#problem !== "signed-out") return undefined;
    const copies = this.#ctx.get(connection, account)?.copies;
    if (!copies?.length) return undefined;
    const low = repo.toLowerCase();
    for (const copy of copies) {
      if (copy.key === low + "#" + number || copy.key === low) {
        const found = copy.answer.items.find(item => item.number === number);
        if (found) return found;
      }
    }
    return undefined;
  }
  async refreshAfterAct(repo: string, number?: number): Promise<void> {
    const point = { repository: repo, ...(number ? { number } : {}), reset: false };
    try {
      if (this.#login && this.#client && this.#ctx.has(net)) {
        const answer = await this.read(repo, number, "refresh");
        if (answer.source === "live") return;
      }
    } catch {}
    if (!this.#ctx.signal.aborted) this.#ctx.emit(changed, point);
  }
  async read(repo: string, number?: number, mode?: Mode) {
    const revision = this.#sync();
    if (revision && !this.#client && (this.#problem === "signed-out" || (mode === "refresh" && this.#retryRead))) await (this.#loading ??= this.#restore(revision));
    const client = this.#client;
    if (revision !== this.#sync() || !client || !this.#login) return empty(this.#problem);
    const answer = await client.read(repo, number, mode);
    const withdrawn = answer.source === "none" && answer.problem && ["denied", "missing", "gone", "moved"].includes(answer.problem);
    if (revision === this.#sync() && (answer.source === "live" || withdrawn)) await this.#remember(revision);
    if (revision !== this.#sync() || client !== this.#client) return empty(this.#problem);
    const point = { repository: repo, ...(number && { number }) };
    if (answer.source === "live") this.#ctx.emit(changed, { ...point, reset: false });
    else if (withdrawn && answer.problem)
      this.#ctx.emit(changed, { ...point, reset: true, problem: answer.problem });
    return answer;
  }
}
