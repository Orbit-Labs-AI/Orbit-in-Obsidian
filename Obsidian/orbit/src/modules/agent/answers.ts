import { cannot, isActive, requests, settleRequest, type Handoff, type Why } from "../../contracts/agent.ts";
import {
  answerRefusals, answers, dropAnswer, keepAnswer, placeAnswer, viewAnswer, type Answering, type Draft, type KeptAnswer, type KeptWhy, type Placement, type TakeBack,
} from "../../contracts/answer.ts";
import { comments, threadOf, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, leaving, Refusal, type Context, type Key, type Of, type Speaker, type Tx } from "../../kernel/index.ts";
import { hasMoved, isAsAsked, isNote, passageAt, wordsOf, type Passage } from "./note.ts";
import { wayTo, type Fate, type Undo, type Way } from "./ways.ts";

type Kept = Of<typeof keepAnswer.input>["as"];
type Seen = Of<typeof viewAnswer.output>;
type Show = Parameters<Answering["follow"]>[1];

const TRIES = 3;
const IN_DOUBT: ReadonlySet<string> = new Set(["failed", "not-saved", "uncertain", "conflict"]);
const refusal = (code: keyof typeof answerRefusals): Refusal => new Refusal(code, answerRefusals[code]);
const isStale = (error: unknown): boolean => error instanceof Refusal && error.code === "stale";

class Growing implements Draft {
  text = "";
  asked: Passage | null = null;
  reading: Promise<void> = Promise.resolve();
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
  readonly #undos = new Map<RequestKey, Undo>();
  readonly #writing = new Set<RequestKey>();
  readonly #recording = new Set<RequestKey>();
  readonly #proven = new Map<RequestKey, Key | null>();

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
    draft.reading = this.#readAsked(draft);
    draft.reading.catch(error => this.#report(error));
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
  async undoing(request: RequestKey, caller: Speaker): Promise<TakeBack | null> {
    const undo = this.#undos.get(request);
    if (!undo) return null;
    try { await undo(caller, { dry: true }); } catch (error) { if (error instanceof Refusal) return null; throw error; }
    return async press => { await undo(caller, { press }); this.#undos.delete(request); };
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
  async #readAsked(draft: Growing): Promise<void> {
    const { ask } = draft.handoff, to = this.#placementOf(ask);
    if (!isNote(to)) return;
    const passage = await this.#passage(to);
    draft.asked = passage && isAsAsked(ask.about[0], passage) ? passage : null;
  }
  #passage(to: Parameters<typeof passageAt>[1]): Promise<Passage | null> {
    return this.#context.work.run({ lane: "now" }, caller => passageAt(caller, to));
  }
  #keptOf({ handoff: { ask, by: { agent } }, text, asked }: Growing, more: Partial<Kept>): Kept {
    if (!agent) throw cannot("unavailable");
    const to = this.#placementOf(ask);
    return {
      text, whole: true, state: "writing", why: null, to: isNote(to) && asked ? { ...to, ...asked } : to, says: null, session: this.#session,
      agent: { id: agent.id, model: agent.model ?? null, session: agent.session ?? null }, ...more,
    };
  }

  async #breakOff(draft: Growing): Promise<void> {
    if (draft.text.trim()) await this.#keep(draft.handoff.request, this.#keptOf(draft, { whole: false, state: "kept", why: "broken" }));
  }

  async finish(draft: Growing): Promise<Why | null> {
    if (!draft.text.trim()) return "no-answer";
    const { handoff } = draft, { request } = handoff;
    let begun = false, isKept = false, isWaiting = false;
    try {
      await handoff.publish(async signal => {
        begun = true;
        await draft.reading;
        for (let tries = 1; ; tries++) {
          const kept = await this.#fresh(this.#keptOf(draft, {}));
          await this.#keep(request, kept);
          isKept = true;
          if (kept.why === "asks") { isWaiting = true; return null; }
          if (kept.why) throw refusal("unplaced");
          try { return await this.#write(request, kept, { signal, isLive: () => this.#isPublishing(handoff) }); }
          catch (error) { if (tries === TRIES || !(error instanceof Refusal && error.code === "moved")) throw error; }
        }
      });
      if (!isWaiting) await this.#drop(request).catch(error => this.#report(error));
      return null;
    } catch (error) {
      const known = error instanceof Refusal;
      if (!isKept) await this.#keep(request, this.#keptOf(draft, { state: "kept", why: begun ? "refused" : "stopped", says: begun && known ? { ...error.says } : null }));
      if (!known) throw error;
      return error.code === "uncertain" ? "unclear" : "not-placed";
    }
  }

  async #fresh(kept: Kept): Promise<Kept> {
    const { to } = kept, wait = (why: KeptWhy): Kept => ({ ...kept, state: "kept", why });
    if (!isNote(to)) return kept;
    const now = await this.#passage(to);
    if (!now) return wait("gone");
    if (!to.parts.length && now.parts.length || wordsOf(now) !== wordsOf(to)) return wait("changed");
    const fresh = { ...kept, to: { ...to, ...now } };
    return to.how === "instead" ? { ...fresh, state: "kept", why: "asks" } : fresh;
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
      if (turn.from) await this.#keep(request, kept);
      const { answer, undo } = await way.put(await this.#as(kept.agent, way, turn));
      if (undo) this.#undos.set(request, undo);
      return answer;
    } catch (error) {
      if (this.#context.signal.aborted) throw error;
      const known = error instanceof Refusal, isSure = known && !IN_DOUBT.has(error.code);
      if (!known) this.#report(error);
      const fate = way && await this.#fate(kept, way).catch((): Fate => ({ is: isSure && kept.why !== "unclear" ? "never" : "unclear" }));
      if (fate?.is === "written") return fate.answer;
      const isClear = !fate || fate.is === "never", moved = isClear && isNote(kept.to) && hasMoved(error);
      await this.#keep(request, { ...kept, state: "kept", why: moved ? "changed" : isClear ? "refused" : "unclear", says: known && !moved ? { ...error.says } : null });
      if (moved) throw refusal("moved");
      throw new Refusal(isClear ? "unplaced" : "uncertain", known ? error.says : answerRefusals[isClear ? "unplaced" : "uncertain"]);
    } finally { this.#writing.delete(request); }
  }

  async #recover(): Promise<void> {
    for (const row of [...this.#context.all(answers)]) {
      const { request } = row, way = wayTo(request, row);
      if (row.state !== "writing" || row.session === this.#session || this.#writing.has(request)) continue;
      const fate: Fate = way ? await this.#fate(row, way).catch((): Fate => ({ is: "unclear" })) : { is: "never" };
      if (fate.is === "written") {
        await this.#settle(request, fate.answer);
        await this.#drop(request);
      } else await this.#keep(request, { ...this.#plain(row), state: "kept", why: fate.is === "never" ? "interrupted" : "unclear" });
    }
  }
  proves(request: RequestKey, answer: Key | null): boolean { return this.#proven.has(request) && this.#proven.get(request) === answer; }
  async #settle(request: RequestKey, answer: Key | null): Promise<void> {
    this.#proven.set(request, answer);
    try { await this.#record(request, caller => caller.call(settleRequest, { request, answer })); } finally { this.#proven.delete(request); }
  }
  #plain({ text, whole, state, why, to, says, agent, session }: KeptAnswer): Kept { return { text, whole, state, why: why ?? null, to: to ?? null, says: says ?? null, agent, session }; }

  #kept(request: RequestKey): KeptAnswer {
    const row = this.#context.get(answers, request);
    if (this.#writing.has(request) || this.#drafts.has(request)) throw refusal("being-written");
    if (!row) throw refusal("no-answer");
    return row;
  }
  async #seen({ text, whole, why, says, to }: KeptAnswer): Promise<{ readonly seen: Seen; readonly to: Placement | null }> {
    const passage = isNote(to) ? await this.#passage(to) : null, now = passage && wordsOf(passage);
    const place = isNote(to) ? passage && { ...to, ...passage } : to ?? null;
    const isPlain = !!place && !!wayTo("request:any", { to: place, text });
    return { to: place, seen: {
      text, whole, why: why ?? null, says: says ?? null, how: to?.how ?? null, was: isNote(to) && to.parts.length ? wordsOf(to) : null, now,
      seen: isPlain ? digest(JSON.stringify([text, to?.how, now])) : null,
    } };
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
    viewAnswer: async ({ request }: Of<typeof viewAnswer.input>): Promise<Seen> => (await this.#seen(this.#kept(request))).seen,
    placeAnswer: {
      run: async ({ request, seen }: Of<typeof placeAnswer.input>, turn: Speaker): Promise<Of<typeof placeAnswer.output>> => {
        const { to, seen: now } = await this.#seen(this.#kept(request));
        if (now.seen === null) throw refusal("no-place");
        if (now.seen !== seen) throw refusal("moved");
        const kept: Kept = { ...this.#plain(this.#kept(request)), to, state: "writing", session: this.#session };
        const answer = await this.#write(request, kept, { signal: turn.signal, isLive: () => !turn.signal.aborted, from: turn });
        await this.#settle(request, answer).then(() => this.#drop(request)).catch(error => this.#report(error));
        return { answer };
      },
    },
  };
}
