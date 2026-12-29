import { cannot, isActive, requests, settleRequest, type Handoff, type Why } from "../../contracts/agent.ts";
import {
  answerRefusals, answers, drawsOnPrivate, dropAnswer, keepAnswer, keptWhys, placeAnswer, viewAnswer, type Answering, type Draft, type KeptAnswer, type KeptWhy, type NotePlacement, type Placement, type TakeBack,
} from "../../contracts/answer.ts";
import { comments, threadOf, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import { privacy, type ContextPacket, type PrivacyClassifier } from "../../contracts/context.ts";
import { getBlocks } from "../../contracts/docmodel.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { agentEntry, digest, leaving, Refusal, type Context, type Gesture, type Item, type Key, type Of, type Speaker, type Tx, type Words } from "../../kernel/index.ts";
import { hasMoved, isNote, isStill, isWhole, passageAt, wordsOf } from "./note.ts";
import { over, type Runs } from "./requests.ts";
import { wayTo, type Fate, type Undo, type Way } from "./ways.ts";

type Kept = Of<typeof keepAnswer.input>["as"];
type Seen = Of<typeof viewAnswer.output>;
type Show = Parameters<Answering["follow"]>[1];
interface Turn { readonly signal: AbortSignal; readonly isLive: () => boolean; readonly from: Speaker; readonly press?: Gesture | undefined }

const TRIES = 3, SAVES_AFTER = 3_000;
const EMPTY = { text: "", inverse: null, to: null, why: null, says: null, press: null } as const;
const IN_DOUBT: ReadonlySet<string> = new Set(["failed", "not-saved", "uncertain", "conflict"]);
const refusal = (code: keyof typeof answerRefusals): Refusal => new Refusal(code, answerRefusals[code]);
const pending = ({ state, why }: Pick<KeptAnswer, "state" | "why">): boolean => state === "writing" || state === "undoing" || state === "kept" && why === "unclear";
const joined = (a: Words, b: Words): Words => ({ zh: `${a.zh.replace(/[。.]$/, "")}。${b.zh}`, en: `${a.en.replace(/\.$/, "")}. ${b.en}` });
/** The sentence beside the button: why it waits and, whatever that is, that it draws on something private. */
function worded({ why, says, drew }: Pick<Kept, "why" | "says" | "drew">): Kept["says"] {
  const first = says ?? (why && keptWhys[why]);
  return !drew || why === "private" ? says : first ? joined(first, drawsOnPrivate) : { ...drawsOnPrivate };
}

interface Growing {
  readonly handoff: Handoff;
  readonly outer: Speaker;
  text: string;
  drew: boolean;
  was: string | null;
  reading?: Promise<void>;
  finishing?: Promise<Why | null>;
}
const privateIn = (packet: ContextPacket): boolean => packet.hasPrivate || packet.sources.some(source => source.private);

export class Answers implements Answering {
  readonly #context: Context;
  readonly #runs: Pick<Runs, "session" | "outerOf">;
  readonly #drafts = new Map<RequestKey, Growing>();
  readonly #watching = new Map<RequestKey, Set<Show>>();
  readonly #undos = new Map<RequestKey, Undo>();
  readonly #writing = new Set<RequestKey>();
  readonly #recording = new Set<RequestKey>();
  #classifiers: readonly Item<Record<never, never>, PrivacyClassifier>[] = [];
  readonly #proven = new Map<RequestKey, Key | null>();

  constructor(context: Context, runs: Pick<Runs, "session" | "outerOf">) {
    this.#context = context;
    this.#runs = runs;
    context.hear(leaving, async () => {
      for (const draft of this.#drafts.values()) if (!draft.finishing && !draft.handoff.signal.aborted) await this.#breakOff(draft);
    });
    context.items(privacy, all => { this.#classifiers = all; });
    context.work.once("answers", "soon", async () => {
      for (const row of context.all(answers)) if (row.session !== runs.session && pending(row)) await this.#ready(row.request);
    });
  }

  begin(handoff: Handoff, packet?: ContextPacket): Draft {
    const { request, signal } = handoff, outer = this.#runs.outerOf(handoff);
    if (!outer || signal.aborted || this.#drafts.has(request) || !this.#isLive(handoff)) throw cannot("over");
    const draft: Growing = { handoff, outer, text: "", drew: !!packet && privateIn(packet), was: handoff.ask.about[0].words };
    this.#drafts.set(request, draft);
    draft.reading = this.#readAsked(draft);
    draft.reading.catch(error => this.#report(error));
    void over(signal).then(async () => {
      this.#drafts.delete(request);
      this.#tell(request, null);
      if (!this.#context.signal.aborted && !draft.finishing) await this.#breakOff(draft);
    }).catch(error => this.#report(error));
    return {
      get text() { return draft.text; },
      read: packet => { draft.drew ||= privateIn(packet); },
      say: whole => { if (!draft.finishing && !signal.aborted) this.#tell(request, draft.text = whole); },
      finish: () => draft.finishing ??= signal.aborted ? Promise.resolve("not-placed") : this.#finish(draft),
    };
  }

  follow(request: RequestKey, show: Show): () => void {
    const all = this.#watching.get(request) ?? new Set<Show>();
    this.#watching.set(request, all.add(show));
    this.#show(show, this.#drafts.get(request)?.text ?? null);
    return () => { if (all.delete(show) && !all.size && this.#watching.get(request) === all) this.#watching.delete(request); };
  }
  async undoing(request: RequestKey, caller: Speaker): Promise<TakeBack | null> {
    const row = await this.#ready(request), undo = this.#undos.get(request);
    if (!undo || row?.state !== "placed") return null;
    try { await undo(caller); } catch (error) { if (error instanceof Refusal) return null; throw error; }
    return async press => {
      const live = this.#undos.get(request), current = this.#context.get(answers, request);
      if (!live || current?.state !== "placed") throw refusal("no-answer");
      const inverse = await live(caller);
      if (this.#undos.get(request) !== live || this.#context.get(answers, request)?.$.revision !== current.$.revision) throw refusal("no-answer");
      await this.#settle(request, { ...this.#plain(current), state: "undoing", inverse, session: this.#runs.session }, { from: caller, signal: caller.signal, isLive: () => true, press });
    };
  }
  forget(old: readonly RequestKey[]): void { for (const request of old) this.#undos.delete(request); }
  #tell(request: RequestKey, whole: string | null): void { for (const show of [...this.#watching.get(request) ?? []]) this.#show(show, whole); }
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
  #keptOf({ handoff: { ask }, outer, text, was, drew }: Growing, more: Partial<Kept>): Kept {
    const { agent } = outer.by, to = this.#placementOf(ask);
    if (!agent) throw cannot("unavailable");
    return {
      text, whole: true, state: "writing", why: null, to: isNote(to) && !isWhole(to) ? { ...to, was } : to, says: null, press: null, answer: null, session: this.#runs.session,
      agent: { id: agent.id, model: agent.model ?? null, session: agent.session ?? null }, drew: drew || this.#context.use(agentEntry).drew(outer), ...more,
    };
  }

  async #breakOff(draft: Growing): Promise<void> {
    if (draft.text.trim()) await this.#keep(draft.handoff.request, this.#keptOf(draft, { whole: false, state: "kept", why: "broken" }));
  }

  async #finish(draft: Growing): Promise<Why | null> {
    if (!draft.text.trim()) return "no-answer";
    const { handoff } = draft, { request } = handoff;
    let row = this.#keptOf(draft, {});
    try { await draft.reading; row = await this.#fresh(this.#keptOf(draft, {})); }
    catch (error) {
      if (!(error instanceof Refusal)) this.#report(error);
      row = { ...row, state: "kept", why: "refused", says: error instanceof Refusal ? error.says : null };
    }
    await this.#keep(request, row);
    try {
      await handoff.publish(async signal => {
        if (row.why === "asks") return null;
        if (row.why) throw refusal("unplaced");
        return this.#settle(request, row, { signal, isLive: () => this.#isPublishing(handoff), from: draft.outer });
      });
      return null;
    } catch (error) {
      const now = this.#context.get(answers, request);
      if (now?.state === "writing" && !now.why) await this.#settle(request, this.#plain(now));
      if (!(error instanceof Refusal)) throw error;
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
      for (let tries = 1; ; tries++) try { return await this.#context.work.run({ lane: "now" }, async caller => { await call(caller); }); }
      catch (error) { if (tries === TRIES || this.#context.signal.aborted || error instanceof Refusal && !["stale", "failed"].includes(error.code)) throw error; }
    } finally { this.#recording.delete(request); }
  }
  #keep(request: RequestKey, as: Kept): Promise<void> { return this.#record(request, caller => caller.call(keepAnswer, { request, as: { ...as, says: as.state === "kept" ? worded(as) : null } })); }
  #as({ id, model, session }: Kept["agent"], way: Way, { signal, isLive, from }: Turn): Speaker {
    return this.#context.use(agentEntry).open({
      agent: { id, ...(model !== null && { model }), ...(session !== null && { session }) }, from, signal,
      bounds: ({ operation }) => isLive() && way.allows.includes(operation) ? { yes: true } : { yes: false, code: "over", says: answerRefusals.unplaced },
    });
  }
  async #private(run: Speaker, to: Kept["to"]): Promise<boolean> {
    if (!isNote(to) || !this.#classifiers.length) return false;
    const file = to.place.split("/", 1)[0] as Key, { out: { path } } = await run.call(getBlocks, { file, budget: 200 });
    for (const item of this.#classifiers) if (await (item.code ?? await item.load()).classify(file, path) !== "private") return false;
    return true;
  }
  proves(request: RequestKey, answer: Key | null): boolean { return this.#proven.has(request) && this.#proven.get(request) === answer; }

  async #settle(request: RequestKey, row: Kept, turn?: Turn): Promise<Key | null> {
    if (this.#writing.has(request)) throw refusal("being-written");
    this.#writing.add(request);
    const way = wayTo(request, row), undo = row.state === "undoing", pause = (): Promise<void> => new Promise(done => this.#context.work.after(SAVES_AFTER, `save:${request}`, () => done()));
    let fate: Fate | undefined, failure: Refusal | undefined;
    try {
      if (turn) {
        if (undo || row.press) await this.#keep(request, row);
        try {
          if (!way) throw refusal("no-place");
          const run = undo ? turn.from : this.#as(row.agent, way, turn);
          if (!undo && !row.press && row.drew && !await this.#private(run, row.to)) throw new Refusal("private", keptWhys.private);
          fate = await way.put(run, pause, turn.press);
        } catch (error) {
          if (error instanceof Refusal) failure = error;
          else this.#report(error);
        }
      }
      if (!fate) {
        const sure = failure && !IN_DOUBT.has(failure.code);
        try {
          fate = !way ? { is: "never" } : await this.#context.work.run({ lane: "now" }, from =>
            way.became(undo ? from : this.#as(row.agent, way, { from, signal: from.signal, isLive: () => true })));
        } catch (error) {
          if (!(error instanceof Refusal)) this.#report(error);
          fate = { is: sure ? "never" : "unclear" };
        }
      }
      if (fate.is === "unclear") {
        if (row.why !== "unclear" || row.state === "kept") await this.#keep(request, { ...row, state: undo ? "undoing" : "writing", why: "unclear" });
        if (turn) throw refusal("uncertain");
      } else if (undo) {
        const done = fate.is === "written";
        if (done) this.#undos.delete(request);
        await this.#keep(request, { ...row, ...EMPTY, state: done ? "undone" : "placed", answer: done ? null : row.answer });
        if (!done && turn) throw failure ?? refusal("unplaced");
      } else if (fate.is === "written") {
        const { answer } = fate;
        if (fate.undo) this.#undos.set(request, fate.undo);
        this.#proven.set(request, answer);
        try { await this.#record(request, caller => caller.call(settleRequest, { request, answer })); } finally { this.#proven.delete(request); }
        await this.#keep(request, { ...row, ...EMPTY, state: "placed", answer, drew: false });
        return answer;
      } else {
        const moved = isNote(row.to) && hasMoved(failure);
        const why = !turn ? "interrupted" : moved ? "changed" : row.drew && failure?.code === "private" ? "private" : "refused";
        await this.#keep(request, { ...row, state: "kept", why, press: null, says: why === "refused" && failure ? failure.says : null });
        if (turn) throw refusal(moved ? "moved" : "unplaced");
      }
      return null;
    } finally { this.#writing.delete(request); }
  }

  async #ready(request: RequestKey): Promise<KeptAnswer | undefined> {
    const row = this.#context.get(answers, request);
    if (row && pending(row) && !this.#writing.has(request) && !this.#drafts.has(request)) await this.#settle(request, this.#plain(row));
    return this.#context.get(answers, request);
  }
  #plain({ text, whole, state, why, to, says, press, answer, agent, session, drew, inverse }: KeptAnswer): Kept {
    return { inverse: inverse ?? null, text, whole, state, why: why ?? null, to: to ?? null, says: says ?? null, press: press ?? null, answer: answer ?? null, agent, session, drew };
  }

  #kept(request: RequestKey, row = this.#context.get(answers, request)): KeptAnswer {
    if (this.#writing.has(request) || this.#drafts.has(request) || row && pending(row)) throw refusal("being-written");
    if (row?.state !== "kept") throw refusal("no-answer");
    return row;
  }
  /** `seen` names what was shown: the words, the file, its version, the blocks, and a press that ended in doubt. */
  async #seen(row: KeptAnswer): Promise<{ readonly seen: Seen; readonly to: Placement | null }> {
    const { text, whole, press = null, drew, to = null } = row, found = isNote(to) ? await this.#passage(to) : null, now = typeof found === "string" ? null : found;
    const place = isNote(to) ? now && { ...to, version: now.version, parts: now.parts } : to;
    const lost = !isNote(to) ? null : typeof found === "string" ? found : now && now.over !== null && isStill(to, now) ? "unsure" : null;
    return { to: place, seen: {
      text, whole, why: lost ?? row.why ?? null, says: lost ? worded({ why: lost, says: null, drew }) : row.says ?? null, how: to?.how ?? null,
      was: isNote(to) ? to.was : null, now: now && (now.over === null ? wordsOf(now) : `${now.over}\n\n${wordsOf(now)}`),
      seen: place && wayTo("request:any", { to: place, text }) ? digest(JSON.stringify([text, place, press])) : null,
    } };
  }

  readonly operations = {
    keepAnswer: (tx: Tx, { request, as }: Of<typeof keepAnswer.input>): void => {
      if (!this.#recording.has(request)) throw refusal("not-allowed");
      if (tx.get(answers, request)) tx.change(answers, request, as);
      else tx.create(answers, as, { key: request });
    },
    dropAnswer: (tx: Tx, { request }: Of<typeof dropAnswer.input>): void => {
      this.#kept(request, tx.get(answers, request));
      tx.change(answers, request, { text: "", to: null, why: null, says: null, press: null, state: "dropped" });
    },
    viewAnswer: async ({ request }: Of<typeof viewAnswer.input>): Promise<Seen> => (await this.#seen(this.#kept(request, await this.#ready(request)))).seen,
    placeAnswer: {
      run: async ({ request, seen }: Of<typeof placeAnswer.input>, turn: Speaker): Promise<Of<typeof placeAnswer.output>> => {
        const before = this.#kept(request, await this.#ready(request)), { to, seen: now } = await this.#seen(before);
        if (now.seen === null) throw refusal("no-place");
        if (now.seen !== seen) throw refusal("moved");
        if (this.#kept(request).$.revision !== before.$.revision) throw refusal("moved");
        const kept: Kept = { ...this.#plain(before), to, state: "writing", says: null, press: seen, session: this.#runs.session };
        const answer = await this.#settle(request, kept, { signal: turn.signal, isLive: () => !turn.signal.aborted, from: turn });
        return { answer };
      },
    },
  };
}
