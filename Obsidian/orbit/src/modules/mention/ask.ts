import {
  asks, canonical, type Ask, type CannotAsk, type Handle, type Instruction, type Known, type Offer, type RequestKey, type Requests, type Sending,
} from "../../contracts/mention.ts";
import type { Key } from "../../kernel/index.ts";
import { createMentionGate, type MentionGesture, type MentionTarget } from "./intent.ts";
import { standing, type Kept } from "./sendings.ts";

const DAYS = 7;

export interface Live extends Requests, Kept {
  me(): string | null;
  shares(ask: Ask): boolean;
  outside(tool: string): string | null;
  made(source: Key): Known;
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

export interface Stop {
  readonly stopped: "nobody" | "no" | "closed" | "changed" | "other-person" | "not-shared" | "unusable" | "unsure" | "sent" | CannotAsk;
  readonly to?: Ask["to"];
}

export interface Unasked { readonly ask: Ask; readonly why: string; readonly cause?: unknown }
export interface Outcome { readonly asked: readonly RequestKey[]; readonly open: readonly Unasked[] }

interface Agreement { readonly shown: Shown; readonly seals: readonly string[]; readonly skipped: readonly Unasked[] }

export class Agreed {
  readonly sending: Sending;
  #agreement: Agreement | null;
  constructor(sending: Sending, agreement: Agreement) { this.sending = sending; this.#agreement = agreement; }
  take(): Agreement | null { const agreement = this.#agreement; this.#agreement = null; return agreement; }
}

const toolsOf = (ask: Ask, live: Live): Terms["tools"] => ask.about.flatMap(({ on }) => {
  const to = on.to === "tool" ? live.outside(on.tool) : null;
  return on.to === "tool" && to !== null ? [{ tool: on.tool, to }] : [];
});

export class Asking {
  readonly #live: Live;
  readonly #leaving = new Set<string>();
  constructor(live: Live) { this.#live = live; }

  async send(from: Instruction, source: Key | null, at: string, signal: AbortSignal = new AbortController().signal): Promise<Agreed | Stop> {
    const live = this.#live, had = this.#stored(from.key);
    if (had) {
      const is = standing(had, live);
      if (is === "unsure") return { stopped: "unsure" };
      if (is !== "draft") return this.#agree(had, "send", false, signal);
      await live.settle(had.key);
    }
    const [first, ...rest] = asks(from);
    if (!first || (!from.words.trim() && !from.about.some(({ words }) => words?.trim()))) return { stopped: "nobody" };
    const sending: Sending = { key: from.key, asks: [first, ...rest], source, at, until: new Date(Date.parse(at) + DAYS * 86_400_000).toISOString() };
    const known = [...sending.asks.map(({ request }) => live.known(request)), ...(source === null ? [] : [live.made(source)])];
    if (known.includes("here")) return { stopped: "sent" };
    if (known.includes("unsure")) return { stopped: "unsure" };
    return this.#agree(sending, "send", true, signal);
  }

  async again(key: string, signal: AbortSignal = new AbortController().signal): Promise<Agreed | Stop> {
    const had = this.#stored(key);
    if (!had) return { stopped: "sent" };
    const is = standing(had, this.#live);
    return is === "draft" || is === "unsure" ? { stopped: is === "draft" ? "nobody" : "unsure" } : this.#agree(had, "note-ask", false, signal);
  }

  async dispatch(agreed: Agreed): Promise<Outcome> {
    const live = this.#live, { sending } = agreed, agreement = agreed.take(), asked: RequestKey[] = [], open: Unasked[] = [...agreement?.skipped ?? []];
    try {
      for (const [i, ask] of agreement?.shown.asks.entries() ?? []) {
        const known = live.known(ask.request);
        if (known === "here") continue;
        const why = known === "unsure" ? known : this.#hindered(sending, ask, agreement!.shown.terms[i]!);
        if (why) { open.push({ ask, why }); continue; }
        try {
          const refused = await live.create({ ask, until: sending.until }, agreement!.seals[i]!);
          if (refused === null) asked.push(ask.request); else open.push({ ask, why: refused === "plan-changed" ? "changed" : refused });
        } catch (cause) { open.push({ ask, why: "unsure", cause }); }
      }
      const had = this.#stored(sending.key);
      if (had && standing(had, live) === "finished") await live.settle(had.key);
    } finally { this.#leaving.delete(sending.key); }
    return { asked, open };
  }

  async discard(key: string): Promise<Stop | null> {
    const live = this.#live, had = this.#stored(key);
    if (!had) return null;
    if (live.me() !== had.asks[0].asker) return { stopped: "other-person" };
    for (const { request } of had.asks) if (live.known(request) !== "here") await live.stop(request);
    if (standing(had, live) !== "finished") return { stopped: "unsure" };
    await live.settle(key);
    return null;
  }

  async unfinished(): Promise<readonly { readonly sending: Sending; readonly open: readonly Ask[] }[]> {
    const live = this.#live, found: { sending: Sending; open: readonly Ask[] }[] = [];
    for (const sending of live.sendings()) {
      if (this.#leaving.has(sending.key)) continue;
      const is = standing(sending, live);
      if (is === "draft" || is === "finished") await live.settle(sending.key);
      else if (live.me() === sending.asks[0].asker) found.push({ sending, open: is === "committed" ? this.#open(sending) : [] });
    }
    return found;
  }

  #stored(key: string): Sending | undefined { return this.#live.sendings().find(one => one.key === key); }
  #open(sending: Sending): readonly Ask[] { return sending.asks.filter(({ request }) => this.#live.known(request) === "never"); }

  #hindered(sending: Sending, ask: Ask, terms: Terms): string | null {
    const live = this.#live, made = sending.source === null ? "here" : live.made(sending.source), had = this.#stored(sending.key);
    if (made !== "here") return made === "never" ? "not-sent" : made;
    if (!had || canonical(had) !== canonical(sending)) return "not-stored";
    if (live.me() !== ask.asker) return "other-person";
    if (!live.shares(ask)) return "not-shared";
    return canonical(toolsOf(ask, live)) === canonical(terms.tools) ? null : "changed";
  }

  async #look({ key, until }: Sending, open: readonly Ask[], gesture: MentionGesture, first: boolean): Promise<Agreement | Stop> {
    const live = this.#live, offers = await Promise.all(open.map(ask => live.offer({ ask, until })));
    const terms: Terms[] = [], seals: string[] = [], can: Ask[] = [], targets: MentionTarget[] = [], skipped: Unasked[] = [], me = live.me();
    if (first && open[0]?.about.some(handle => !live.stands(handle))) return { stopped: "changed" };
    let stop: Stop | null = null;
    for (const [i, ask] of open.entries()) {
      if (me !== ask.asker) return { stopped: "other-person" };
      const offered = offers[i]!, why = "cannot" in offered ? offered.cannot : live.shares(ask) ? null : "not-shared" as const;
      if (why || "cannot" in offered) {
        stop ??= { stopped: why!, to: ask.to };
        if (first) return stop;
        skipped.push({ ask, why: why! });
        continue;
      }
      const { person, agent } = ask.to, { device, pays, stays, starts, change } = offered.offer, tools = toolsOf(ask, live);
      can.push(ask);
      seals.push(offered.seal);
      terms.push({ person, agent, device, pays, stays, starts, change, tools });
      targets.push({ kind: "agent", ownerId: person, agentId: agent }, ...tools.map(({ tool }) => ({ kind: "external-tool", toolId: tool }) as const));
    }
    if (!can.length) return stop ?? { stopped: "nobody" };
    return { shown: { gesture, requestId: key, actorId: can[0]!.asker, targets, content: can[0]!.words, revision: canonical(can.map(({ digest }) => digest)), asks: can, terms }, seals, skipped };
  }

  async #ask(shown: Shown, first: boolean, signal: AbortSignal): Promise<"yes" | "no" | "closed" | "changed"> {
    const live = this.#live, over = new AbortController(), about = shown.asks[0]!.about;
    return new Promise((resolve, reject) => {
      const end = (answer: "yes" | "no" | "closed" | "changed"): void => { resolve(answer); over.abort(); };
      signal.addEventListener("abort", () => end("closed"), { signal: over.signal });
      if (signal.aborted) return end("closed");
      if (first) live.watch(about, () => { if (about.some(handle => !live.stands(handle))) end("changed"); }, over.signal);
      if (over.signal.aborted) return;
      live.question(shown, over.signal).then(yes => end(yes ? "yes" : "no"), error => { reject(error); over.abort(); });
    });
  }

  async #agree(sending: Sending, gesture: MentionGesture, first: boolean, signal: AbortSignal): Promise<Agreed | Stop> {
    const live = this.#live, open = this.#open(sending), gate = createMentionGate();
    if (!open.length) return { stopped: standing(sending, live) === "finished" ? "sent" : "unsure" };
    let read = await this.#look(sending, open, gesture, first);
    if ("stopped" in read) return read;
    let decision = gate.propose(read.shown);
    while (decision.decision === "ask") {
      const answer = await this.#ask(decision.proposal, first, signal);
      if (answer !== "yes") { decision.cancel(); return { stopped: answer }; }
      const now = await this.#look(sending, open, gesture, first);
      if ("stopped" in now) { decision.cancel(); return now; }
      decision = decision.confirm(now.shown);
      if (decision.decision === "ask") read = now;
    }
    if (signal.aborted) return { stopped: "closed" };
    if (decision.decision !== "request") return { stopped: "unusable" };
    const agreed = new Agreed(sending, { ...read, shown: decision.proposal });
    if (!first) return agreed;
    this.#leaving.add(sending.key);
    await live.store(sending);
    if (!signal.aborted) return agreed;
    this.#leaving.delete(sending.key);
    if (standing(sending, live) === "draft") await live.settle(sending.key);
    return { stopped: "closed" };
  }
}
