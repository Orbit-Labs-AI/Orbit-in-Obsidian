import {
  asks, canonical, type Ask, type Handle, type Offer, type Outcome, type RequestKey, type Requests, type Send, type Sending, type Stopped, type TermsShown, type Unasked, type Unfinished,
} from "../../contracts/mention.ts";
import type { Gesture } from "../../kernel/index.ts";
import { runsOf, termsKey } from "./offers.ts";
import { gone, sourceOf, standing, type Evidence, type Kept } from "./sendings.ts";

const DAYS = 7, NEVER = new AbortController().signal;

export interface Around extends Requests, Evidence {
  shares(ask: Ask): boolean;
  terms(): TermsShown;
  isShown(ask: Ask, offer: Offer, terms: TermsShown): boolean;
  outside(tool: string): string | null | undefined;
  stands(handle: Handle): boolean;
  watch(about: readonly Handle[], changed: () => void, signal: AbortSignal): void;
  question(shown: Shown, signal: AbortSignal): Promise<boolean>;
}

export type Terms = Offer & {
  readonly person: string;
  readonly agent: string;
  readonly tools: readonly { readonly tool: string; readonly to: string }[];
}

export interface Shown {
  readonly requestId: string;
  readonly publish?: NonNullable<Send["publish"]>["as"];
  readonly content: string;
  readonly asks: readonly Ask[];
  readonly terms: readonly Terms[];
}

export interface Review {
  confirm(shown: Shown, signal: AbortSignal): Promise<Gesture | undefined>;
  paying<T>(key: string, press: Gesture | undefined, work: () => Promise<T>, local?: Gesture): Promise<T>;
}

interface Agreement {
  readonly shown: Shown;
  readonly seals: readonly string[];
  readonly skipped: readonly Unasked[];
  readonly approved?: { readonly by: Review; readonly press: Gesture };
}
type Answer = "yes" | "no" | "closed" | "changed";

const toolsOf = (ask: Ask, around: Around): Terms["tools"] => ask.about.flatMap(({ on }) => {
  const to = on.to === "tool" ? around.outside(on.tool) : null;
  return on.to === "tool" && to != null ? [{ tool: on.tool, to }] : [];
});

const needsYes = ({ asks: [first], terms }: Shown): boolean => terms.some(({ person, tools }) => person !== first!.asker || tools.length > 0);

async function waiting<T>(signal: AbortSignal, start: (over: AbortSignal, stop: (why: T) => void) => Promise<T>): Promise<T | "closed"> {
  if (signal.aborted) return "closed";
  const over = new AbortController(), ended = AbortSignal.any([signal, over.signal]);
  try { return await new Promise<T | "closed">((resolve, reject) => { ended.onabort = () => resolve("closed"); start(over.signal, resolve).then(resolve, reject); }); }
  finally { ended.onabort = null; over.abort(); }
}

function requestsFor(from: Send): Ask[] {
  if (!from.publish) return asks(from);
  const here = from.to.filter(who => !who.wish?.at), there = from.to.filter(who => who.wish?.at);
  const about: [Handle, ...Handle[]] = [{ on: { to: "item", item: from.source! }, why: "here", seen: null, words: null }];
  if (from.publish.as === "comment") about.push({ on: { to: "file", file: from.publish.file }, why: "here", seen: null, words: null });
  return [...asks({ ...from, to: here }), ...asks({ ...from, to: there, names: [], about, answer: "reply" })];
}

export class Asking {
  readonly #around: Around;
  readonly #kept: Kept;
  readonly #leaving = new Set<string>();
  readonly #accepted = new Set<RequestKey>();
  readonly #hindrance = new Map<string, Unasked | Stopped>();
  constructor(around: Around, kept: Kept) { this.#around = around; this.#kept = kept; }

  terms(): TermsShown { return this.#around.terms(); }

  send(from: Send, review?: Review): Promise<Outcome | Stopped> {
    return this.#alone<Outcome>(from.key, async () => {
      const { key, source, at, signal = NEVER } = from;
      if (signal.aborted) return { stopped: "closed" };
      if (from.publish && (!review || !from.press || !source || !from.words.trim() || !from.to.some(who => who.wish?.at))) return { stopped: "not-shared" };
      const had = this.#stored(key), is = had && this.#standing(had);
      if (typeof is === "object") return is;
      if (had && sourceOf(had) !== source) return { stopped: "changed" };
      if (had && is !== "draft") return this.#retry(had, from.terms, signal, review);
      if (from.dropped.length) return { stopped: "dropped", dropped: from.dropped };
      const [first, ...rest] = from.words.trim() || from.about.some(({ words }) => words?.trim()) ? requestsFor(from) : [];
      if (from.publish && first && (rest.length > 1 || rest[0] && !!rest[0].wish.at === !!first.wish.at)) {
        return { stopped: "unusable", says: {
          en: "Choose one colleague’s agent at a time. You can also ask one local agent in the same paragraph.",
          zh: "每次请选择一位同事的一个 Agent。在同一段中还可以同时请求一个本机 Agent。",
        } };
      }
      const already = (): Stopped | null => { const why = gone({ asks: first ? [first, ...rest] : [], source }, this.#around); return why && { stopped: why }; };
      let stop = already();
      if (stop) return stop;
      if (!first) {
        if (had) await this.#settle(had);
        if (signal.aborted) return { stopped: "closed" };
        await from.leave();
        return { asked: [], open: [] };
      }
      const sending: Sending = { key, asks: [first, ...rest], source, at, until: new Date(Date.parse(at) + DAYS * 86_400_000).toISOString() };
      const agreed = await this.#agree(sending, sending.asks, true, from.terms, signal, review, from.publish?.as);
      if ("stopped" in agreed) return agreed;
      if ((stop = already())) return stop;
      if (had) await this.#settle(had);
      if (signal.aborted) return { stopped: "closed" };
      await this.#kept.store(sending);
      const after = this.#standing(sending);
      if (typeof after === "object") return after;
      const closedBeforeLeave = signal.aborted;
      if (!closedBeforeLeave) await from.leave();
      if (signal.aborted) {
        if (source === null || (closedBeforeLeave && after === "draft")) {
          const stopped = await this.#discard(key);
          if (stopped) return stopped;
        }
        return { stopped: "closed" };
      }
      return this.#dispatch(sending, agreed, from.publish ? from.press : undefined);
    });
  }

  again(key: string, terms: TermsShown, signal: AbortSignal = NEVER, review?: Review): Promise<Outcome | Stopped> {
    return this.#alone<Outcome>(key, async () => {
      if (signal.aborted) return { stopped: "closed" };
      const had = this.#stored(key), is = had && this.#standing(had);
      if (!had || !is) return { stopped: "sent" };
      return typeof is === "object" ? is : is === "draft" ? { stopped: "not-sent" } : this.#retry(had, terms, signal, review);
    });
  }

  discard(key: string): Promise<Stopped | null> {
    return this.#alone<null>(key, () => this.#discard(key));
  }

  async #discard(key: string): Promise<Stopped | null> {
    const had = this.#stored(key), is = had && this.#standing(had);
    if (!had || !is) return null;
    if (typeof is === "object") return is;
    if (is === "committed") {
      for (const { request } of had.asks) {
        if (this.#around.me() !== had.asks[0].asker) return { stopped: "other-person" };
        if (this.#unasked(request)) await this.#around.stop(request);
      }
      const done = this.#standing(had);
      if (done !== "finished") return typeof done === "object" ? done : { stopped: "unsure" };
    }
    await this.#settle(had);
    return null;
  }

  async unfinished(): Promise<readonly Unfinished[]> {
    const found: Unfinished[] = [];
    for (const { key } of this.#kept.sendings()) {
      const live = () => { const one = this.#leaving.has(key) ? undefined : this.#stored(key); return one && one.asks[0].asker === this.#around.me() ? { one, is: standing(one, this.#around) } : null; };
      let at = live();
      if (at && (at.is === "draft" || at.is === "finished")) at = await this.#clear(at.one) ? null : live();
      if (!at || at.is === "hidden" || at.is === "draft" || at.is === "finished") continue;
      const open = at.is === "committed" ? this.#open(at.one) : [];
      if (open.length || at.is === "unsure") found.push({ sending: at.one, open, why: this.#hindrance.get(key) ?? null });
    }
    return found;
  }

  async #alone<T>(key: string, work: () => Promise<T | Stopped>): Promise<T | Stopped> {
    if (this.#leaving.has(key)) return { stopped: "leaving" };
    this.#leaving.add(key);
    try {
      const out = await work(), result = out as Outcome | Stopped | null, why = result && ("open" in result ? result.open[0] : result);
      if (why && this.#stored(key)) this.#hindrance.set(key, why); else this.#hindrance.delete(key);
      return out;
    } finally { this.#leaving.delete(key); }
  }

  async #settle(sending: Sending): Promise<void> {
    await this.#kept.settle(sending.key);
    for (const { request } of sending.asks) this.#accepted.delete(request);
  }
  async #clear(sending: Sending): Promise<boolean> { try { await this.#settle(sending); return true; } catch { return false; } }
  #stored(key: string): Sending | undefined { return this.#kept.sendings().find(one => one.key === key); }
  #unasked(request: RequestKey): boolean { return !this.#accepted.has(request) && this.#around.known(request) === "never"; }
  #open(sending: Sending): readonly Ask[] { return sending.asks.filter(({ request }) => this.#unasked(request)); }
  #standing(sending: Sending): Stopped | "draft" | "committed" | "finished" {
    if (this.#around.me() !== sending.asks[0].asker) return { stopped: "other-person" };
    const is = standing(sending, this.#around);
    if (is === "hidden") return { stopped: "changed" };
    return is === "unsure" ? { stopped: is } : is;
  }

  async #retry(had: Sending, terms: TermsShown, signal: AbortSignal, review?: Review): Promise<Outcome | Stopped> {
    const open = this.#open(had);
    if (!open.length) return { stopped: "sent" };
    const agreed = await this.#agree(had, open, false, terms, signal, review);
    return "stopped" in agreed ? agreed : signal.aborted ? { stopped: "closed" } : this.#dispatch(had, agreed);
  }

  #dispatch(sending: Sending, agreement: Agreement, local?: Gesture): Promise<Outcome> {
    const { approved } = agreement, send = () => this.#deliver(sending, agreement);
    // Each gesture is single-use: Ask covers the local run, Send covers the shared request.
    return approved ? approved.by.paying(sending.key, approved.press, send, local) : send();
  }

  async #deliver(sending: Sending, { shown, seals, skipped }: Agreement): Promise<Outcome> {
    const asked: RequestKey[] = [], open = [...skipped];
    for (const [i, ask] of shown.asks.entries()) {
      const known = this.#around.known(ask.request);
      if (known === "here") continue;
      const why = known === "unsure" ? known : this.#hindered(sending, ask, shown.terms[i]!);
      if (why) { open.push({ ask, why }); continue; }
      try {
        const refused = await this.#around.create({ ask, until: sending.until }, seals[i]!);
        if (refused === null) {
          asked.push(ask.request);
          this.#accepted.add(ask.request);
        } else open.push(typeof refused === "object" ? { ask, why: refused.cannot, says: refused.says } : { ask, why: refused === "plan-changed" ? "changed" : refused });
      } catch (cause) { open.push({ ask, why: "unsure", cause }); }
    }
    if (this.#stored(sending.key) && standing(sending, this.#around) === "finished") await this.#clear(sending);
    return { asked, open };
  }

  #hindered(sending: Sending, ask: Ask, terms: Terms): string | null {
    const around = this.#around, source = sourceOf(sending), made = source === null ? "here" : around.made(source), had = this.#stored(sending.key);
    if (made === "hidden" || this.#changed(ask, false)) return "changed";
    if (made !== "here") return made === "never" ? "not-sent" : made;
    if (!had || canonical(had) !== canonical(sending)) return "not-stored";
    if (around.me() !== ask.asker) return "other-person";
    if (!around.shares(ask)) return "not-shared";
    if (ask.about.some(({ on }) => on.to === "tool" && around.outside(on.tool) === undefined)) return "changed";
    return canonical(toolsOf(ask, around)) === canonical(terms.tools) ? null : "changed";
  }

  #changed(ask: Ask, first: boolean): boolean {
    return ask.about.some(handle => (first || handle.on.to === "file") && !this.#around.stands(handle));
  }

  async #look({ key, until }: Sending, open: readonly Ask[], first: boolean, shown: TermsShown | undefined, signal: AbortSignal): Promise<Agreement | Stopped> {
    const around = this.#around, stranger = (): boolean => open.some(({ asker }) => asker !== around.me());
    if (stranger()) return { stopped: "other-person" };
    if (open.some(ask => ask.about.some(({ on }) => on.to === "tool" && around.outside(on.tool) === undefined))) return { stopped: "unavailable" };
    const offers = await waiting(signal, () => Promise.all(open.map(ask => around.offer({ ask, until }))));
    if (offers === "closed" || signal.aborted) return { stopped: "closed" };
    if (open.some(ask => this.#changed(ask, first))) return { stopped: "changed" };
    if (stranger()) return { stopped: "other-person" };
    const terms: Terms[] = [], seals: string[] = [], can: Ask[] = [], skipped: Unasked[] = [];
    let stop: Stopped | null = null;
    for (const [i, ask] of open.entries()) {
      const offered = offers[i]!, why = "cannot" in offered ? offered.cannot : !around.shares(ask) ? "not-shared" as const : shown && !around.isShown(ask, offered.offer, shown) ? "terms" as const : null;
      if (why || "cannot" in offered) {
        const says = "cannot" in offered && offered.says ? { says: offered.says } : {};
        const no = { stopped: why!, to: ask.to, ...says };
        if (first || why === "terms") return no;
        stop ??= no;
        skipped.push({ ask, why: why!, ...says });
        continue;
      }
      const { person, agent } = ask.to, { device, pays, stays, starts, change } = offered.offer, tools = toolsOf(ask, around);
      can.push(ask); seals.push(offered.seal); terms.push({ person, agent, device, pays, stays, starts, change, ...runsOf(offered.offer), tools });
    }
    if (stop && !can.length) return stop;
    return { shown: { requestId: key, content: can[0]!.words, asks: can, terms }, seals, skipped };
  }

  /** A yes counts for exactly what was shown, and that is what leaves. Whatever has changed by then is shown again. */
  async #agree(sending: Sending, open: readonly Ask[], first: boolean, terms: TermsShown, signal: AbortSignal, review?: Review, publish?: Shown["publish"]): Promise<Agreement | Stopped> {
    const around = this.#around;
    if (review) {
      const read = await this.#look(sending, open, first, undefined, signal);
      if ("stopped" in read) return read;
      const { shown } = read, proposal = canonical(shown);
      const press = await review.confirm(publish ? { ...shown, publish } : shown, signal);
      if (signal.aborted) return { stopped: "closed" };
      if (!press) return { stopped: "no" };
      const seen: TermsShown = new Map(shown.asks.map((ask, i) => [termsKey(ask.to, ask.wish), runsOf(shown.terms[i]!)]));
      const current = await this.#look(sending, open, first, seen, signal);
      if ("stopped" in current) return current;
      if (proposal !== canonical(current.shown)) return { stopped: "terms" };
      return { ...current, approved: { by: review, press } };
    }
    for (let agreed: Agreement | null = null; ; ) {
      const read = await this.#look(sending, open, first, terms, signal);
      if ("stopped" in read) return read;
      if (agreed ? canonical(agreed.shown) === canonical(read.shown) : !needsYes(read.shown)) return agreed ?? read;
      const { shown } = read, { about } = shown.asks[0]!;
      const answer = await waiting<Answer>(signal, (over, stop) => {
        if (first) around.watch(about, () => { if (about.some(handle => !around.stands(handle))) stop("changed"); }, over);
        return around.question(shown, over).then(yes => (yes ? "yes" : "no"));
      });
      if (answer !== "yes") return { stopped: answer };
      agreed = read;
    }
  }
}
