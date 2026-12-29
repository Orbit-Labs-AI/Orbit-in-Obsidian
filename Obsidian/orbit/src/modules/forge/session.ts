import { changed, connection, disconnectGitHub, keepCopies, rotate, type Account, type ConnectedAccount, type Entry, type GitHubConsumers, type Mode, type Problem } from "../../contracts/forge.ts";
import { active, copiesCleared, hostAddress, signInWith, type Account as Identity } from "../../contracts/forge-act.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { net, processes, secrets, surroundings, surroundingsChanged } from "../../contracts/services.ts";
import { diagnostic } from "../../contracts/system.ts";
import { oldSecret } from "../../contracts/transfer.ts";
import { digest, Refusal, type Context, type Eye, type Gesture, type Key, type Moment, type Of, type Speaker } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import { empty, GitHub } from "./client.ts";
import { refuse, type Line } from "./once.ts";
import { defaultBase, hostOf, normalizeBase } from "./connection/host.ts";
import { previous, probe, toolsFor, validLogin, validToken, type Method } from "./connection/sources.ts";
import { gateOf, guidanceFor, retryStatusOf, type IdentityGateState } from "./connection/wait.ts";

type Profile = Of<typeof active>;
type Candidate = { token: string; method: Method; old?: true };
type Pending = { candidate: Candidate; profile: Profile; ticket: number };
const retry = "github-reconnect";

export class Session implements Entry {
  readonly #ctx: Context;
  readonly #name: string;
  readonly key: Key<"connection">;
  #life = new AbortController();
  #client: GitHub | undefined;
  #revision: number;
  #cleared: number;
  #problem: Problem = "signed-out";
  #profile: Profile | null = null;
  #blocked = false;
  #loading: Promise<void> | undefined;
  #opening: Promise<Account> | undefined;
  #attempt = 0;
  readonly #signIns = new Map<number, { found?: Candidate }>();
  #pending: Pending | undefined;
  #retry: Candidate | undefined;
  #retryAt: number | null = null;
  #failures = 0;
  #probeSerial = 0;
  #clearing: Promise<boolean> | undefined;
  #reads: IdentityReads | null = null;
  #wasWaiting = false;
  readonly #watchers = new Set<() => void>();
  #base: string;
  #source: Profile["source"];

  constructor(ctx: Context) {
    this.#ctx = ctx;
    const owner = digest(JSON.stringify([ctx.device, ctx.me]));
    this.#name = "github.com/" + owner;
    this.key = ctx.workspace.kind === "solo" ? "connection:github" : `connection:${owner}`;
    this.#base = normalizeBase(ctx.setting(hostAddress)) ?? "";
    this.#source = ctx.setting(signInWith);
    const row = ctx.get(connection, this.key);
    this.#revision = row?.revision ?? 1;
    this.#cleared = row?.cleared ?? 0;
    this.#blocked = row?.blocked ?? false;
    if (row?.active && !row.blocked && row.active.base === this.#base && row.active.source === this.#source && !row.active.temporary)
      this.#profile = row.active;
    watchPoint(ctx, identityReads, code => {
      this.#reads = code ?? null;
      this.#onIdentityChanged();
    });
    ctx.hear(identityChanged, () => this.#onIdentityChanged());
    ctx.live(connection, {}, () => this.#sync());
    ctx.settings([signInWith, hostAddress], () => this.#sync());
    ctx.hear(changed, () => { for (const notify of this.#watchers) notify(); });
    ctx.hear(surroundingsChanged, status => { if (status.online) return this.#again(); });
    ctx.defer(() => { this.#watchers.clear(); this.#stop("signed-out", false); });
  }

  identityGate(): IdentityGateState {
    return gateOf(this.#ctx.workspace.kind, this.#ctx.me, this.#reads ? this.#reads.here() : null);
  }

  #onIdentityChanged() {
    const gate = this.identityGate();
    const wasWaiting = this.#wasWaiting;
    this.#wasWaiting = gate.waiting;
    if (gate.waiting) {
      if (this.#profile || this.#client || this.#pending || this.#retry) {
        this.#stop("signed-out");
      }
      return;
    }
    if (wasWaiting && !this.#ctx.signal.aborted) {
      this.#ctx.emit(changed, { reset: true });
    }
  }

  get host() { return this.#base ? hostOf(this.#base) : ""; }
  get base() { this.#sync(); return this.#base; }
  get login() { return this.#profile?.login ?? ""; }
  get problem(): Problem { return this.#problem; }
  get method() { return this.#profile?.method; }
  get oldAvailable() { return this.#ctx.has(oldSecret) && validLogin(this.#ctx.me) && !this.#ctx.get(connection, this.key)?.old; }
  get pending() { return this.#pending && { name: this.#pending.profile.login, ticket: this.#pending.ticket }; }
  discard(ticket?: number) {
    if (!this.#pending || (ticket !== undefined && this.#pending.ticket !== ticket)) return;
    this.#pending = undefined;
    this.#blocked = true;
    this.#problem = "signed-out";
    if (!this.#ctx.signal.aborted) this.#ctx.emit(changed, { reset: true, problem: "signed-out" });
  }
  get account(): Identity | undefined {
    const connection = this.#sync();
    if (this.identityGate().waiting) return undefined;
    return this.login ? { host: this.host, login: this.login, connection } : undefined;
  }
  get info(): ConnectedAccount | null {
    this.#sync();
    if (this.identityGate().waiting) return null;
    const profile = this.#profile;
    return profile
      ? {
          host: this.host,
          login: profile.login,
          id: profile.id,
          since: profile.since,
          method: profile.method,
          source: profile.source,
          temporary: profile.temporary,
        }
      : null;
  }
  get copies() { return this.#profile ? this.#client?.copies : []; }
  get saved() {
    return { copies: this.copies ?? [], host: this.host, active: this.#profile, blocked: this.#blocked };
  }

  async openLine(refresh = false): Promise<{ readonly line: Line } | { readonly problem: Problem }> {
    const revision = this.#sync();
    if (this.identityGate().waiting) return { problem: "denied" };
    if (refresh && this.#problem === "storage") this.#problem = "signed-out";
    await this.#ensure();
    const client = this.#client, login = this.login, host = this.host;
    if (revision !== this.#sync() || !client || !login || !host) return { problem: this.#problem };
    const identity = Object.freeze({ host, login, connection: revision });
    const current = () => this.#sync() === revision && !!this.login && this.login === login && this.#client === client;
    return { line: client.line(identity, current) };
  }

  lineOf = async (confirmed: Identity): Promise<Line> => {
    const account = Object.freeze({ ...confirmed }), revision = this.#sync();
    if (revision !== account.connection || account.host !== this.host || account.login !== this.login) throw refuse("account");
    await this.#ensure();
    const client = this.#client;
    const current = () => this.#sync() === revision && !!this.login && this.login === account.login && this.#client === client;
    if (!client || !current()) throw refuse("account");
    return client.line(account, current);
  };

  #sync() {
    const row = this.#ctx.get(connection, this.key), revision = row?.revision ?? 1;
    const base = normalizeBase(this.#ctx.setting(hostAddress)) ?? "", source = this.#ctx.setting(signInWith);
    if (revision !== this.#revision || base !== this.#base || source !== this.#source) {
      const different = base !== this.#base || source !== this.#source;
      this.#revision = revision;
      this.#base = base;
      this.#source = source;
      this.#blocked = true;
      this.#stop("signed-out");
      if (different && row) void this.#forget(revision);
      else if (row) this.#clearing = this.#save(revision, null).catch(() => {
        if (this.#revision === revision) this.#problem = "storage";
        return false;
      });
    }
    if (row && row.cleared !== this.#cleared) {
      this.#cleared = row.cleared;
      this.#client?.clear();
      this.#ctx.emit(copiesCleared, { at: this.#ctx.now() });
    }
    return revision;
  }

  #report(problem?: Problem) {
    this.#ctx.emit(diagnostic, { step: "project.request", level: problem === "failed" || problem === "rejected" ? "error" : "warning" });
  }

  #stop(problem: Problem, notify = true) {
    this.#life.abort();
    this.#life = new AbortController();
    this.#ctx.work.forget(retry);
    this.#client?.end();
    this.#client = undefined;
    this.#profile = null;
    this.#loading = undefined;
    this.#opening = undefined;
    this.#pending = undefined;
    this.#retry = undefined;
    this.#retryAt = null;
    this.#failures = 0;
    this.#problem = problem;
    if (notify) this.#ctx.emit(changed, { reset: true, problem });
  }

  #save(revision: number, value: string | null) {
    return this.#ctx.work.run({ lane: "now", keys: [this.#name] }, async () => {
      if (revision !== this.#sync()) return false;
      if (this.#ctx.has(secrets)) await this.#ctx.use(secrets).set(this.#name, value);
      return revision === this.#sync();
    });
  }
  #remember(revision: number) {
    return this.#ctx.work.run({ lane: "now", keys: [this.#name] }, async caller => {
      await caller.call(keepCopies, { revision });
    });
  }
  async #forget(revision: number) {
    const gone = await Promise.allSettled([this.#save(revision, null), this.#remember(revision)]);
    if (this.#revision === revision && gone.some(result => result.status === "rejected")) this.#problem = "storage";
  }
  #start(token: string, revision: number, viewer?: string): GitHub {
    const client: GitHub = new GitHub(this.#ctx, this.#ctx.use(net), token, async () => {
      if (client !== this.#client || revision !== this.#sync()) return;
      this.#blocked = true;
      this.#stop("rejected");
      this.#report("rejected");
      await this.#forget(revision);
    }, viewer, this.#base, () => this.#sync() === revision && client === this.#client);
    this.#client = client;
    return client;
  }

  async #ensure() {
    if (this.#client || !this.#profile || !this.#ctx.has(secrets)) return;
    const profile = this.#profile, revision = this.#revision;
    await (this.#loading ??= this.#restore(profile, revision).finally(() => { if (this.#revision === revision) this.#loading = undefined; }));
  }
  async #restore(profile: Profile, revision: number) {
    try {
      const raw = await this.#ctx.use(secrets).get(this.#name);
      if (this.#sync() !== revision || this.#profile !== profile || this.#client) return;
      const saved = raw ? JSON.parse(raw) : undefined;
      if (!saved || saved.revision !== revision || saved.base !== profile.base || saved.login !== profile.login ||
        saved.id !== profile.id || !validToken(saved.token)) {
        this.#profile = null;
        this.#problem = "signed-out";
        return;
      }
      const client = this.#start(saved.token, revision, profile.login);
      client.restore(this.#ctx.get(connection, this.key)?.copies ?? []);
    } catch {
      if (this.#revision === revision && !this.#ctx.signal.aborted) this.#problem = "storage";
    }
  }

  disconnect = async (caller: Speaker, press: Gesture | undefined): Promise<{ readonly revision: number }> => {
    if (!this.#ctx.me || caller.by.agent || caller.by.person !== this.#ctx.me)
      throw new Refusal("person-only", "Only the current person can change accounts.");
    const { out } = await caller.call(disconnectGitHub, {}, { press });
    if (this.#clearing) await this.#clearing;
    return out;
  };

  async prepareSignIn(id: number | undefined, eye: Eye) {
    const request = id && this.#signIns.get(id);
    if (!request || eye.by.agent || eye.by.person !== this.#ctx.me || this.identityGate().waiting) return;
    const found = await this.#lookup(this.#sync(), eye);
    if (found) request.found = found;
  }

  change: Entry["change"] = async (value, caller, press, base = defaultBase) => {
    if (!this.#ctx.me || caller.by.agent || caller.by.person !== this.#ctx.me)
      throw new Refusal("person-only", "Only the current person can change accounts.");
    if (value !== null && this.identityGate().waiting) return { problem: "denied" };
    const scope = this.base;
    if (value !== null && (!scope || scope !== normalizeBase(base))) return { problem: "denied" };
    const pending = this.#pending;
    const old = typeof value === "object" && value && "old" in value;
    if (old && !this.oldAvailable) return { problem: "missing" };
    if (value && typeof value === "object" && "accept" in value && (!pending || value.accept !== pending.ticket))
      return { problem: "denied" };
    const discover = value && typeof value === "object" && "discover" in value ? ++this.#attempt : undefined;
    const request: { found?: Candidate } = {};
    if (discover) this.#signIns.set(discover, request);
    let revision: number;
    try {
      const { out } = await caller.call(rotate, { ...old && { old: true }, ...discover && { discover } }, { press });
      revision = out.revision;
    } finally {
      if (discover) this.#signIns.delete(discover);
    }
    if (this.#sync() !== revision || this.#base !== scope) return { problem: "signed-out" };
    try {
      if (!await this.#clearing || !value || this.#base !== scope) return { problem: this.#problem };
      if (typeof value === "string") return await this.#verify({ method: "token", token: value.trim() }, revision);
      if ("accept" in value && pending) return await this.#connect(pending.candidate, pending.profile, revision);
      if ("old" in value) {
        const raw = await this.#ctx.use(oldSecret).get("orbit-projects-github-" + this.#ctx.me.toLowerCase());
        if (revision !== this.#sync() || this.#base !== scope) return { problem: "signed-out" };
        const token = previous(raw, scope);
        return token ? await this.#verify({ token, old: true, method: "token" }, revision) : { problem: "missing" };
      }
      return request.found ? await this.#verify(request.found, revision) : { problem: "signed-out" };
    } catch {
      if (revision === this.#revision && !this.#ctx.signal.aborted) this.#stop("storage");
      return { problem: "storage" };
    }
  };

  opened: Entry["opened"] = async () => {
    const revision = this.#sync();
    if (this.identityGate().waiting) return { problem: "denied" };
    if (!this.#ctx.me || !this.#base || !this.#ctx.has(net)) return { problem: "denied" };
    await this.#ensure();
    if (revision !== this.#sync()) return { problem: "signed-out" };
    if (this.#client && this.#profile) return { login: this.login };
    if (this.#blocked || this.#pending || this.#retry || this.#problem === "storage") return { problem: this.#problem };
    return this.#opening ??= this.#discover(revision).finally(() => { if (revision === this.#revision) this.#opening = undefined; });
  };

  async #discover(revision: number): Promise<Account> {
    const found = await this.#lookup(revision);
    return found ? this.#verify(found, revision) : { problem: "signed-out" };
  }

  async #lookup(revision: number, eye?: Eye): Promise<Candidate | undefined> {
    const signal = this.#life.signal;
    if (!this.#ctx.has(processes) || (this.#ctx.has(surroundings) && this.#ctx.use(surroundings).form !== "computer")) return;
    const user = this.#ctx.workspace.kind === "team" ? this.#ctx.me : "";
    const programs = this.#ctx.use(processes, eye);
    for (const method of toolsFor(this.#source, this.#base)) {
      const token = await probe(programs, this.#ctx.work, method, user, signal, ++this.#probeSerial);
      if (this.#sync() !== revision || signal.aborted) return;
      if (token) return { method, token };
    }
  }
  async #again() {
    const revision = this.#sync();
    const candidate = this.#retry;
    if (!candidate || this.identityGate().waiting || !this.#ctx.has(net) || !this.#ctx.use(net).online) return;
    this.#retry = undefined;
    this.#retryAt = null;
    this.#ctx.work.forget(retry);
    await this.#verify(candidate, revision);
  }

  async #verify(candidate: Candidate, revision: number): Promise<Account> {
    if (!validToken(candidate.token)) return { problem: "rejected" };
    const client = this.#start(candidate.token, revision), answer = await client.verify();
    if (revision !== this.#sync() || this.#client !== client) return { problem: "signed-out" };
    if ("problem" in answer) {
      client.end();
      this.#client = undefined;
      this.#problem = answer.problem;
      this.#report(answer.problem);
      if (["offline", "limited", "failed"].includes(answer.problem)) {
        const delay = Math.min(300_000, 15_000 * 2 ** this.#failures++);
        this.#retry = candidate;
        this.#retryAt = Math.floor(this.#ctx.now()) + delay;
        this.#ctx.work.after(delay, retry, () => this.#again());
      } else {
        this.#blocked = true;
        await this.#remember(revision);
      }
      this.#ctx.emit(changed, { reset: true, problem: answer.problem });
      return answer;
    }
    const profile: Profile = {
      base: this.#base, login: answer.login, id: answer.id, since: new Date(this.#ctx.now()).toISOString() as Moment,
      source: this.#source, method: candidate.method, temporary: candidate.method !== "token" || !this.#ctx.has(secrets),
    };
    if (candidate.old || (this.#ctx.workspace.kind === "team" && profile.login.toLowerCase() !== this.#ctx.me.toLowerCase())) {
      client.end();
      this.#client = undefined;
      this.#pending = { candidate, profile, ticket: revision };
      this.#ctx.emit(changed, { reset: true, problem: "denied" });
      return { problem: "denied", ticket: revision, name: profile.login };
    }
    return this.#connect(candidate, profile, revision);
  }

  async #connect(candidate: Candidate, profile: Profile, revision: number): Promise<Account> {
    const { login, base, id } = profile;
    if (!profile.temporary && !await this.#save(revision, JSON.stringify({ revision, base, login, id, token: candidate.token })))
      return { problem: "signed-out" };
    if (this.#sync() !== revision || this.#base !== base) return { problem: "signed-out" };
    if (!this.#client) this.#start(candidate.token, revision, login);
    this.#profile = profile;
    this.#blocked = false;
    this.#retryAt = null;
    this.#failures = 0;
    await this.#remember(revision);
    if (this.#sync() !== revision || this.#profile !== profile) return { problem: "signed-out" };
    this.#ctx.emit(changed, { reset: true });
    return { login };
  }

  find(repo: string, number: number) {
    this.#sync();
    if (!this.#profile) return;
    if (this.#client) return this.#client.find(repo, number);
    const prefix = repo.toLowerCase() + "#";
    const copy = this.#ctx.get(connection, this.key)?.copies?.findLast(entry => (entry.key === prefix + 0 || entry.key === prefix + number)
      && entry.answer.items.some(item => item.number === number));
    return copy?.answer.items.find(item => item.number === number);
  }

  matchStatus() {
    this.#sync();
    const expected = this.#ctx.workspace.kind === "team" && this.#ctx.me ? this.#ctx.me : null;
    const connected = this.info?.login ?? null;
    const pending = this.#pending?.profile.login ?? null;
    const matched = expected === null
      ? !!connected
      : !!connected && connected.toLowerCase() === expected.toLowerCase();
    const alternate = expected !== null && !!connected && connected.toLowerCase() !== expected.toLowerCase();
    return { expected, connected, pending, matched, alternate };
  }

  async retryStatus(now = false) {
    this.#sync();
    if (now && this.#retry && !this.identityGate().waiting) {
      await this.#again();
    }
    const waiting = this.identityGate().waiting;
    const status = retryStatusOf(!!this.info, waiting, !!this.#pending, !!this.#retry, this.#problem);
    const until = this.#client?.retryUntil();
    const retryAt = this.#retryAt ?? (until !== undefined && until !== null ? Math.floor(until) : null);
    return {
      status,
      retryAt,
      attempts: this.#failures,
      guidance: guidanceFor(status, retryAt),
    };
  }

  memberScope() {
    this.#sync();
    const row = this.#ctx.get(connection, this.key);
    return {
      isolated: this.#ctx.workspace.kind === "team",
      storageKey: this.key,
      connected: !!this.info,
      copyCount: this.#client ? this.#client.copies.length : (row?.copies?.length ?? 0),
    };
  }

  consumers(): GitHubConsumers {
    return {
      account: () => this.info,
      ready: () => !this.identityGate().waiting && !!this.info,
      fetchCard: async (path, signal) => {
        if (this.identityGate().waiting) return { ok: false, problem: "denied" };
        const revision = this.#sync();
        await this.#ensure();
        const client = this.#client;
        if (revision !== this.#sync() || !client || !this.login) return { ok: false, problem: this.#problem };
        return client.consumerGet(path, signal);
      },
      remoteHead: async (repo, branch, signal) => {
        if (this.identityGate().waiting) return { problem: "denied" };
        const revision = this.#sync();
        await this.#ensure();
        const client = this.#client;
        if (revision !== this.#sync() || !client || !this.login) return { problem: this.#problem };
        return client.remoteHead(repo, branch, signal);
      },
      watch: listener => {
        this.#watchers.add(listener);
        return () => { this.#watchers.delete(listener); };
      },
    };
  }

  async refreshAfterAct(repo: string, number?: number): Promise<void> {
    const point = { repository: repo, ...(number ? { number } : {}), reset: false };
    try {
      if (this.login && this.#client && this.#ctx.has(net)) {
        const answer = await this.read(repo, number, "refresh");
        if (answer.source === "live") return;
      }
    } catch {}
    if (!this.#ctx.signal.aborted) this.#ctx.emit(changed, point);
  }
  async read(repo: string, number?: number, mode?: Mode) {
    const revision = this.#sync();
    if (this.identityGate().waiting) return empty("denied");
    await this.#ensure();
    const client = this.#client;
    if (revision !== this.#sync() || !client || !this.login) return empty(this.#problem);
    const answer = await client.read(repo, number, mode);
    const withdrawn = answer.source === "none" && answer.problem && ["denied", "missing", "gone", "moved"].includes(answer.problem);
    if (revision === this.#sync() && (answer.source === "live" || withdrawn)) await this.#remember(revision);
    if (revision !== this.#sync() || client !== this.#client) return empty(this.#problem);
    if (answer.problem || answer.partial) this.#report(answer.problem);
    const point = { repository: repo, ...(number && { number }) };
    if (answer.source === "live") this.#ctx.emit(changed, { ...point, reset: false });
    else if (withdrawn && answer.problem)
      this.#ctx.emit(changed, { ...point, reset: true, problem: answer.problem });
    return answer;
  }
}
