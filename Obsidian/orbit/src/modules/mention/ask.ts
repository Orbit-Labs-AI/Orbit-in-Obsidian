import {
  asks, canonical, type Ask, type Asker, type Handle, type Offer, type Outcome, type RequestKey, type Requests, type Send, type Sending, type Stopped, type Unasked, type Unfinished,
} from "../../contracts/mention.ts";
import { createMentionGate, type MentionGesture, type MentionTarget } from "./intent.ts";
import { gone, standing, type Evidence, type Kept } from "./sendings.ts";

const DAYS = 7;

export interface Around extends Requests, Evidence {
  shares(ask: Ask): boolean;
  outside(tool: string): string | null;
  stands(handle: Handle): boolean;
  watch(about: readonly Handle[], changed: () => void, signal: AbortSignal): void;
  question(shown: Shown, signal: AbortSignal): Promise<boolean>;
}

export interface Terms extends Offer {
  readonly person: string;
  readonly agent: string;
  readonly tools: readonly { readonly tool: string; readonly to: string }[];
}

export interface Shown {
  readonly gesture: MentionGesture;
  readonly requestId: string;
  readonly actorId: string;
  readonly targets: readonly MentionTarget[];
  readonly content: string;
  readonly revision: string;
  readonly asks: readonly Ask[];
  readonly terms: readonly Terms[];
}

interface Agreement { readonly shown: Shown; readonly seals: readonly string[]; readonly skipped: readonly Unasked[] }
type Answer = "yes" | "no" | "closed" | "changed";

const toolsOf = (ask: Ask, around: Around): Terms["tools"] => ask.about.flatMap(({ on }) => {
  const to = on.to === "tool" ? around.outside(on.tool) : null;
  return on.to === "tool" && to !== null ? [{ tool: on.tool, to }] : [];
});
const never = (): AbortSignal => new AbortController().signal;

export class Asking implements Asker {
  readonly #around: Around;
  readonly #kept: Kept;
  readonly #leaving = new Set<string>();
  constructor(around: Around, kept: Kept) { this.#around = around; this.#kept = kept; }

  send(from: Send): Promise<Outcome | Stopped> {
    return this.#alone<Outcome>(from.key, async () => {
      const { key, source, at, signal = never() } = from, had = this.#stored(key), is = had && this.#standing(had);
      if (typeof is === "object") return is;
      if (had && is !== "draft") return this.#retry(had, "send", signal);
      if (from.dropped.length) return { stopped: "dropped", dropped: from.dropped };
      const [first, ...rest] = from.words.trim() || from.about.some(({ words }) => words?.trim()) ? asks(from) : [];
      const already = (): Stopped | null => { const why = gone({ asks: first ? [first, ...rest] : [], source }, this.#around); return why && { stopped: why }; };
      const before = already();
      if (before) return before;
      if (!first) {
        if (signal.aborted) return { stopped: "closed" };
        if (had) await this.#kept.settle(key);
        await from.leave();
        return { asked: [], open: [] };
      }
      const sending: Sending = { key, asks: [first, ...rest], source, at, until: new Date(Date.parse(at) + DAYS * 86_400_000).toISOString() };
      const agreed = await this.#agree(sending, sending.asks, "send", true, signal);
      if ("stopped" in agreed) return agreed;
      const meanwhile = already();
      if (meanwhile) return meanwhile;
      if (had) await this.#kept.settle(key);
      await this.#kept.store(sending);
      if (signal.aborted && this.#standing(sending) === "draft") {
        await this.#kept.settle(key);
        return { stopped: "closed" };
      }
      await from.leave();
      return this.#dispatch(sending, agreed);
    });
  }

  again(key: string, signal: AbortSignal = never()): Promise<Outcome | Stopped> {
    return this.#alone<Outcome>(key, async () => {
      const had = this.#stored(key), is = had && this.#standing(had);
      if (!had || !is) return { stopped: "sent" };
      if (typeof is === "object") return is;
      return is === "draft" ? { stopped: "not-sent" } : this.#retry(had, "note-ask", signal);
    });
  }

  discard(key: string): Promise<Stopped | null> {
    return this.#alone<null>(key, async () => {
      const had = this.#stored(key), is = had && this.#standing(had);
      if (!had) return null;
      if (typeof is === "object") return is;
      if (is === "committed") for (const { request } of had.asks) if (this.#around.known(request) === "never") await this.#around.stop(request);
      if (is === "committed" && standing(had, this.#around) !== "finished") return { stopped: "unsure" };
      await this.#kept.settle(key);
      return null;
    });
  }

  async unfinished(): Promise<readonly Unfinished[]> {
    const found: Unfinished[] = [];
    for (const { key } of this.#kept.sendings()) {
      const sending = this.#leaving.has(key) ? undefined : this.#stored(key);
      if (!sending || sending.asks[0].asker !== this.#around.me()) continue;
      const is = standing(sending, this.#around);
      if (is === "draft" || is === "finished") await this.#kept.settle(key);
      else found.push({ sending, open: is === "committed" ? this.#open(sending) : [] });
    }
    return found;
  }

  async #alone<T>(key: string, work: () => Promise<T | Stopped>): Promise<T | Stopped> {
    if (this.#leaving.has(key)) return { stopped: "leaving" };
    this.#leaving.add(key);
    try { return await work(); } finally { this.#leaving.delete(key); }
  }

  #stored(key: string): Sending | undefined { return this.#kept.sendings().find(one => one.key === key); }
  #open(sending: Sending): readonly Ask[] { return sending.asks.filter(({ request }) => this.#around.known(request) === "never"); }
  #standing(sending: Sending): Stopped | "draft" | "committed" | "finished" {
    if (this.#around.me() !== sending.asks[0].asker) return { stopped: "other-person" };
    const is = standing(sending, this.#around);
    return is === "unsure" ? { stopped: is } : is;
  }

  async #retry(had: Sending, gesture: MentionGesture, signal: AbortSignal): Promise<Outcome | Stopped> {
    const open = this.#open(had);
    if (!open.length) return { stopped: "sent" };
    const agreed = await this.#agree(had, open, gesture, false, signal);
    return "stopped" in agreed ? agreed : this.#dispatch(had, agreed);
  }

  async #dispatch(sending: Sending, { shown, seals, skipped }: Agreement): Promise<Outcome> {
    const asked: RequestKey[] = [], open = [...skipped];
    for (const [i, ask] of shown.asks.entries()) {
      const known = this.#around.known(ask.request);
      if (known === "here") continue;
      const why = known === "unsure" ? known : this.#hindered(sending, ask, shown.terms[i]!);
      if (why) { open.push({ ask, why }); continue; }
      try {
        const refused = await this.#around.create({ ask, until: sending.until }, seals[i]!);
        if (refused === null) asked.push(ask.request); else open.push({ ask, why: refused === "plan-changed" ? "changed" : refused });
      } catch (cause) { open.push({ ask, why: "unsure", cause }); }
    }
    if (this.#stored(sending.key) && standing(sending, this.#around) === "finished") await this.#kept.settle(sending.key);
    return { asked, open };
  }

  #hindered(sending: Sending, ask: Ask, terms: Terms): string | null {
    const around = this.#around, made = sending.source === null ? "here" : around.made(sending.source), had = this.#stored(sending.key);
    if (made !== "here") return made === "never" ? "not-sent" : made;
    if (!had || canonical(had) !== canonical(sending)) return "not-stored";
    if (around.me() !== ask.asker) return "other-person";
    if (!around.shares(ask)) return "not-shared";
    return canonical(toolsOf(ask, around)) === canonical(terms.tools) ? null : "changed";
  }

  async #look({ key, until }: Sending, open: readonly Ask[], gesture: MentionGesture, first: boolean): Promise<Agreement | Stopped> {
    const around = this.#around, stranger = (): boolean => open.some(({ asker }) => asker !== around.me());
    if (stranger()) return { stopped: "other-person" };
    const offers = await Promise.all(open.map(ask => around.offer({ ask, until })));
    const terms: Terms[] = [], seals: string[] = [], can: Ask[] = [], targets: MentionTarget[] = [], skipped: Unasked[] = [];
    if (first && open[0]!.about.some(handle => !around.stands(handle))) return { stopped: "changed" };
    if (stranger()) return { stopped: "other-person" };
    let stop: Stopped | null = null;
    for (const [i, ask] of open.entries()) {
      const offered = offers[i]!, why = "cannot" in offered ? offered.cannot : around.shares(ask) ? null : "not-shared" as const;
      if (why || "cannot" in offered) {
        stop ??= { stopped: why!, to: ask.to };
        if (first) return stop;
        skipped.push({ ask, why: why! });
        continue;
      }
      const { person, agent } = ask.to, { device, pays, stays, starts, change } = offered.offer, tools = toolsOf(ask, around);
      can.push(ask);
      seals.push(offered.seal);
      terms.push({ person, agent, device, pays, stays, starts, change, tools });
      targets.push({ kind: "agent", ownerId: person, agentId: agent }, ...tools.map(({ tool }) => ({ kind: "external-tool", toolId: tool }) as const));
    }
    if (stop && !can.length) return stop;
    return { shown: { gesture, requestId: key, actorId: can[0]!.asker, targets, content: can[0]!.words, revision: canonical(can.map(({ digest }) => digest)), asks: can, terms }, seals, skipped };
  }

  async #ask(shown: Shown, first: boolean, signal: AbortSignal): Promise<Answer> {
    const around = this.#around, over = new AbortController(), about = shown.asks[0]!.about;
    try {
      return await new Promise((resolve, reject) => {
        if (signal.aborted) return resolve("closed");
        signal.addEventListener("abort", () => resolve("closed"), { signal: over.signal });
        if (first) around.watch(about, () => { if (about.some(handle => !around.stands(handle))) resolve("changed"); }, over.signal);
        around.question(shown, over.signal).then(yes => resolve(yes ? "yes" : "no"), reject);
      });
    } finally { over.abort(); }
  }

  async #agree(sending: Sending, open: readonly Ask[], gesture: MentionGesture, first: boolean, signal: AbortSignal): Promise<Agreement | Stopped> {
    const gate = createMentionGate();
    let read = await this.#look(sending, open, gesture, first);
    if ("stopped" in read) return read;
    let decision = gate.propose(read.shown);
    while (decision.decision === "ask") {
      const answer = await this.#ask(decision.proposal, first, signal);
      if (answer !== "yes") return { stopped: answer };
      const now = await this.#look(sending, open, gesture, first);
      if ("stopped" in now) return now;
      decision = decision.confirm(now.shown);
      if (decision.decision === "ask") read = now;
    }
    if (signal.aborted) return { stopped: "closed" };
    return decision.decision === "request" ? { ...read, shown: decision.proposal } : { stopped: "unusable" };
  }
}
