import { cannot, isActive, requests, settleRequest, type Handoff, type Why } from "../../contracts/agent.ts";
import {
  answerRefusals, answers, drawsOnPrivate, dropAnswer, keepAnswer, keptWhys, placeAnswer, viewAnswer, type Answering, type Draft, type KeptAnswer, type KeptWhy, type NotePlacement, type Placement, type TakeBack,
} from "../../contracts/answer.ts";
import { comments, threadOf, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, leaving, Refusal, type Context, type Key, type Of, type Speaker, type Tx, type Words } from "../../kernel/index.ts";
import { hasMoved, isNote, isStill, isWhole, passageAt, standsIn, wordsOf } from "./note.ts";
import { over, type Runs } from "./requests.ts";
import { wayTo, type Fate, type Undo, type Way } from "./ways.ts";

type Kept = Of<typeof keepAnswer.input>["as"];
type Seen = Of<typeof viewAnswer.output>;
type Show = Parameters<Answering["follow"]>[1];
interface Turn { readonly signal: AbortSignal; readonly isLive: () => boolean; readonly from?: Speaker }

const TRIES = 3, SAVES_AFTER = 3_000;
const EMPTY = { text: "", to: null, why: null, says: null, press: null } as const;
const IN_DOUBT: ReadonlySet<string> = new Set(["failed", "not-saved", "uncertain", "conflict"]);
const refusal = (code: keyof typeof answerRefusals): Refusal => new Refusal(code, answerRefusals[code]);
const isStale = (error: unknown): boolean => error instanceof Refusal && error.code === "stale";
const isOver = ({ state }: Pick<KeptAnswer, "state">): boolean => state !== "writing" && state !== "kept";
const joined = (a: Words, b: Words): Words => ({ zh: `${a.zh.replace(/[。.]$/, "")}。${b.zh}`, en: `${a.en.replace(/\.$/, "")}. ${b.en}` });
/** The sentence beside the button: why it waits and, whatever that is, that it draws on something private. */
function worded({ why, says, drew }: Pick<Kept, "why" | "says" | "drew">): Kept["says"] {
  const first = says ?? (why && keptWhys[why]);
  return !drew || why === "private" ? says : first ? joined(first, drawsOnPrivate) : { ...drawsOnPrivate };
}

class Growing implements Draft {
  text = "";
  was: string | null;
  reading: Promise<void> = Promise.resolve();
  readonly outer: Speaker;
  readonly #handoff: Handoff;
  readonly #answers: Answers;
  #finishing: Promise<Why | null> | undefined;

  constructor(handoff: Handoff, outer: Speaker, answers: Answers) {
    this.#handoff = handoff;
    this.outer = outer;
    this.#answers = answers;
    this.was = handoff.ask.about[0].words;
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
  readonly #runs: Pick<Runs, "session" | "outerOf">;
  readonly #drafts = new Map<RequestKey, Growing>();
  readonly #watching = new Map<RequestKey, Set<Show>>();
  readonly #undos = new Map<RequestKey, Undo>();
  readonly #writing = new Set<RequestKey>();
  readonly #recording = new Set<RequestKey>();
  readonly #proven = new Map<RequestKey, Key | null>();

  constructor(context: Context, runs: Pick<Runs, "session" | "outerOf">) {
    this.#context = context;
    this.#runs = runs;
    context.hear(leaving, async () => {
      for (const draft of this.#drafts.values()) if (draft.isOpen) await this.#breakOff(draft);
    });
    context.work.once("answers", "soon", () => this.#recover());
  }

  begin(handoff: Handoff): Draft {
    const { request, signal } = handoff, outer = this.#runs.outerOf(handoff);
    if (!outer || signal.aborted || this.#drafts.has(request) || !this.#isLive(handoff)) throw cannot("over");
    const draft = new Growing(handoff, outer, this);
    this.#drafts.set(request, draft);
    draft.reading = this.#readAsked(draft);
    draft.reading.catch(error => this.#report(error));
    void over(signal).then(async () => {
      this.#drafts.delete(request);
      this.tell(request, null);
      if (!this.#context.signal.aborted && !draft.isFinishing) await this.#breakOff(draft);
    }).catch(error => this.#report(error));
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
    return async press => { await undo(caller, { press }); this.#undos.delete(request); await this.#close(request, "undone"); };
  }
  tell(request: RequestKey, whole: string | null): void { for (const show of [...this.#watching.get(request) ?? []]) this.#show(show, whole); }
  #show(show: Show, whole: string | null): void { try { show(whole); } catch (error) { this.#report(error); } }
  #report(error: unknown): void { this.#context.work.once("answer-failed", "now", () => { throw error; }); }

  #isLive({ request, run }: Pick<Handoff, "request" | "run">): boolean {
    const row = this.#context.get(requests, request);
    return row?.run === run && isActive(row.state);
  }
  #isPublishing(handoff: Handoff): boolean {
    return !handoff.signal.aborted && this.#isLive(handoff) && this.#context.get(requests, handoff.request)?.state === "publishing";
  }

  #placementOf({ about, answer }: Ask): Placement {
    const [{ on, seen }] = about, isNote = answer !== "reply", unread = { was: null, version: null, parts: [] };
    switch (on.to) {
      case "place": return isNote ? { how: answer, place: on.place, since: seen, ...unread } : { how: "comment", on: { at: on.place, since: seen ?? "" } };
      case "file": return isNote ? { how: answer, place: on.file, since: null, ...unread } : { how: "comment", on: { item: on.file } };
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
  /** What the question calls the words of its place may be less than the whole block. Those of the block count if they are the same or nothing has changed since. */
  async #readAsked(draft: Growing): Promise<void> {
    const to = this.#placementOf(draft.handoff.ask);
    if (!isNote(to) || isWhole(to)) return;
    const passage = await this.#passage(to);
    if (typeof passage !== "string" && (draft.was === null || passage.version === to.since || isStill({ was: draft.was }, passage))) draft.was = wordsOf(passage);
  }
  #passage(to: NotePlacement): ReturnType<typeof passageAt> {
    return this.#context.work.run({ lane: "now" }, caller => passageAt(caller, to));
  }
  async #keptOf({ handoff: { request, ask }, outer, text, was }: Growing, more: Partial<Kept>): Promise<Kept> {
    const { agent } = outer.by, to = this.#placementOf(ask);
    if (!agent) throw cannot("unavailable");
    return {
      text, whole: true, state: "writing", why: null, to: isNote(to) && !isWhole(to) ? { ...to, was } : to, says: null, press: null, answer: null, session: this.#runs.session,
      agent: { id: agent.id, model: agent.model ?? null, session: agent.session ?? null }, drew: await this.#drew(outer, request), ...more,
    };
  }
  /** Whether a run has read something private, asked by a write to this device that is only tried: the kernel refuses it then. Whatever else goes wrong counts as yes. */
  async #drew(run: Speaker, request: RequestKey): Promise<boolean> {
    const probe = `${request}/drew` as RequestKey, agent = { id: "", model: null, session: null };
    this.#recording.add(probe);
    try { await run.call(keepAnswer, { request: probe, as: { ...EMPTY, whole: true, state: "writing", agent, session: "", drew: false, answer: null } }, { dry: true }); return false; }
    catch (error) { if (error instanceof Refusal) return true; throw error; }
    finally { this.#recording.delete(probe); }
  }

  async #breakOff(draft: Growing): Promise<void> {
    if (draft.text.trim()) await this.#keep(draft.handoff.request, await this.#keptOf(draft, { whole: false, state: "kept", why: "broken" }));
  }

  async finish(draft: Growing): Promise<Why | null> {
    if (!draft.text.trim()) return "no-answer";
    const { handoff } = draft, { request } = handoff;
    let begun = false, isKept = false, isWaiting = false, answer: Key | null = null;
    try {
      await handoff.publish(async signal => {
        begun = true;
        await draft.reading;
        for (let tries = 1; ; tries++) {
          const kept = await this.#fresh(await this.#keptOf(draft, {}));
          await this.#keep(request, kept);
          isKept = true;
          if (kept.why === "asks") { isWaiting = true; return null; }
          if (kept.why) throw refusal("unplaced");
          try { return answer = await this.#write(request, kept, { signal, isLive: () => this.#isPublishing(handoff), from: draft.outer }); }
          catch (error) { if (tries === TRIES || !(error instanceof Refusal && error.code === "moved")) throw error; }
        }
      });
      if (!isWaiting) await this.#placed(request, answer).catch(error => this.#report(error));
      return null;
    } catch (error) {
      const known = error instanceof Refusal;
      if (!isKept) await this.#keep(request, await this.#keptOf(draft, { state: "kept", why: begun ? "refused" : "stopped", says: begun && known ? { ...error.says } : null }));
      if (!known) throw error;
      return error.code === "uncertain" ? "unclear" : "not-placed";
    }
  }

  async #fresh(kept: Kept): Promise<Kept> {
    const { to } = kept, wait = (why: KeptWhy): Kept => ({ ...kept, state: "kept", why });
    if (!isNote(to)) return kept;
    const now = await this.#passage(to);
    if (typeof now === "string") return wait(now);
    if (!isWhole(to) && !isStill(to, now)) return wait("changed");
    if (now.over !== null) return wait("unsure");
    const fresh = { ...kept, to: { ...to, version: now.version, parts: now.parts } };
    return to.how === "instead" ? { ...fresh, state: "kept", why: "asks" } : fresh;
  }

  async #record(request: RequestKey, call: (caller: Speaker) => PromiseLike<unknown>): Promise<void> {
    this.#recording.add(request);
    try {
      for (;;) try { return await this.#context.work.run({ lane: "now" }, async caller => { await call(caller); }); }
      catch (error) { if (!isStale(error)) throw error; }
    } finally { this.#recording.delete(request); }
  }
  #keep(request: RequestKey, as: Kept): Promise<void> { return this.#record(request, caller => caller.call(keepAnswer, { request, as: { ...as, says: worded(as) } })); }
  async #close(request: RequestKey, state: "placed" | "undone", answer: Key | null = null): Promise<void> {
    const row = this.#context.get(answers, request);
    if (row) await this.#keep(request, { ...this.#plain(row), ...EMPTY, state, answer, drew: false });
  }

  async #as(agent: Kept["agent"], way: Way, { signal, isLive, from }: Turn): Promise<Speaker> {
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

  async #write(request: RequestKey, kept: Kept, turn: Turn, before: Kept = kept): Promise<Key | null> {
    const way = wayTo(request, kept), pause = (): Promise<void> => new Promise(done => this.#context.work.after(SAVES_AFTER, `save:${request}`, () => done()));
    if (this.#writing.has(request)) throw refusal("being-written");
    this.#writing.add(request);
    try {
      if (!way) throw refusal("no-place");
      if (kept.press) await this.#keep(request, kept);
      const { answer, undo } = await way.put(await this.#as(kept.agent, way, turn), pause);
      if (undo) this.#undos.set(request, undo);
      return answer;
    } catch (error) {
      if (this.#context.signal.aborted) throw error;
      const known = error instanceof Refusal, isSure = known && !IN_DOUBT.has(error.code);
      if (!known) this.#report(error);
      const fate = way && await this.#fate(kept, way).catch((): Fate => ({ is: isSure && kept.why !== "unclear" ? "never" : "unclear" }));
      if (fate?.is === "written") return fate.answer;
      const isClear = !fate || fate.is === "never", moved = isClear && isNote(kept.to) && hasMoved(error), isPrivate = kept.drew && known && error.code === "private";
      await this.#keep(request, {
        ...before, state: "kept", why: moved ? "changed" : !isClear ? "unclear" : isPrivate ? "private" : "refused",
        says: known && !moved && !isPrivate ? { ...error.says } : null, press: isClear ? before.press : kept.press,
      });
      if (moved) throw refusal("moved");
      throw new Refusal(isClear ? "unplaced" : "uncertain", known ? error.says : answerRefusals[isClear ? "unplaced" : "uncertain"]);
    } finally { this.#writing.delete(request); }
  }

  async #recover(): Promise<void> {
    for (const row of [...this.#context.all(answers)]) {
      const { request } = row, way = wayTo(request, row);
      if (row.state !== "writing" || row.session === this.#runs.session || this.#writing.has(request)) continue;
      const fate: Fate = way ? await this.#fate(row, way).catch((): Fate => ({ is: "unclear" })) : { is: "never" };
      if (fate.is === "written") await this.#placed(request, fate.answer);
      else await this.#keep(request, { ...this.#plain(row), state: "kept", why: fate.is === "never" ? "interrupted" : "unclear" });
    }
  }
  proves(request: RequestKey, answer: Key | null): boolean { return this.#proven.has(request) && this.#proven.get(request) === answer; }
  /** Every answer that is proven to stand in its place comes through here: first the request says so, then the kept copy goes. */
  async #placed(request: RequestKey, answer: Key | null): Promise<void> {
    this.#proven.set(request, answer);
    try { await this.#record(request, caller => caller.call(settleRequest, { request, answer })); } finally { this.#proven.delete(request); }
    await this.#close(request, "placed", answer);
  }
  #plain({ text, whole, state, why, to, says, press, answer, agent, session, drew }: KeptAnswer): Kept {
    return { text, whole, state, why: why ?? null, to: to ?? null, says: says ?? null, press: press ?? null, answer: answer ?? null, agent, session, drew };
  }

  #kept(request: RequestKey): KeptAnswer {
    const row = this.#context.get(answers, request);
    if (this.#writing.has(request) || this.#drafts.has(request)) throw refusal("being-written");
    if (!row || isOver(row)) throw refusal("no-answer");
    return row;
  }
  /** `seen` names what was shown: the words, the file, its version, the blocks, and a press that ended in doubt. */
  async #seen(row: KeptAnswer): Promise<{ readonly seen: Seen; readonly to: Placement | null }> {
    const { text, whole, press = null, drew, to = null } = row, found = isNote(to) ? await this.#passage(to) : null, now = typeof found === "string" ? null : found;
    const place = isNote(to) ? now && { ...to, version: now.version, parts: now.parts } : to, isInDoubt = row.why === "unclear";
    const isDoubled = isInDoubt && isNote(place) && await this.#context.work.run({ lane: "now" }, caller => standsIn(caller, place, text));
    const lost = isInDoubt || !isNote(to) ? null : typeof found === "string" ? found : now && now.over !== null && isStill(to, now) ? "unsure" : null;
    return { to: place, seen: {
      text, whole, why: lost ?? row.why ?? null, says: lost ? worded({ why: lost, says: null, drew }) : row.says ?? null, how: to?.how ?? null,
      was: isNote(to) ? to.was : null, now: now && (now.over === null ? wordsOf(now) : `${now.over}\n\n${wordsOf(now)}`),
      seen: place && !isDoubled && wayTo("request:any", { to: place, text }) ? digest(JSON.stringify([text, place, press])) : null,
    } };
  }

  readonly operations = {
    keepAnswer: (tx: Tx, { request, as }: Of<typeof keepAnswer.input>): void => {
      if (!this.#recording.has(request)) throw refusal("not-allowed");
      if (tx.get(answers, request)) tx.change(answers, request, as);
      else tx.create(answers, as, { key: request });
    },
    dropAnswer: (tx: Tx, { request }: Of<typeof dropAnswer.input>): void => {
      const row = tx.get(answers, request);
      if (this.#writing.has(request) || this.#drafts.has(request)) throw refusal("being-written");
      if (!row || isOver(row)) throw refusal("no-answer");
      tx.change(answers, request, { ...EMPTY, state: "dropped" });
    },
    viewAnswer: async ({ request }: Of<typeof viewAnswer.input>): Promise<Seen> => (await this.#seen(this.#kept(request))).seen,
    placeAnswer: {
      run: async ({ request, seen }: Of<typeof placeAnswer.input>, turn: Speaker): Promise<Of<typeof placeAnswer.output>> => {
        const before = this.#kept(request), { to, seen: now } = await this.#seen(before);
        if (now.seen === null) throw refusal("no-place");
        if (now.seen !== seen) throw refusal("moved");
        this.#kept(request);
        const kept: Kept = { ...this.#plain(before), to, state: "writing", says: null, press: seen, session: this.#runs.session };
        const answer = await this.#write(request, kept, { signal: turn.signal, isLive: () => !turn.signal.aborted, from: turn }, this.#plain(before));
        await this.#placed(request, answer).catch(error => this.#report(error));
        return { answer };
      },
    },
  };
}
