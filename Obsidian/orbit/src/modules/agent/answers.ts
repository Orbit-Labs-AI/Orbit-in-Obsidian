import { cannot, isActive, requests, type Handoff, type Why } from "../../contracts/agent.ts";
import {
  answerRefusals, answers, dropAnswer, keepAnswer, placeAnswer, viewAnswer, type Answering, type Draft, type KeptAnswer, type KeptWhy, type Placement,
} from "../../contracts/answer.ts";
import { comments, threadOf, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, leaving, Refusal, type Context, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { wayTo, type Fate, type Way } from "./ways.ts";

type Kept = Of<typeof keepAnswer.input>["as"];
type Seen = Of<typeof viewAnswer.output>;
type Show = Parameters<Answering["follow"]>[1];

const IN_DOUBT: ReadonlySet<string> = new Set(["failed", "not-saved", "uncertain", "conflict"]);
const refusal = (code: keyof typeof answerRefusals): Refusal => new Refusal(code, answerRefusals[code]);
const isStale = (error: unknown): boolean => error instanceof Refusal && error.code === "stale";

class Growing implements Draft {
  text = "";
  readonly #handoff: Handoff;
  readonly #answers: Answers;
  #finishing: Promise<Why | null> | undefined;

  constructor(handoff: Handoff, answers: Answers) {
    this.#handoff = handoff;
    this.#answers = answers;
  }
  get isFinishing(): boolean { return !!this.#finishing; }
  get isOpen(): boolean { return !this.#finishing && !this.#handoff.signal.aborted; }
  get handoff(): Handoff { return this.#handoff; }

  say(whole: string): void {
    if (!this.isOpen) return;
    this.text = whole;
    this.#answers.tell(this.#handoff.request, whole);
  }
  finish(): Promise<Why | null> {
    return this.#finishing ??= this.isOpen ? this.#answers.finish(this) : Promise.resolve("not-placed");
  }
}

export class Answers implements Answering {
  readonly #context: Context;
  readonly #session: string;
  readonly #drafts = new Map<RequestKey, Growing>();
  readonly #watching = new Map<RequestKey, Set<Show>>();
  readonly #writing = new Set<RequestKey>();
  readonly #recording = new Set<RequestKey>();

  constructor(context: Context, session: string) {
    this.#context = context;
    this.#session = session;
    context.hear(leaving, async () => {
      for (const draft of this.#drafts.values()) if (draft.isOpen) await this.#breakOff(draft);
    });
    context.work.once("answers", "soon", () => this.#recover());
  }

  begin(handoff: Handoff): Draft {
    const { request, signal } = handoff;
    if (signal.aborted || this.#drafts.has(request) || !this.#isLive(handoff)) throw cannot("over");
    const draft = new Growing(handoff, this);
    this.#drafts.set(request, draft);
    signal.addEventListener("abort", () => {
      this.#drafts.delete(request);
      this.tell(request, null);
      if (!this.#context.signal.aborted && !draft.isFinishing) void this.#breakOff(draft).catch(error => this.#report(error));
    }, { once: true });
    return draft;
  }

  follow(request: RequestKey, show: Show): () => void {
    const all = this.#watching.get(request) ?? new Set<Show>();
    this.#watching.set(request, all.add(show));
    this.#show(show, this.#drafts.get(request)?.text ?? null);
    return () => { if (all.delete(show) && !all.size && this.#watching.get(request) === all) this.#watching.delete(request); };
  }
  tell(request: RequestKey, whole: string | null): void { for (const show of [...this.#watching.get(request) ?? []]) this.#show(show, whole); }
  #show(show: Show, whole: string | null): void { try { show(whole); } catch (error) { this.#report(error); } }
  #report(error: unknown): void { this.#context.work.once("answer-failed", "now", () => { throw error; }); }

  #isLive({ request, run }: Pick<Handoff, "request" | "run">): boolean {
    const row = this.#context.get(requests, request);
    return !!row && row.run === run && row.session === this.#session && isActive(row.state);
  }
  #isPublishing(handoff: Handoff): boolean {
    return !handoff.signal.aborted && this.#isLive(handoff) && this.#context.get(requests, handoff.request)?.state === "publishing";
  }

  #placementOf({ about, answer }: Ask): Placement {
    const [{ on, seen }] = about, isNote = answer !== "reply";
    switch (on.to) {
      case "place": return isNote ? { how: answer, place: on.place, since: seen, parts: [] } : { how: "comment", on: { at: on.place, since: seen ?? "" } };
      case "file": return isNote ? { how: answer, place: on.file, since: null, parts: [] } : { how: "comment", on: { item: on.file } };
      case "item": {
        const { item } = on;
        if (item.startsWith("thread:")) return { how: "reply", thread: item as ThreadKey, after: null };
        if (!item.startsWith("comment:")) return { how: "comment", on: { item } };
        const after = item as CommentKey, around = about.flatMap(({ on }) => on.to === "item" && on.item.startsWith("thread:") ? [on.item as ThreadKey] : []);
        return { how: "reply", thread: this.#context.get(comments, after)?.thread ?? around[0] ?? threadOf(after), after };
      }
      case "tool": throw cannot("unavailable");
    }
  }
  #keptOf({ handoff: { ask, by: { agent } }, text }: Growing, more: Partial<Kept>): Kept {
    if (!agent) throw cannot("unavailable");
    return {
      text, whole: true, state: "writing", why: null, to: this.#placementOf(ask), says: null, session: this.#session,
      agent: { id: agent.id, model: agent.model ?? null, session: agent.session ?? null }, ...more,
    };
  }

  async #breakOff(draft: Growing): Promise<void> {
    if (draft.text.trim()) await this.#keep(draft.handoff.request, this.#keptOf(draft, { whole: false, state: "kept", why: "broken" }));
  }

  async finish(draft: Growing): Promise<Why | null> {
    if (!draft.text.trim()) return "no-answer";
    const { handoff } = draft, { request } = handoff;
    let begun = false;
    try {
      await handoff.publish(async signal => {
        begun = true;
        const kept = this.#keptOf(draft, {});
        await this.#keep(request, kept).catch(error => { this.#report(error); throw error; });
        return this.#write(request, kept, { signal, isLive: () => this.#isPublishing(handoff) });
      });
      return null;
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (!begun) await this.#keep(request, this.#keptOf(draft, { state: "kept", why: "stopped" }));
      return error.code === "uncertain" ? "unclear" : "not-placed";
    }
  }

  async #record(request: RequestKey, call: (caller: Speaker) => PromiseLike<unknown>): Promise<void> {
    this.#recording.add(request);
    try {
      for (;;) try { return await this.#context.work.run({ lane: "now" }, async caller => { await call(caller); }); }
      catch (error) { if (!isStale(error)) throw error; }
    } finally { this.#recording.delete(request); }
  }
  #keep(request: RequestKey, as: Kept): Promise<void> { return this.#record(request, caller => caller.call(keepAnswer, { request, as })); }
  #drop(request: RequestKey): Promise<void> {
    return this.#record(request, async caller => {
      const row = this.#context.get(answers, request);
      if (row) await caller.call(dropAnswer, { request }, { expect: row.$.revision });
    });
  }

  async #as(agent: Kept["agent"], way: Way, { signal, isLive, from }: { readonly signal: AbortSignal; readonly isLive: () => boolean; readonly from?: Speaker }): Promise<Speaker> {
    const { id, model, session } = agent;
    const open = (from: Speaker): Speaker => this.#context.use(agentEntry).open({
      agent: { id, ...(model !== null && { model }), ...(session !== null && { session }) }, from, signal,
      bounds: ({ operation }) => isLive() && way.allows.includes(operation) ? { yes: true } : { yes: false, code: "over", says: answerRefusals.unplaced },
    });
    return from ? open(from) : this.#context.work.run({ lane: "now" }, async caller => open(caller));
  }
  async #fate(kept: Kept, way: Way): Promise<Fate> {
    return way.became(await this.#as(kept.agent, way, { signal: this.#context.signal, isLive: () => true }));
  }

  async #write(request: RequestKey, kept: Kept, turn: { readonly signal: AbortSignal; readonly isLive: () => boolean; readonly from?: Speaker }): Promise<Key | null> {
    const way = wayTo(request, kept);
    if (this.#writing.has(request)) throw refusal("being-written");
    this.#writing.add(request);
    try {
      if (!way) throw refusal("no-place");
      const run = await this.#as(kept.agent, way, turn), past = await way.became(run);
      if (past.is === "unclear") throw refusal("uncertain");
      return await this.#placed(request, past.is === "written" ? past.answer : await way.put(run));
    } catch (error) {
      if (this.#context.signal.aborted) throw error;
      const known = error instanceof Refusal, isSure = known && !IN_DOUBT.has(error.code);
      if (!known) this.#report(error);
      const fate = way && await this.#fate(kept, way).catch((): Fate => ({ is: isSure ? "never" : "unclear" }));
      if (fate?.is === "written") return await this.#placed(request, fate.answer);
      const isClear = !fate || fate.is === "never";
      await this.#keep(request, { ...kept, state: "kept", why: isClear ? "refused" : "unclear", says: known ? { ...error.says } : null });
      throw new Refusal(isClear ? "unplaced" : "uncertain", known ? error.says : answerRefusals[isClear ? "unplaced" : "uncertain"]);
    } finally { this.#writing.delete(request); }
  }
  async #placed(request: RequestKey, answer: Key | null): Promise<Key | null> {
    await this.#drop(request).catch(error => this.#report(error));
    return answer;
  }

  async #recover(): Promise<void> {
    for (const row of [...this.#context.all(answers)]) {
      const { request } = row, way = wayTo(request, row);
      if (row.state !== "writing" || row.session === this.#session || this.#writing.has(request)) continue;
      const fate: Fate = way ? await this.#fate(row, way).catch((): Fate => ({ is: "unclear" })) : { is: "never" };
      if (fate.is === "written") await this.#drop(request);
      else await this.#keep(request, { ...this.#plain(row), state: "kept", why: fate.is === "never" ? "interrupted" : "unclear" });
    }
  }
  #plain({ text, whole, state, why, to, says, agent, session }: KeptAnswer): Kept { return { text, whole, state, why: why ?? null, to: to ?? null, says: says ?? null, agent, session }; }

  #kept(request: RequestKey): KeptAnswer {
    const row = this.#context.get(answers, request);
    if (this.#writing.has(request) || this.#drafts.has(request)) throw refusal("being-written");
    if (!row) throw refusal("no-answer");
    return row;
  }
  #seen({ text, whole, why, says, to }: KeptAnswer): Seen {
    const how = to?.how ?? null;
    return { text, whole, why: why ?? null, says: says ?? null, how, was: null, now: null, seen: how === "reply" || how === "comment" ? digest(JSON.stringify([text])) : null };
  }

  readonly operations = {
    keepAnswer: (tx: Tx, { request, as }: Of<typeof keepAnswer.input>): void => {
      if (!this.#recording.has(request)) throw refusal("not-allowed");
      if (tx.get(answers, request)) tx.change(answers, request, as);
      else tx.create(answers, as, { key: request });
    },
    dropAnswer: (tx: Tx, { request }: Of<typeof dropAnswer.input>): void => {
      if (!this.#recording.has(request) && (this.#writing.has(request) || this.#drafts.has(request))) throw refusal("being-written");
      tx.delete(answers, request);
    },
    viewAnswer: ({ request }: Of<typeof viewAnswer.input>): Seen => this.#seen(this.#kept(request)),
    placeAnswer: {
      run: async ({ request, seen }: Of<typeof placeAnswer.input>, turn: Speaker): Promise<Of<typeof placeAnswer.output>> => {
        const row = this.#kept(request), now = this.#seen(row);
        if (now.seen === null) throw refusal("no-place");
        if (now.seen !== seen) throw refusal("moved");
        return { answer: await this.#write(request, this.#plain(row), { signal: turn.signal, isLive: () => !turn.signal.aborted, from: turn }) };
      },
    },
  };
}
