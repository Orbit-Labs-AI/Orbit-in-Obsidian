import { checkAccount, type Keys } from "../../contracts/auth.ts";
import type { HostRefusalReason, LastBody, ModelAnswer, ModelApi, ModelDoor, ModelWanted, WorkerModelSend, WorkerStreamReply } from "../../contracts/door.ts";
import { choices, consents, exchanges, payers, reserveRequest, servers, settleRequest, type Blocked, type Spent, type Terms } from "../../contracts/model.ts";
import { net, type NetAnswer } from "../../contracts/services.ts";
import { digest, leaving, Refusal, same, type Context, type Eye, type Look, type Of, type Rec, type Speaker, type Tx } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { isHostRefusalReason } from "../../shared/model/exchange.ts";
import { belongsTo, ownerId } from "../../shared/model/profiles.ts";
import { mostBytes, outgoing } from "../../shared/model/routes.ts";
import { isOwn } from "../../shared/model/server.ts";
import { monthLimitApplies } from "./consent.ts";
import { Flow } from "./flow.ts";
import type { Plan, Wanted } from "./selection.ts";

const MOST_ANSWER_BYTES = 64_000_000, TURNS = 20;
const utf8 = new TextEncoder();
const wholeCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** What this module's own makers send besides the worker's requests: the door is the same for both. */
export interface ModelSend extends Omit<WorkerModelSend, "api"> { readonly api: ModelApi }
export interface OwnAnswer extends ModelAnswer { take(event: ModelSend | Exclude<Parameters<ModelAnswer["take"]>[0], WorkerModelSend>, last?: LastBody): void }
export interface OwnDoor extends ModelDoor { open(answer: Parameters<ModelDoor["open"]>[0]): Promise<OwnAnswer> }

export interface Standing { readonly terms: Terms | null; readonly plan: Plan | null; readonly blocked: Blocked | null }
export interface Rules<Known> {
  /** Reaches the keychain, once `auth` has given it. */
  keys(): Keys | undefined;
  known(wanted: Wanted, signal?: AbortSignal): Promise<Known>;
  choiceRow(look: Look, work: Terms["work"]): Rec<typeof choices> | undefined;
  stands(look: Look, known: Known, wanted: Wanted & { readonly seal?: string | undefined }): Standing;
}
type Settlement = Of<typeof settleRequest.input>;

const reasons: Readonly<Record<string, HostRefusalReason>> = {
  "accounts-off": "no-account", "accounts-unreadable": "no-account", "account-gone": "no-account",
  "account-missing": "no-key", "account-unchecked": "not-checked", "account-refused": "key-refused",
  "model-gone": "gone", "no-level": "level", "unsupported-thinking-level": "level",
  "not-on-phone": "not-on-phone", "image-attachment-unsupported": "pictures", "too-many-images-per-message": "pictures", "too-many-images-per-request": "pictures",
  "request-bytes-exceeded": "too-large", "hard-output-limit-unsupported": "longest", "output-token-limit-exceeded": "longest",
  "usage-off": "month-limit", off: "net-off",
};
const reasonOf = (code: string): HostRefusalReason => isHostRefusalReason(code) ? code : reasons[code] ?? "broken";
const keyReasons: Readonly<Record<string, HostRefusalReason>> = {
  gone: "no-account", leaving: "no-account", changed: "changed", elsewhere: "changed", "no-keychain": "no-keychain",
  refused: "key-refused", "turned-away": "key-refused", missing: "no-key", keychain: "no-key", "not-kept": "no-key",
};

const refusedWith: Readonly<Record<number, HostRefusalReason>> = {
  400: "refused", 401: "key-refused", 402: "payment", 403: "denied", 404: "gone", 413: "too-large", 422: "refused", 429: "rate-limit",
};
const doubtsKey = new Set([400, 401, 403]);

async function invalidKey(out: NetAnswer["out"]): Promise<boolean> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "", size = 0;
  try {
    for await (const part of out) {
      size += part.byteLength;
      if (size > 64_000) return false;
      body += decoder.decode(part, { stream: true });
    }
    const details: unknown = JSON.parse(body + decoder.decode())?.error?.details;
    return Array.isArray(details) && details.some(detail => detail?.reason === "API_KEY_INVALID");
  } catch { return false; }
}

const ended = (reason: HostRefusalReason) => new Refusal(reason, { zh: "对模型的请求已经结束。", en: "The request to the model has ended." });
function stoppedWhen<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => undefined);
    return Promise.reject(ended("stopped"));
  }
  const watched = AbortSignal.any([signal]);
  return new Promise<T>((resolve, reject) => {
    watched.onabort = () => { watched.onabort = null; reject(ended("stopped")); };
    work.then(value => { watched.onabort = null; resolve(value); }, error => { watched.onabort = null; reject(error); });
  });
}
/** What a request rests on has changed since it was read. */
const again = ended("changed");
type Owned = ReturnType<typeof belongsTo>;
const anyRow: Owned = () => true;

const unsentOfAnother = (row: Pick<Rec<typeof exchanges>, "counted" | "pending">, session?: string) =>
  session !== undefined && !row.counted && !!row.pending && row.pending !== session;

export const monthOf = (now: number): string => localDay(now).slice(0, 7);
const sentIn = (look: Look, now: number, session?: string, mine: Owned = anyRow) =>
  [...look.all(exchanges)].filter(row => mine(row) && row.day.startsWith(monthOf(now)) && !unsentOfAnother(row, session));
export const usedIn = (look: Look, now: number, session?: string, mine: Owned = anyRow): number => sentIn(look, now, session, mine).reduce((sum, { cost }) => sum + cost, 0);

type Use = Omit<Spent, "name" | "label">;
export function spentIn(look: Look, now: number, session?: string, mine: Owned = anyRow): readonly Use[] {
  const all = new Map<string, Use>();
  for (const { account, model, counted, cost, written, ...row } of sentIn(look, now, session, mine)) {
    const read = row.read + row.reread + row.cacheWrite, key = JSON.stringify([model, account]);
    if (counted && !read && !written) continue;
    const had = all.get(key) ?? { model, account, requests: 0, read: 0, written: 0, cost: 0, atMost: 0 };
    all.set(key, { model, account, requests: had.requests + 1, read: had.read + read, written: had.written + written, cost: had.cost + cost, atMost: had.atMost + (counted ? 0 : 1) });
  }
  return [...all.values()].sort((a, b) => b.cost - a.cost || a.model.localeCompare(b.model));
}
export function isUsedUp(look: Look, account: string, mine: Owned = anyRow): boolean {
  let last: Rec<typeof exchanges> | undefined;
  for (const row of look.all(exchanges)) if (mine(row) && row.account === account && (row.$?.made.n ?? 0) >= (last?.$?.made.n ?? 0)) last = row;
  return last?.refused === "used-up";
}
function leftOf(look: Look, request: string, { answer }: Terms, session?: string, mine: Owned = anyRow): number {
  if (answer === null) return Infinity;
  let left = answer;
  for (const row of look.all(exchanges)) if (mine(row) && row.request === request && !unsentOfAnother(row, session)) left -= row.written;
  return left;
}

export function doorOf<Known>(context: Context, { keys: ring, known, stands, choiceRow }: Rules<Known>) {
  const mine = belongsTo(context), owner = digest(JSON.stringify([context.device, ownerId(context)]));
  const keyOf = (request: string, exchange: string) => `exchange:${digest(JSON.stringify([owner, request, exchange]))}` as const;
  const session = crypto.randomUUID(), active = new Set<ModelAnswer>();
  let draining = 0;
  const accounting = { keys: ["reserve"], lane: "now", from: context.own } as const;
  let settling: Settlement | undefined;
  const record = async (caller: Speaker, input: Settlement) => {
    settling = input;
    try { await caller.call(settleRequest, input); }
    finally { settling = undefined; }
  };
  if ([...context.all(exchanges)].some(row => mine(row) && unsentOfAnother(row, session))) {
    void context.work.run(accounting, async caller => {
      for (const row of [...context.all(exchanges)]) {
        if (mine(row) && unsentOfAnother(row, session)) await record(caller, { row: row.key, used: null });
      }
    }).catch(() => undefined);
  }
  context.hear(leaving, async (_value, caller) => {
    draining++;
    try {
      const open = [...active];
      if (!open.length) return;
      const done = Promise.allSettled(open.map(answer => answer.close()));
      if (caller.signal.aborted) return;
      const stop = new AbortController(), raced = AbortSignal.any([caller.signal, stop.signal]);
      try {
        await Promise.race([done, new Promise<void>(resolve => { raced.onabort = () => resolve(); })]);
      } finally {
        raced.onabort = null;
        stop.abort();
      }
    } finally {
      draining--;
    }
  });

  const allowed = ({ terms, plan, blocked }: Standing): { readonly terms: Terms; readonly plan: Plan } => {
    if (blocked) throw new Refusal(blocked.why === "unsupported-provider" ? blocked.why : reasonOf(blocked.why), blocked.says);
    return { terms: terms!, plan: plan! };
  };
  const find = async (wanted: Wanted & { readonly seal?: string }, signal: AbortSignal) => {
    const all = await stoppedWhen(known(wanted, signal), signal);
    if (signal.aborted) throw ended("stopped");
    return { all, ...allowed(stands(context, all, wanted)) };
  };
  /** The most that this request may write and cost, as things stand in `look`. */
  const permit = (look: Look, all: Known, { request, bytes, asked, ...wanted }: Omit<Of<typeof reserveRequest.input>, "exchange">) => {
    const { refuses } = reserveRequest, { terms, plan: { model: { maxTokens, contextWindow } } } = allowed(stands(look, all, wanted)), { dearest, month } = terms;
    const longest = asked && Math.min(asked, leftOf(look, request, terms, session, mine), maxTokens);
    if (asked && longest < 1) throw new Refusal("answer-full", refuses["answer-full"]);
    const read = terms.work === "vectors" && terms.provider === "google" ? bytes : Math.min(bytes, contextWindow);
    const cost = Math.ceil(read * dearest.read + longest * dearest.written);
    if (monthLimitApplies(terms) && month.used! + cost > month.limit * 1_000_000) throw new Refusal("month-limit", refuses["month-limit"]);
    return { terms, read, longest, cost };
  };
  /** Everything as it stands at this moment, except for what one exchange has reserved for itself. */
  const without = (own: string): Look => ({ ...context, all: of => of === exchanges ? [...context.all(exchanges)].filter(({ key }) => key !== own) as never : context.all(of) });

  const door: OwnDoor = {
    chosen() {
      const row = choiceRow(context, "answers");
      return row?.model ? { model: row.model, level: row.level } : null;
    },
    async terms({ work, model, level }: ModelWanted, signal) {
      return (await find({ work, model, level }, signal)).terms;
    },

    async open({ request, seal, work, model, level, signal, reply, pictures }): Promise<OwnAnswer> {
      if (draining > 0) throw ended("stopped");
      const until = AbortSignal.any([signal, context.signal]);
      const { all, terms, plan } = await find({ work, model, level, seal }, until), { payer, route: format, model: { id, api, maxTokens } } = plan;
      if (draining > 0) throw ended("stopped");
      if (pictures) allowed(stands(context, all, { model, level, pictures }));
      if (leftOf(context, request, terms, session, mine) < 1) throw new Refusal("answer-full", reserveRequest.refuses["answer-full"]);
      const server = isOwn(terms.provider) ? context.get(servers, terms.provider) : undefined;
      if (isOwn(terms.provider) && (!server || !mine(server))) throw ended("gone");
      const modelServer = server && {
        id: server.key, revision: server.revision, ...(payer.method !== "none" && { account: payer.account }),
        consent: { model: terms.model, work: terms.work, notice: terms.notice },
      };
      const wanted = { work: terms.work, model: terms.model, ...(terms.level !== null && { level: terms.level }), seal };
      const longest = Math.min(terms.answer ?? Infinity, maxTokens);
      const route = { handle: `handle:${digest(JSON.stringify([request, seal]))}`, model: terms.model, level: terms.level, longest, method: payer.method, ...(isOwn(terms.provider) && { own: { window: terms.window } }) };
      /** A server without a key of its own is asked without one. For all others `auth` gives the key, only for this address and only while the account stands. */
      const signedIn = (send: Parameters<Keys["use"]>[1], signal: AbortSignal): Promise<unknown> => {
        if (payer.method === "none") return send({}, signal);
        const keys = ring();
        if (!keys) throw ended("no-keychain");
        return keys.use({ account: payer.account, revision: payer.revision, address: terms.destination }, send, signal);
      };
      const flows = new Map<string, Flow>(), open = new Set<Promise<void>>(), counts = new Set<Promise<void>>();
      let closed = false, closing: Promise<void> | undefined;

      const count = (exchange: string, used: Settlement["used"], refused?: "used-up") => {
        const done = context.work.run(accounting, caller => record(caller, { request, exchange, used, ...(refused && { refused }) })).catch(() => undefined);
        counts.add(done);
        void done.finally(() => counts.delete(done));
        return done;
      };

      const send = async ({ exchangeId, bytes, ...event }: ModelSend, flow: Flow, last: LastBody | undefined) => {
        const scope = AbortSignal.any([until, flow.stop.signal]);
        const say = (message: WorkerStreamReply) => { if (!flow.silent) reply(message); };
        const cuts: (() => void)[] = [];
        let asksKey = false, reserved = false, left = false;
        try {
          const body = event.handle === route.handle && event.model === route.model && event.api === api ? outgoing(format, event.body, id) : null;
          if (!last || !body || /server-side-fallback/i.test(event.headers["anthropic-beta"] ?? "")) throw ended("not-allowed");
          if (bytes > mostBytes(plan.model)) throw ended("too-large");
          asksKey = payer.method !== "none";
          await signedIn(async (signIn, live) => {
            asksKey = false;
            try {
              const web = context.use(net);
              live.throwIfAborted();
              const { longest } = await context.work.run({ keys: ["reserve"], lane: "now" }, async caller => {
                live.throwIfAborted();
                return (await caller.call(reserveRequest, { ...wanted, request, exchange: exchangeId, bytes, asked: body.asked })).out;
              });
              reserved = true;
              if (longest < body.least) throw ended("answer-full");
              cuts.push(context.live(consents, { where: one => mine(one) && one.account === terms.account && one.model === terms.model && (one.work ?? "answers") === terms.work }, rows => {
                if (!rows.some(one => one.notice === terms.notice)) flow.stop.abort(ended("consent"));
              }));
              if (terms.work !== "answers") {
                if (payer.method !== "none") cuts.push(context.live(payers, { where: one => mine(one) && one.provider === terms.provider }, rows => {
                  if (!rows.some(one => one.account === terms.account)) flow.stop.abort(ended("changed"));
                }));
                const key = choiceRow(context, terms.work)?.key;
                cuts.push(context.live(choices, { where: one => mine(one) && one.key === key }, rows => {
                  if (!rows.some(one => one.model === terms.model)) flow.stop.abort(ended("changed"));
                }));
              }
              if (isOwn(terms.provider)) cuts.push(context.live(servers, { where: one => mine(one) && one.key === terms.provider }, rows => {
                if (!rows.some(one => one.revision === server?.revision && terms.destination.startsWith(`${one.address}/`))) flow.stop.abort(ended("gone"));
              }));
              const headers = Object.fromEntries(format.headers.flatMap(name => event.headers[name] === undefined ? [] : [[name, event.headers[name]]]));
              await context.work.run(accounting, async caller => {
                live.throwIfAborted();
                await record(caller, { request, exchange: exchangeId, sending: true, used: null });
              });
              const others = without(keyOf(request, exchangeId)), answers = format.whole ? "application/json" : "text/event-stream";
              /** Nothing is waited for between this decision and the network, so it looks at everything itself: a notification could come too late. */
              const decide = (words: Awaited<ReturnType<LastBody>>): string => {
                const { longest: most } = permit(others, all, { ...wanted, request, bytes, asked: longest }), text = words();
                if (text === null) throw again;
                const final = utf8.encode(text).byteLength <= bytes && outgoing(format, text, id);
                if (!final) throw ended("changed");
                left = true;
                return final.within(most);
              };
              let answer: NetAnswer | undefined;
              for (let turn = 1; !answer; turn++) {
                const words = await last();
                let kept: unknown;
                answer = await web.open({
                  url: terms.destination + format.query, method: "POST", most: MOST_ANSWER_BYTES, why: reserveRequest.id, ...(modelServer && { modelServer }),
                  headers: { "content-type": "application/json", accept: answers, ...headers, ...signIn },
                  body: () => { try { return decide(words); } catch (error) { throw kept = error; } },
                }, live).catch((error: unknown) => {
                  if (kept === again && turn < TURNS) return undefined;
                  if (kept) throw kept;
                  left &&= (error as { readonly sent?: unknown }).sent !== false;
                  throw ended(left ? "broken" : error instanceof Refusal && error.code === "off" ? "net-off" : web.online ? "unreachable" : "offline");
                });
              }
              const type = answer.headers["content-type"] ?? "", refused = refusedWith[answer.status];
              if (refused) {
                left = false;
                if (payer.method !== "none" && doubtsKey.has(answer.status)) context.work.once(`check:${payer.account}`, "now", async caller => { await caller.call(checkAccount, { account: payer.account }); });
                if (answer.status === 400 && terms.provider === "google" && await invalidKey(answer.out)) throw ended("key-refused");
                throw ended(refused);
              }
              if (answer.status >= 500 && answer.status < 600) throw ended("service");
              if (answer.status !== 200 || !type.startsWith(answers)) throw ended("broken");
              say({ kind: "status", exchangeId, status: 200, contentType: type });
              await flow.carry(exchangeId, answer.out, say, live).catch(() => { throw ended("stream-cut"); });
            } catch (error) {
              throw live.aborted && live.reason instanceof Refusal ? live.reason : error;
            }
          }, scope);
        } catch (error) {
          const said = error instanceof Refusal ? error.code : "broken";
          if (reserved && !left) await count(exchangeId, null, said === "used-up" || said === "payment" || said === "rate-limit" ? "used-up" : undefined);
          const reason = until.aborted || closed ? "stopped" : asksKey ? keyReasons[said] ?? "not-checked" : reasonOf(said);
          say({ kind: "no", exchangeId, reason });
        } finally {
          for (const cut of cuts) cut();
          flow.stop.abort();
        }
      };

      const answer: OwnAnswer = {
        route,
        take(event, last) {
          const flow = flows.get(event.exchangeId);
          switch (event.kind) {
            case "send": {
              if (closed || draining > 0 || flow) return;
              const next = new Flow(), done = send(event, next, last);
              flows.set(event.exchangeId, next);
              open.add(done);
              done.then(() => open.delete(done), () => undefined);
              return;
            }
            case "read": return flow?.read(event.bytes);
            case "abort":
              if (flow) flow.silent = true;
              return flow?.stop.abort();
            case "used": {
              const { usage, evidence } = event;
              if (!flow?.whole || usage.status !== "known" || !evidence.streamComplete) return;
              const { read, reread, cacheWrite, written, thinking, costMicrodollars: cost } = usage;
              if (![read, reread, cacheWrite, written, thinking].every(wholeCount) || read + reread + cacheWrite < 1 || written < (format.whole ? 0 : 1) || thinking > written || (cost !== null && !wholeCount(cost))) return;
              count(event.exchangeId, { read, reread, cacheWrite, written, cost });
            }
          }
        },
        close() {
          closed = true;
          for (const flow of flows.values()) flow.stop.abort();
          return closing ??= (async () => {
            await Promise.allSettled(open);
            await Promise.allSettled(counts);
            await Promise.all([...open, ...counts]);
          })().finally(() => { active.delete(answer); });
        },
      };
      active.add(answer);
      return answer;
    },
  };

  return {
    door,
    used: (look: Look) => usedIn(look, context.now(), session, mine),
    spent: (look: Look) => ({ month: monthOf(context.now()), lines: spentIn(look, context.now(), session, mine) }),
    reserve: {
      look: (input: Wanted, eye: Eye) => known(input, eye.signal),
      do(tx: Tx, { exchange, ...asks }: Of<typeof reserveRequest.input>, all: Known) {
        const { refuses } = reserveRequest, { request } = asks, key = keyOf(request, exchange);
        if (tx.by.agent) throw new Refusal("not-allowed", refuses["not-allowed"]);
        if (tx.get(exchanges, key)) throw new Refusal("stopped", refuses.stopped);
        const { terms: { account, model }, read, longest, cost } = permit(tx, all, asks);
        tx.create(exchanges, { request, account, day: localDay(context.now()), model, read, reread: 0, cacheWrite: 0, written: longest, cost, counted: false, pending: session }, { key });
        return { longest };
      },
    },
    settle(tx: Tx, input: Settlement): void {
      if (tx.by !== context.own.by || !same(input, settling)) throw new Refusal("not-allowed", settleRequest.refuses["not-allowed"]);
      const { request, exchange, row: target, sending, used, refused } = input;
      if (sending) {
        const key = request && exchange ? keyOf(request, exchange) : undefined, found = key ? tx.get(exchanges, key) : undefined;
        if (!key || !found || !mine(found) || found.counted || found.pending !== session) throw new Refusal("stopped", reserveRequest.refuses.stopped);
        tx.change(exchanges, key, { pending: null });
        return;
      }
      const key = target ?? (request && exchange ? keyOf(request, exchange) : undefined);
      if (!key) return;
      const found = tx.get(exchanges, key);
      if (!found || !mine(found) || found.counted) return;
      if (target) {
        if (used !== null || !unsentOfAnother(found, session)) return;
        tx.change(exchanges, key, { read: 0, reread: 0, cacheWrite: 0, written: 0, cost: 0, counted: true, pending: null });
        return;
      }
      if (used && (used.written < 1 && found.written > 0 || used.read + used.reread + used.cacheWrite < 1 || (found.cost > 0 && used.cost === null))) return;
      const { cost, ...tokens } = used ?? { read: 0, reread: 0, cacheWrite: 0, written: 0, cost: 0 };
      tx.change(exchanges, key, { ...tokens, cost: cost ?? found.cost, counted: true, pending: null, ...(refused && { refused }) });
    },
  };
}
