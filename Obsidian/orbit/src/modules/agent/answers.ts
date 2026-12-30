import { BUILT_IN, cannot, isActive, requests, settleRequest, type Handoff, type Why } from "../../contracts/agent.ts";
import {
  answerRefusals, answers, canRetryUndo, confirmAnswer, drawsOnPrivate, dropAnswer, keepAnswer, keptWhys, placeAnswer, viewAnswer, type Answering, type AnswerSource, type Draft, type KeptAnswer, type KeptWhy, type NotePlacement, type Placement, type TakeBack,
} from "../../contracts/answer.ts";
import { isTeamTurn } from "../../contracts/alphaino.ts";
import { comments, threads, visibleComment, visibleThread, type CommentKey, type ThreadKey } from "../../contracts/comment.ts";
import { itemRules, type ItemRule } from "../../contracts/comment-items.ts";
import { privacy, type ContextPacket, type PrivacyClassifier } from "../../contracts/context.ts";
import { blocksChanged, getBlocks, growingAnswers, patchNote, type GrowingAnswers } from "../../contracts/docmodel.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { agentEntry, digest, filesChanged, leaving, Refusal, type Context, type Eye, type Gesture, type Item, type Key, type Of, type Revision, type Speaker, type Tx, type Words } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { onNoteEditor } from "../../ui/note-layer/index.ts";
import { NoteOverlay, type OverlayAnchor } from "./live-overlay.ts";
import { checkNote, fileOf, hasMoved, isNote, isStill, isWhole, noteTarget, passageAt, previewNote, wordsOf } from "./note.ts";
import { over, type Runs } from "./requests.ts";
import { wayTo, type Fate, type Undo, type Way } from "./ways.ts";

type Kept = Of<typeof keepAnswer.input>["as"];
type Seen = Of<typeof viewAnswer.output>;
type Show = Parameters<Answering["follow"]>[1];
type Confirmation = Of<typeof confirmAnswer.input> & { readonly from: Speaker; readonly row: KeptAnswer };
interface Turn { readonly signal: AbortSignal; readonly isLive: () => boolean; readonly stillShared?: (() => boolean) | undefined; readonly from: Speaker; readonly press?: Gesture | undefined; readonly expect?: Revision }

const TRIES = 3;
const PREVIEW_INTERVAL = 250;
const EMPTY = { text: "", sources: [], inverse: null, to: null, why: null, says: null, press: null } as const;
const IN_DOUBT: ReadonlySet<string> = new Set(["failed", "not-saved", "uncertain", "conflict"]);
const refusal = (code: keyof typeof answerRefusals): Refusal => new Refusal(code, answerRefusals[code]);
const pending = ({ state, why }: Pick<KeptAnswer, "state" | "why">): boolean => state === "writing" || state === "undoing" || state === "kept" && why === "unclear";
const joined = (a: Words, b: Words): Words => ({ zh: `${a.zh.replace(/[。.]$/, "")}。${b.zh}`, en: `${a.en.replace(/\.$/, "")}. ${b.en}` });
function worded({ why, says, drew }: Pick<Kept, "why" | "says" | "drew">): Kept["says"] {
  const first = says ?? (why && keptWhys[why]);
  return !drew || why === "private" ? first : first ? joined(first, drawsOnPrivate) : { ...drawsOnPrivate };
}

interface Growing {
  readonly handoff: Handoff;
  readonly outer: Speaker;
  text: string;
  shown: string;
  queued: boolean;
  saving?: Promise<void>;
  drew: boolean;
  readonly sources: Set<AnswerSource>;
  to: Placement | null;
  anchor?: OverlayAnchor | null;
  overlay?: NoteOverlay;
  reading?: Promise<void | { error: unknown }>;
  finishing?: Promise<Why | null>;
}
const privateIn = (packet: ContextPacket): boolean => packet.hasPrivate || packet.sources.some(source => source.private);

export class Answers implements Answering {
  readonly #context: Context;
  readonly #runs: Pick<Runs, "session" | "outerOf">;
  readonly #drafts = new Map<RequestKey, Growing>();
  readonly #watching = new Map<RequestKey, Set<Show>>();
  readonly #overlayWatchers = new Map<RequestKey, Set<(active: boolean) => void>>();
  readonly #activeOverlays = new Set<RequestKey>();
  readonly #undos = new Map<RequestKey, { prepare: Undo; saved: Kept }>();
  readonly #writing = new Set<RequestKey>();
  readonly #unsettled = new Set<RequestKey>();
  readonly #changed = new Set<RequestKey>();
  readonly #recording = new Map<RequestKey, Kept | Key | null>();
  #classifiers: readonly Item<Record<never, never>, PrivacyClassifier>[] = [];
  #itemRules: readonly Item<{ readonly kind: string }, ItemRule>[] = [];
  #growing: readonly Item<Record<never, never>, GrowingAnswers>[] = [];
  #overlaySeq = 0;

  constructor(context: Context, runs: Pick<Runs, "session" | "outerOf">) {
    this.#context = context;
    this.#runs = runs;
    context.hear(leaving, async () => {
      for (const draft of this.#drafts.values()) {
        draft.overlay?.drop();
        if (!draft.finishing && !draft.handoff.signal.aborted) await this.#savePreview(draft);
      }
    });
    context.defer(() => {
      for (const draft of this.#drafts.values()) draft.overlay?.drop();
    });
    context.items(privacy, all => { this.#classifiers = all; });
    context.items(itemRules, all => { this.#itemRules = all; });
    context.defer(context.items(growingAnswers, all => { this.#growing = all; }));
    const changed = () => {
      for (const request of this.#unsettled) this.#changed.add(request);
      if (this.#changed.size) this.#retry();
    };
    context.hear(filesChanged, changed);
    context.hear(blocksChanged, () => {
      for (const draft of this.#drafts.values()) draft.overlay?.dropLost();
    });
    context.defer(onNoteEditor(changed, changed));
    context.work.once("answers", "soon", async () => {
      if (!await this.#attached()) return;
      for (const row of context.all(answers)) if (row.session !== runs.session) {
        if (pending(row)) await this.#ready(row.request);
        else if (row.why === "broken") this.resumePlacement(row.request);
      }
    });
  }

  #attached(): Promise<boolean> {
    const ui = this.#context.has(screens) ? this.#context.use(screens) : undefined;
    if (!ui?.whenAttached || this.#context.signal.aborted) return Promise.resolve(!this.#context.signal.aborted);
    return new Promise(resolve => {
      let done = false, stop: (() => void) | undefined;
      const finish = (yes: boolean): void => {
        if (done) return;
        done = true;
        stop?.();
        resolve(yes);
      };
      stop = ui.whenAttached!(session => finish(!session.aborted));
      if (done) stop?.();
      else this.#context.defer(() => finish(false));
    });
  }

  #retry(): void {
    this.#context.work.once("check-answers", "soon", async () => {
      for (const request of [...this.#changed]) {
        if (this.#drafts.has(request) || this.#writing.has(request)) continue;
        this.#changed.delete(request);
        await this.#ready(request);
      }
    });
  }

  begin(handoff: Handoff, packet?: ContextPacket): Draft {
    const { request, signal } = handoff, outer = this.#runs.outerOf(handoff);
    if (!outer || this.#drafts.has(request) || !this.#isLive(handoff)) throw cannot("over");
    const to = this.#placementOf(handoff.ask), draft: Growing = { handoff, outer, text: "", shown: "", queued: false, sources: new Set(), drew: false, to };
    const read = (packet: ContextPacket) => {
      const wasPrivate = draft.drew;
      draft.drew ||= privateIn(packet);
      if (!wasPrivate && draft.drew) draft.overlay?.checkPrivacy();
      const threads = new Set<ThreadKey>();
      for (const { address } of packet.sources) {
        if (address.startsWith("thread:")) threads.add(address as ThreadKey);
        else if (address.startsWith("comment:")) {
          const parent = visibleComment(this.#context, address as CommentKey)?.thread;
          if (parent) threads.add(parent);
        } else if (!address.startsWith("task:")) continue;
        draft.sources.add(address as AnswerSource);
      }
      if (threads.size) for (const comment of this.#context.all(comments)) {
        if (comment.thread && threads.has(comment.thread)) draft.sources.add(comment.comment);
      }
      for (const thread of threads) draft.sources.add(thread);
    };
    if (packet) read(packet);
    this.#drafts.set(request, draft);
    if (isNote(to)) {
      if (isWhole(to)) {
        draft.anchor = { file: fileOf(to.place), at: "", where: "end" };
      } else {
        draft.reading = this.#passage(to).then(found => {
          if (typeof found !== "string") {
            if (to.was === null || found.version === to.since || isStill(to, found)) draft.to = { ...to, was: wordsOf(found) };
            const last = found.parts.at(-1);
            draft.anchor = found.over === null && last
              ? { file: fileOf(to.place), at: last.at, since: found.version, where: "after" }
              : null;
          } else {
            draft.anchor = null;
          }
        }, (error: unknown) => {
          draft.anchor = null;
          return { error };
        });
      }
      draft.overlay = new NoteOverlay({
        signal,
        nextKey: () => `live:${handoff.run}:${++this.#overlaySeq}`,
        growing: () => this.#growingAnswers(),
        anchor: async () => {
          if (isWhole(to)) return { file: fileOf(to.place), at: "", where: "end" };
          await draft.reading;
          return draft.anchor ?? null;
        },
        canShow: async () => {
          if (signal.aborted || this.#context.signal.aborted) return false;
          if (this.#context.get(requests, request)?.from) return false;
          if (draft.drew || this.#context.use(agentEntry).drew(draft.outer)) {
            if (this.#context.workspace.kind === "team") {
              const local = await this.#context.work.run({ lane: "now", signal }, from => this.#localOnly(to, from)).catch(() => false);
              if (!local) return false;
            }
          }
          return true;
        },
        canEdit: (caller, anchor) => {
          try {
            const edit = to.how === "instead" && anchor.at
              ? { do: "replace" as const, at: anchor.at, text: "" }
              : { do: "insert" as const, ...(anchor.at && { at: anchor.at }), where: anchor.where, text: "" };
            return caller.may(patchNote, { file: anchor.file, ...(anchor.since !== undefined && { since: anchor.since }), edits: [edit] }).yes;
          } catch {
            return false;
          }
        },
        openCaller: () => this.#openOverlayCaller(draft),
        onActive: active => this.#tellOverlay(request, active),
      });
    }
    const abortWatch = draft.overlay && !signal.aborted ? AbortSignal.any([signal]) : null;
    if (abortWatch) abortWatch.onabort = () => { draft.overlay?.drop(); };
    void over(signal).then(async () => {
      if (abortWatch) abortWatch.onabort = null;
      draft.overlay?.drop();
      this.#context.work.forget(`preview:${request}`);
      try { if (!draft.finishing) await this.#savePreview(draft); }
      finally {
        this.#drafts.delete(request);
        this.#tell(request, null);
        if (!draft.finishing) this.resumePlacement(request);
        if (this.#changed.has(request) && !this.#context.signal.aborted) this.#retry();
      }
    }).catch(error => this.#report(error));
    return {
      get text() { return draft.text; },
      read,
      say: whole => {
        if (draft.finishing || signal.aborted) return;
        draft.text = whole;
        this.#queuePreview(draft);
        draft.overlay?.update(whole);
      },
      finish: stillShared => {
        if (signal.aborted) draft.overlay?.drop();
        return draft.finishing ??= signal.aborted ? Promise.resolve("not-placed") : this.#finish(draft, stillShared);
      },
    };
  }

  follow(request: RequestKey, show: Show): () => void {
    const all = this.#watching.get(request) ?? new Set<Show>();
    this.#watching.set(request, all.add(show));
    this.#show(show, this.#drafts.get(request)?.shown ?? null);
    return () => { if (all.delete(show) && !all.size && this.#watching.get(request) === all) this.#watching.delete(request); };
  }
  watchOverlay(request: RequestKey, show: (active: boolean) => void): () => void {
    this.#drafts.get(request)?.overlay?.dropLost();
    const all = this.#overlayWatchers.get(request) ?? new Set<(active: boolean) => void>();
    this.#overlayWatchers.set(request, all.add(show));
    this.#showOverlay(show, this.#activeOverlays.has(request));
    return () => { if (all.delete(show) && !all.size && this.#overlayWatchers.get(request) === all) this.#overlayWatchers.delete(request); };
  }
  async #growingAnswers(): Promise<GrowingAnswers | undefined> {
    const [item] = this.#growing;
    if (!item) return undefined;
    return item.code ?? await item.load().catch(() => undefined);
  }
  #openOverlayCaller(draft: Growing): Speaker | null {
    const { agent } = draft.outer.by;
    const { signal } = draft.handoff;
    if (!agent || signal.aborted || this.#context.signal.aborted) return null;
    try {
      return this.#context.use(agentEntry).open({
        agent,
        from: draft.outer,
        signal,
        bounds: () => !signal.aborted && !this.#context.signal.aborted
          ? { yes: true }
          : { yes: false, code: "over", says: answerRefusals.unplaced },
      });
    } catch {
      return null;
    }
  }
  #tellOverlay(request: RequestKey, active: boolean): void {
    if (active) this.#activeOverlays.add(request);
    else this.#activeOverlays.delete(request);
    for (const show of [...this.#overlayWatchers.get(request) ?? []]) this.#showOverlay(show, active);
  }
  #showOverlay(show: (active: boolean) => void, active: boolean): void {
    try { show(active); } catch (error) { this.#report(error); }
  }
  async undoing(request: RequestKey, caller: Speaker, when?: "press"): Promise<TakeBack | null> {
    const row = await this.#ready(request), undo = this.#undos.get(request);
    if (!undo || row?.state !== "placed") return null;
    if (!when) try { await undo.prepare(caller); } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      if (!canRetryUndo(error.code)) return null;
    }
    return async press => {
      const live = this.#undos.get(request), current = this.#context.get(answers, request);
      if (!live || current?.state !== "placed" || current.$.revision !== row.$.revision) throw refusal("no-answer");
      const inverse = await live.prepare(caller);
      if (this.#undos.get(request) !== live || this.#context.get(answers, request)?.$.revision !== current.$.revision) throw refusal("no-answer");
      await this.#settle(request, { ...live.saved, state: "undoing", answer: current.answer ?? null, inverse, why: null, session: this.#runs.session },
        { from: caller, signal: caller.signal, isLive: () => true, press, expect: current.$.revision });
    };
  }
  forget(old: readonly RequestKey[]): void { for (const request of old) this.#undos.delete(request); }
  #tell(request: RequestKey, whole: string | null): void { for (const show of [...this.#watching.get(request) ?? []]) this.#show(show, whole); }
  #show(show: Show, whole: string | null): void { try { show(whole); } catch (error) { this.#report(error); } }
  #report(error: unknown): void { this.#context.work.once("answer-failed", "now", () => { throw error; }); }

  #isLive({ request, run, signal }: Handoff, publishing = false): boolean {
    const row = this.#context.get(requests, request);
    return !signal.aborted && row?.run === run && (publishing ? row.state === "publishing" : isActive(row.state));
  }

  #placementOf({ about, answer }: Ask): Placement | null {
    const [{ on, seen, words }] = about, isNote = answer !== "reply", unread = { was: on.to === "place" ? words : null, version: null, parts: [] };
    switch (on.to) {
      case "place": return isNote ? { how: answer, place: on.place, since: seen, ...unread } : { how: "comment", on: { at: on.place, since: seen ?? "" } };
      case "file": return isNote ? { how: answer, place: on.file, since: null, ...unread } : { how: "comment", on: { item: on.file } };
      case "item": {
        const { item } = on;
        if (item.startsWith("turn:")) return { how: "turn", turn: item as Key<"turn"> };
        if (item.startsWith("thread:")) {
          const row = visibleThread(this.#context, item as ThreadKey);
          return row ? { how: "reply", thread: row.thread, after: null } : null;
        }
        if (!item.startsWith("comment:")) return { how: "comment", on: { item } };
        const row = visibleComment(this.#context, item as CommentKey);
        return row?.thread ? { how: "reply", thread: row.thread, after: row.comment } : null;
      }
      case "tool": throw cannot("unavailable");
    }
  }
  #passage(to: NotePlacement): ReturnType<typeof passageAt> {
    return this.#context.work.run({ lane: "now" }, caller => passageAt(caller, to));
  }
  #keptOf({ outer, text, to, drew, sources }: Growing, more: Partial<Kept>): Kept {
    const { agent } = outer.by;
    if (!agent) throw cannot("unavailable");
    return {
      text, sources: [...sources], whole: true, state: "writing", why: null, to, says: null, press: null, answer: null, session: this.#runs.session,
      agent: { id: agent.id, model: agent.model ?? null, session: agent.session ?? null }, drew: drew || this.#context.use(agentEntry).drew(outer), ...more,
    };
  }

  #queuePreview(draft: Growing): void {
    if (draft.queued || draft.saving || draft.finishing || draft.handoff.signal.aborted) return;
    draft.queued = true;
    this.#context.work.after(draft.shown ? PREVIEW_INTERVAL : 0, `preview:${draft.handoff.request}`, async () => {
      draft.queued = false;
      await this.#savePreview(draft);
    });
  }

  async #savePreview(draft: Growing): Promise<void> {
    while (draft.saving) await draft.saving;
    const { text, handoff: { request, signal } } = draft;
    if (this.#context.signal.aborted || draft.finishing || text === draft.shown || !text.trim()) return;
    const row = this.#keptOf(draft, { whole: false, state: "kept", why: "broken" });
    draft.saving = this.#keep(request, row).then(() => {
      draft.shown = text;
      if (!signal.aborted) this.#tell(request, text);
    }, error => { if (!this.#context.signal.aborted) this.#report(error); });
    await draft.saving;
    delete draft.saving;
    if (draft.text !== text) this.#queuePreview(draft);
  }

  resumePlacement(request: RequestKey): void {
    if (this.#context.signal.aborted || this.#drafts.has(request) || this.#context.get(answers, request)?.why !== "broken") return;
    this.#context.work.once(`partial:${request}`, "now", async from => {
      if (!await this.#attached()) return;
      const row = this.#context.get(answers, request), asked = this.#context.get(requests, request);
      if (row?.state !== "kept" || row.why !== "broken" || row.whole || !asked || !["stopped", "failed"].includes(asked.state) ||
        asked.from || row.to?.how === "turn" && isTeamTurn(row.to.turn) || row.agent.id !== BUILT_IN || !asked.run || row.agent.session !== asked.run || this.#writing.has(request)) return;
      if (!await this.#localOnly(row.to, from)) return;
      let ready = await this.#fresh({ ...this.#plain(row), state: "writing", why: null, says: null });
      if (ready.state === "kept") return this.#keep(request, ready, row.$.revision);
      if (isNote(ready.to)) {
        const to = await previewNote(from, ready.to, ready.text);
        if (!to || to.closing) return this.#keep(request, { ...ready, state: "kept", why: to ? "close" : "unsafe" }, row.$.revision);
        ready = { ...ready, to };
      }
      try {
        await this.#settle(request, ready, { signal: from.signal, from, isLive: () => !from.signal.aborted, expect: row.$.revision });
      } catch (error) {
        if (!(error instanceof Refusal) || !["unplaced", "moved", "uncertain", "no-place", "stale", "off"].includes(error.code)) throw error;
      }
    });
  }

  async #finish(draft: Growing, stillShared?: () => boolean): Promise<Why | null> {
    try {
      if (draft.handoff.crew) draft.text = await draft.handoff.crew.join(draft.text);
      if (!draft.text.trim()) return "no-answer";
      const { handoff } = draft, { request } = handoff;
      this.#context.work.forget(`preview:${request}`);
      await draft.saving;
      let row: Kept;
      try {
        const problem = await draft.reading;
        if (problem) throw problem.error;
        row = await this.#fresh(this.#keptOf(draft, {}));
      }
      catch (error) {
        if (!(error instanceof Refusal)) this.#report(error);
        row = this.#keptOf(draft, { state: "kept", why: "refused", says: error instanceof Refusal && error.code !== "off" ? error.says : null });
      }
      await this.#keep(request, row);
      if (!handoff.signal.aborted && row.text !== draft.shown) this.#tell(request, draft.shown = row.text);
      draft.overlay?.drop();
      try {
        await handoff.publish(async signal => {
          if (row.why === "asks") return null;
          if (row.why) throw refusal("unplaced");
          return this.#settle(request, row, { signal, isLive: () => this.#isLive(handoff, true), stillShared, from: draft.outer });
        });
        return null;
      } catch (error) {
        const now = this.#context.get(answers, request);
        if (now?.state === "writing" && !now.why) await this.#settle(request, this.#plain(now));
        if (!(error instanceof Refusal)) throw error;
        return error.code === "uncertain" ? "unclear" : "not-placed";
      }
    } finally {
      draft.overlay?.drop();
    }
  }

  #gone(to: Kept["to"]): boolean {
    return !to || to.how === "reply" && (!visibleThread(this.#context, to.thread) || !!to.after && visibleComment(this.#context, to.after)?.thread !== to.thread);
  }
  #removed(sources: Kept["sources"]): boolean {
    return !!sources?.some(key => key.startsWith("thread:") ? !visibleThread(this.#context, key as ThreadKey)
      : key.startsWith("comment:") ? !visibleComment(this.#context, key as CommentKey) : !this.#context.get(tasks, key as TaskKey));
  }

  async #fresh(kept: Kept): Promise<Kept> {
    const { to } = kept, wait = (why: KeptWhy): Kept => ({ ...kept, state: "kept", why });
    if (this.#gone(to)) return wait("gone");
    if (this.#removed(kept.sources)) return wait("removed");
    if (!isNote(to)) return kept;
    const now = await this.#passage(to);
    if (typeof now === "string") return wait(now);
    if (!isWhole(to) && !isStill(to, now)) return wait("changed");
    if (now.over !== null) return wait("unsure");
    const fresh = { ...kept, to: { ...to, version: now.version, parts: now.parts } };
    return to.how === "instead" ? { ...fresh, state: "kept", why: "asks" } : fresh;
  }

  async #record(request: RequestKey, value: Kept | Key | null, expect?: Revision): Promise<void> {
    this.#recording.set(request, value);
    try {
      for (let tries = 1; ; tries++) try {
        return await this.#context.work.run({ lane: "now", from: this.#context.own }, async caller => {
          if (value && typeof value === "object") await caller.call(keepAnswer, { request, as: value }, expect ? { expect } : {});
          else await caller.call(settleRequest, { request, answer: value });
        });
      } catch (error) { if (tries === TRIES || this.#context.signal.aborted || error instanceof Refusal && !["stale", "failed"].includes(error.code)) throw error; }
    } finally { this.#recording.delete(request); }
  }
  #keep(request: RequestKey, as: Kept, expect?: Revision): Promise<void> { return this.#record(request, { ...as, says: as.state === "kept" ? worded(as) : null }, expect); }
  #as({ id, model, session }: Kept["agent"], way: Way, { signal, isLive, stillShared, from }: Turn): Speaker {
    return this.#context.use(agentEntry).open({
      agent: { id, ...(way.chat !== "team" && model !== null && { model }), ...(session !== null && { session }) }, from, signal,
      ...way.chat === "private" && { answer: { at: "own-chat" as const } },
      bounds: ({ operation }) => isLive() && way.allows.includes(operation) && stillShared?.() !== false ? { yes: true } : { yes: false, code: "over", says: answerRefusals.unplaced },
    });
  }
  async #private(run: Speaker, to: Kept["to"]): Promise<boolean> {
    if (to?.how === "turn") return !isTeamTurn(to.turn);
    if (!isNote(to)) return false;
    return await this.#filePrivate(fileOf(to.place) as Key, run);
  }
  async #filePrivate(file: Key, run: Speaker): Promise<boolean> {
    if (!this.#classifiers.length) return false;
    let path: string;
    try { ({ out: { path } } = await run.call(getBlocks, { file, budget: 200 })); }
    catch { return false; }
    for (const item of this.#classifiers) if (await (item.code ?? await item.load()).classify(file, path) !== "private") return false;
    return true;
  }
  async #itemPrivate(on: Key, run: Speaker): Promise<boolean> {
    const kind = on.slice(0, on.indexOf(":"));
    const [rule, more] = this.#itemRules.filter(one => one.data.kind === kind);
    if (!rule || more) return false;
    try {
      const code = rule.code ?? await rule.load();
      const talk = code.of(on, this.#context.look(run));
      return "private" in talk && talk.private === true;
    } catch { return false; }
  }
  async #privatePlace(to: Kept["to"], run: Speaker): Promise<boolean> {
    if (!to) return false;
    if (to.how === "turn") return !isTeamTurn(to.turn);
    if (to.how === "reply") return this.#context.get(threads, to.thread)?.$.private === true;
    if (to.how === "comment") {
      const target = "at" in to.on ? fileOf(to.on.at) : to.on.item;
      return target.startsWith("file:") ? await this.#filePrivate(target as Key, run) : await this.#itemPrivate(target as Key, run);
    }
    return await this.#filePrivate(fileOf(to.place) as Key, run);
  }
  async #localOnly(to: Kept["to"], run: Speaker): Promise<boolean> {
    if (this.#context.workspace.kind !== "team") return true;
    return await this.#privatePlace(to, run);
  }
  proves(request: RequestKey, answer: Key | null): boolean { return this.#recording.get(request) === answer; }

  async #settle(request: RequestKey, row: Kept, turn?: Turn, checked?: Confirmation): Promise<Key | null> {
    if (this.#writing.has(request)) throw refusal(row.state === "undoing" ? "being-undone" : "being-written");
    const prior = this.#context.get(answers, request);
    this.#writing.add(request);
    const way = wayTo(request, row), undo = row.state === "undoing";
    const byPerson = undo || !!row.press && row.drew && isNote(row.to);
    if (isNote(row.to) || row.inverse && "file" in row.inverse) this.#unsettled.add(request);
    let fate: Fate | undefined, failure: Refusal | undefined;
    try {
      if (turn) {
        if (turn.expect) await this.#keep(request, row, turn.expect);
        try {
          if (!way) throw refusal("no-place");
          const run = byPerson ? turn.from : this.#as(row.agent, way, turn);
          if (!undo && !row.press && row.drew && !await this.#private(run, row.to)) throw new Refusal("private", keptWhys.private);
          if (!undo && this.#gone(row.to)) fate = { is: "gone" };
          else if (!undo && !row.press && (this.#removed(row.sources) || turn.stillShared?.() === false)) {
            failure = new Refusal("removed", keptWhys.removed);
            fate = { is: "never" };
          } else fate = await way.put(run, turn.press);
        } catch (error) {
          if (error instanceof Refusal) failure = error;
          else this.#report(error);
        }
      }
      if (failure?.code === "off") {
        if (undo) {
          await this.#keep(request, { ...row, state: "placed", why: null, press: null, says: null });
        } else {
          const why: KeptWhy = prior?.state === "kept" && prior.why ? prior.why : "broken";
          const says = prior?.state === "kept" && prior.why === why ? prior.says ?? null : null;
          await this.#keep(request, { ...row, state: "kept", why, says, press: null });
        }
        if (turn) throw failure;
        return null;
      }
      if (!fate && row.to?.how === "turn" && ["missing", "deleted"].includes(failure?.code ?? "")) fate = { is: "gone" };
      if (!fate && failure?.code === "private" && !undo && row.drew) fate = { is: "never" };
      if (!fate) {
        const sure = failure && !IN_DOUBT.has(failure.code);
        try {
          fate = !way ? { is: "never" } : await this.#context.work.run({ lane: "now" }, from =>
            way.became(byPerson ? from : this.#as(row.agent, way, { from, signal: from.signal, isLive: () => true })));
        } catch (error) {
          if (!(error instanceof Refusal)) this.#report(error);
          fate = { is: sure ? "never" : "unclear" };
        }
      }
      if (fate.is === "unclear" && checked && isNote(row.to)) {
        const { seen } = await checkNote(checked.from, checked.row);
        if (seen !== checked.seen || this.#context.get(answers, request)?.$.revision !== checked.row.$.revision) throw refusal("moved");
        this.#undos.delete(request);
        const file = fileOf(row.to.place);
        fate = checked.present !== undo ? { is: "written", answer: file.startsWith("file:") ? file as Key : null } : { is: "never" };
      }
      if (fate.is === "unclear") {
        if (row.why !== "unclear" || row.state === "kept") await this.#keep(request, { ...row, state: undo ? "undoing" : "writing", why: "unclear" });
        if (turn) throw refusal(undo ? "undo-uncertain" : "uncertain");
      } else if (fate.is === "gone") {
        this.#undos.delete(request);
        await this.#keep(request, { ...row, state: "kept", why: "gone", press: null, inverse: null, says: null, answer: null });
        if (turn) throw refusal("no-place");
      } else if (undo) {
        const done = fate.is === "written";
        if (done) this.#undos.delete(request);
        await this.#keep(request, { ...row, ...EMPTY, state: done ? "undone" : "placed", answer: done ? null : row.answer, drew: false });
        if (!done && turn) throw failure ?? refusal("unplaced");
      } else if (fate.is === "written") {
        const { answer } = fate;
        if (fate.undo) this.#undos.set(request, { prepare: fate.undo, saved: row });
        await this.#record(request, answer);
        await this.#keep(request, { ...row, ...EMPTY, state: "placed", answer, drew: false });
        return answer;
      } else {
        const moved = isNote(row.to) && hasMoved(failure);
        const why = checked ? "checked" : failure?.code === "removed" ? "removed" : !turn ? row.session === this.#runs.session ? "stopped" : "interrupted" : moved ? "changed" : row.drew && failure?.code === "private" ? "private" : "refused";
        await this.#keep(request, { ...row, state: "kept", why, press: null, says: why === "refused" && failure ? failure.says : null });
        if (turn) throw refusal(moved ? "moved" : "unplaced");
      }
      return null;
    } finally {
      this.#writing.delete(request);
      const current = this.#context.get(answers, request);
      if (!current || !pending(current)) {
        this.#unsettled.delete(request);
        this.#changed.delete(request);
      } else if (this.#changed.has(request) && !this.#context.signal.aborted) this.#retry();
    }
  }

  async #ready(request: RequestKey): Promise<KeptAnswer | undefined> {
    const row = this.#context.get(answers, request);
    if (row && pending(row) && !this.#writing.has(request) && !this.#drafts.has(request)) await this.#settle(request, this.#plain(row));
    return this.#context.get(answers, request);
  }
  #plain({ text, whole, state, why, to, says, press, answer, agent, session, drew, inverse, sources }: KeptAnswer): Kept {
    return { inverse: inverse ?? null, sources: sources ?? [], text, whole, state, why: why ?? null, to: isNote(to) ? noteTarget(to) : to ?? null, says: says ?? null, press: press ?? null, answer: answer ?? null, agent, session, drew };
  }

  #kept(request: RequestKey, row = this.#context.get(answers, request)): KeptAnswer {
    if (row?.state === "undoing") throw refusal(row.why === "unclear" ? "undo-uncertain" : "being-undone");
    if (row?.why === "unclear") throw refusal("uncertain");
    if (this.#writing.has(request) || this.#drafts.has(request) || row?.state === "writing") throw refusal("being-written");
    if (row?.state !== "kept") throw refusal("no-answer");
    return row;
  }
  async #seen(row: KeptAnswer): Promise<{ readonly seen: Seen; readonly to: Placement | null }> {
    const { text, whole, press = null, drew, to = null } = row, found = isNote(to) ? await this.#passage(to) : null, now = typeof found === "string" ? null : found;
    const target = this.#gone(to) ? null : isNote(to) ? now && { ...to, version: now.version, parts: now.parts } : to;
    const place = isNote(target) ? await this.#context.work.run({ lane: "now" }, caller => previewNote(caller, target, text)) : target;
    const way = place && wayTo("request:any", { to: place, text });
    const suffix = isNote(place) ? place.closing ?? "" : "";
    const removed = this.#removed(row.sources ?? undefined);
    const lost = this.#gone(to) ? "gone" : typeof found === "string" ? found : !place ? "unsafe" : removed ? "removed" : suffix ? "close" : isNote(to) && now && now.over !== null && isStill(to, now) ? "unsure" : null;
    const local = whole || await this.#localOnly(to, this.#context.own);
    return { to: place, seen: {
      text: text + suffix, whole, why: lost ?? row.why ?? null, says: lost ? worded({ why: lost, says: lost === "unsafe" || lost === "close" ? keptWhys[lost] : null, drew }) : row.says ?? null, how: to?.how ?? null,
      was: isNote(to) ? to.was : null, now: now && wordsOf(now), over: now?.over ?? null,
      seen: way && way.chat !== "team" && local ? digest(JSON.stringify([row.$.revision, text, place, press, removed])) : null,
    } };
  }

  readonly operations = {
    keepAnswer: (tx: Tx, { request }: Of<typeof keepAnswer.input>): void => {
      const as = this.#recording.get(request);
      if (!as || typeof as !== "object") throw refusal("not-allowed");
      const current = tx.get(answers, request);
      if (current?.state === "dropped" || current?.state === "undone" || current?.state === "placed" && as.state !== "undoing") throw refusal("no-answer");
      if (current) tx.change(answers, request, as);
      else tx.create(answers, as, { key: request });
    },
    confirmAnswer: {
      run: async (input: Of<typeof confirmAnswer.input>, from: Speaker): Promise<void> => {
        const row = await this.#ready(input.request);
        if (!row || row.why !== "unclear" || !isNote(row.to)) throw refusal("no-answer");
        await this.#settle(input.request, this.#plain(row), undefined, { ...input, row, from });
      },
    },
    dropAnswer: (tx: Tx, { request }: Of<typeof dropAnswer.input>): void => {
      if (!tx.readPrivate()) throw refusal("not-allowed");
      this.#kept(request, tx.get(answers, request));
      tx.change(answers, request, { text: "", sources: [], to: null, why: null, says: null, press: null, state: "dropped" });
    },
    viewAnswer: async ({ request }: Of<typeof viewAnswer.input>, eye: Eye): Promise<Seen> => {
      if (!eye.readPrivate()) throw refusal("not-allowed");
      const row = eye.get(answers, request);
      if (!row) throw refusal("no-answer");
      if (!pending(row)) return (await this.#seen(this.#kept(request, row))).seen;
      return { text: row.text, whole: row.whole, why: row.why ?? null, says: row.why === "unclear" ? answerRefusals[row.state === "undoing" ? "undo-uncertain" : "uncertain"] : null,
        how: row.to?.how ?? null, was: null, now: null, over: null, seen: null };
    },
    placeAnswer: {
      run: async ({ request, seen }: Of<typeof placeAnswer.input>, turn: Speaker): Promise<Of<typeof placeAnswer.output>> => {
        const before = this.#kept(request, await this.#ready(request)), { to, seen: now } = await this.#seen(before);
        if (now.seen === null) throw refusal("no-place");
        if (now.seen !== seen || this.#kept(request).$.revision !== before.$.revision) throw refusal("moved");
        const kept: Kept = { ...this.#plain(before), to, state: "writing", why: null, says: null, press: seen, session: this.#runs.session };
        return { answer: await this.#settle(request, kept, { signal: turn.signal, isLive: () => !turn.signal.aborted, from: turn, expect: before.$.revision }) };
      },
    },
  };
}
