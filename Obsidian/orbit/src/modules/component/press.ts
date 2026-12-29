import { acts, addRow, blockDrafts, type componentModule, type DraftKey, type PressAct, type PressHands, type PressOutcome, type ReadyAct, type RowWritten } from "../../contracts/component.ts";
import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { digest, filesChanged, Refusal, undo, type Caller, type Context, type Done, type Implementation, type Json, type NotePress, type Operation, type Stay, type Words } from "../../kernel/index.ts";
import { screens } from "../../ui/host.ts";
import { isUnsaid } from "../../ui/shell/refusal.ts";
import { Drafts } from "./drafts.ts";
import { takeBack, writeRow } from "./row.ts";

const SAYS = {
  done: { zh: "已完成：{what}", en: "Done: {what}" },
  own: { zh: "只有本人在笔记中点击才会执行。", en: "Only a person's own press does this." },
  stale: { zh: "这个块刚被修改，未执行操作，请重新查看。", en: "This block has just changed. Nothing was run; check it again." },
  left: { zh: "未执行操作。", en: "No action was run." },
  off: { zh: "这项操作当前不可用。", en: "This action is not available right now." },
  other: { zh: "上一次提交尚未保存完成，请稍候。", en: "Your previous submission is still being saved. Please wait a moment." },
  failed: { zh: "操作未完成，请重试。", en: "Action could not be completed. Try again." },
  unsure: { zh: "这次操作可能已完成，请先确认后再重试。", en: "This action may already have completed. Check before trying again." },
  undone: { zh: "已撤销。", en: "Undone." },
  undoneSoon: { zh: "已从打开的笔记中撤销，将随笔记一起保存。", en: "Removed from the open note; this change will be saved with the note." },
  kept: { zh: "之后又有修改，所以未撤销。", en: "It has been changed since, so nothing was undone." },
} satisfies Record<string, Words>;
type Why = Exclude<PressOutcome, { readonly done: true }>["why"];
const STALE = new Set(["changed", "stale", "plan-changed", "unsure", "gone", "missing", "deleted", "no-note", "no-column", "conflict"]);
const DENIED = new Set(["not-allowed", "forbidden", "off", "private", "read-only", "ask-first"]);
/** Something that reaches out may have been done although it was refused with one of these. */
const OPEN = new Set(["pending", "uncertain", "conflict", "failed"]);
/** Nobody could look yet, so the attempt simply goes again at the next chance. */
const LATER = new Set(["off", "busy", "over", "cancelled", "stopped"]);

/** Asked first is only what can't be taken back or leaves the vault, and waking somebody else's agent. Everything else runs at once and offers Undo. */
const asksFirst = (operation: Operation, agent: boolean) => agent || operation.shown === true || operation.does === "reach" && operation.id !== addRow.id;
type Form = Parameters<PressAct>[2];

/** From a press in a note to its effect. One press is one act, and an attempt outlives the app: what became of it is found out at the next start and whenever its note changes. */
export class Presses {
  readonly drafts: Drafts;
  readonly operations: Pick<Implementation<typeof componentModule>["operations"], "addRow" | "dropDraft" | "keepDraft">;
  readonly #context: Context;
  readonly #named: (id: string) => Operation | undefined;
  readonly #notes = Promise.withResolvers<ManagedNotes>();
  #acts: ReadonlyMap<string, Operation> = new Map();
  /** Forms with a press under way. A second press on the same drawing is the same act and gets the same answer. */
  readonly #under = new Map<DraftKey, { readonly key: string; readonly outcome: Promise<PressOutcome> }>();
  /** Attempts whose row this session has seen in the open note. */
  readonly #inNote = new Set<DraftKey>();
  /** Undo works also when the block that offered it was drawn anew. */
  #lasting: Stay | undefined;

  constructor(context: Context, named: (id: string) => Operation | undefined) {
    this.#context = context;
    this.#named = id => this.#acts.get(id) ?? named(id);
    this.drafts = new Drafts(context);
    this.operations = {
      addRow: { run: writeRow(() => this.#notes.promise) },
      keepDraft(tx, { draft, block, table, sent, ...row }) {
        const now = { ...row, at: new Date(context.now()).toISOString() };
        if (draft && tx.get(blockDrafts, draft)) { tx.change(blockDrafts, draft, { ...now, block, table, sent }); return { draft }; }
        return { draft: tx.create(blockDrafts, { ...now, ...(block !== null && { block }), ...(table !== null && { table }), ...(sent && { sent }) }, draft ? { key: draft } : {}) };
      },
      dropDraft(tx, { draft }) { tx.delete(blockDrafts, draft); },
    };
    context.defer(context.items(acts, items => {
      this.#acts = new Map(items.map(({ data: { operation } }) => [operation.id, operation]));
      this.#clearSoon();
    }));
    context.hear(filesChanged, async ({ files, moved }) => {
      if (moved.length) await this.drafts.moved(moved);
      const paths = new Set([...files.map(({ path }) => path), ...moved.map(({ to }) => to)]);
      if (this.drafts.all.some(row => row.sent && paths.has(row.note))) this.#clearSoon();
    });
  }

  /** The notes of this module, once docmodel has given them. */
  take(notes: ManagedNotes): void { this.#notes.resolve(notes); }

  /** At the start of the app, and when the device wakes. */
  begin(): void {
    this.#clearSoon();
    this.#context.work.once("sweep", "idle", turn => this.drafts.sweep(async note => {
      try { return (await (await this.#notes.promise).read({ file: note }, turn)).text; }
      catch (error) { if (error instanceof Refusal && error.code === "no-note") return null; throw error; }
    }));
  }

  readonly press: PressAct = async (act, pressed, form, hands) => {
    if (!pressed) return this.#no("person-only", SAYS.own);
    if (act.blocked !== undefined) return { done: false, why: "not-allowed", says: act.blocked };
    if (!form) return this.#way(act, pressed, null, undefined, hands);
    const { id } = form.at, key = digest(JSON.stringify([id, act.does, act.with])), under = this.#under.get(id);
    if (under) return under.key === key ? under.outcome : this.#no("pending", SAYS.other);
    const release = this.drafts.hold(form.at, form.typed);
    if (!release) return this.#no("stale", SAYS.stale);
    const outcome = this.#way(act, pressed, form, key, hands).finally(() => { release(); this.#under.delete(id); });
    this.#under.set(id, { key, outcome });
    const { done, why } = { why: null, ...await outcome };
    if (!done && why === "pending") this.#clearSoon();
    return outcome;
  };

  #no(why: Why, words: Words): PressOutcome { return { done: false, why, says: this.#context.say(words) }; }

  async #way(act: ReadyAct, { by, press }: NotePress, form: Form, key: string | undefined, hands: PressHands): Promise<PressOutcome> {
    const operation = this.#named(act.does), options = { press, ...(key && { key }), ...(act.expect && { expect: act.expect }) };
    if (!operation) return this.#no("not-allowed", SAYS.off);
    let begun = false;
    try {
      if (!(await hands.stands(act.on))) return this.#no("stale", SAYS.stale);
      let done: Done<unknown> | undefined, seal: string | undefined;
      if (asksFirst(operation, act.agent === true)) {
        const dry = await by.call(operation, act.with, { ...options, dry: true });
        if (dry.again) done = dry;
        else {
          if (!(await hands.look(this.#context.say(dry.plan!.says), dry.plan!))) return this.#no("left", SAYS.left);
          if (!(await hands.stands(act.on))) return this.#no("stale", SAYS.stale);
          seal = dry.plan!.seal;
        }
      }
      if (form && !(await this.drafts.send(form.at, form.typed, { key: key!, does: act.does, with: act.with as Json }))) return this.#no("pending", SAYS.other);
      begun = true;
      done ??= await by.call(operation, act.with, { ...options, ...(seal && { plan: seal }) });
      if (form) await this.drafts.settled(form.at.id, "done");
      return { done: true, says: this.#context.say(SAYS.done, { what: act.says }), ...this.#back(operation, done, form) };
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return this.#refused(act, operation, error, form, begun);
    }
  }

  async #refused(act: ReadyAct, operation: Operation, error: Refusal, form: Form, begun: boolean): Promise<PressOutcome> {
    const { code } = error, id = form?.at.id, says = (instead: Words) => this.#context.say(isUnsaid(error) ? instead : error.says);
    if (begun && operation.does === "reach" && OPEN.has(code)) {
      if (!id || !this.drafts.get(id)?.sent) return { done: false, why: code === "pending" ? "pending" : "uncertain", says: says(SAYS.unsure) };
      if (code === "pending") this.#inNote.add(id);
      const is = await this.#context.work.run({ lane: "now" }, turn => this.#clear(id, turn));
      if (typeof is === "object") return { done: true, says: this.#context.say(SAYS.done, { what: act.says }), ...this.#back(operation, is, form) };
      return is === "free" ? this.#no("stale", addRow.refuses.changed!) : { done: false, why: is === "waits" ? "pending" : "uncertain", says: says(SAYS.unsure) };
    }
    if (id) await this.drafts.settled(id, "free");
    return { done: false, why: code === "person-only" ? "person-only" : STALE.has(code) ? "stale" : DENIED.has(code) ? "not-allowed" : "failed", says: says(code === "person-only" ? SAYS.own : SAYS.failed) };
  }

  #clearSoon(): void {
    this.#context.work.once("clear", "soon", async turn => {
      for (const { key, sent } of this.drafts.all) if (sent && !this.#under.has(key)) await this.#clear(key, turn);
    });
  }
  /** What became of an attempt that had begun. It goes again under its own key, which never does a thing twice, until the person was asked: from then on only he can tell. */
  async #clear(id: DraftKey, turn: Caller): Promise<Done<unknown> | "free" | "waits" | "asked"> {
    const sent = this.drafts.get(id)?.sent, operation = sent && this.#named(sent.does);
    if (!sent) return "free";
    if (sent.asked) return "asked";
    if (!operation) return "waits";
    const done = async (done: Done<unknown>) => { await this.drafts.settled(id, "done"); return done; }, ask = async () => { await this.drafts.settled(id, "ask"); return "asked" as const; };
    try {
      const was = await turn.became(operation, sent.key);
      if (was.is === "done") return await done({ out: was.out, ...(was.act && { act: was.act }) });
      if (was.is === "never") { await this.drafts.settled(id, "free"); return "free"; }
      if (operation.does !== "reach") return "waits";
      if (!operation.resumes) return await ask();
      return await done(await turn.call(operation, sent.with, { key: sent.key }));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      const { code } = error;
      if (code === "pending") { this.#inNote.add(id); return "waits"; }
      if (code === "conflict" && this.#inNote.has(id)) return done({ out: { back: [] } });
      if (code === "changed") { await this.drafts.anew(id); return "free"; }
      return LATER.has(code) ? "waits" : ask();
    }
  }

  #back(operation: Operation, { act, out }: Done<unknown>, form: Form): { undo?(event: unknown): Promise<PressOutcome> } {
    const row = operation.id === addRow.id ? out as RowWritten["out"] : null;
    if (!this.#context.has(screens) || (row ? !row.back.length : !act)) return {};
    let under: Promise<PressOutcome> | undefined;
    const undone = async (event: unknown): Promise<PressOutcome> => {
      const ui = this.#context.use(screens), stay = this.#lasting ??= ui.stay(this.#context.signal), press = ui.pressed(event);
      try {
        const saved = row ? await takeBack(row, stay) : (await stay.call(undo, { act: act! }, press ? { press } : {})).out.undone > 0 || null;
        if (saved === null) return this.#no("stale", SAYS.kept);
        if (form) await this.drafts.restore(form.at.spot, form.typed);
        return { done: true, says: this.#context.say(saved ? SAYS.undone : SAYS.undoneSoon) };
      } catch (error) {
        under = undefined;
        if (!(error instanceof Refusal)) throw error;
        return STALE.has(error.code) ? this.#no("stale", SAYS.kept) : { done: false, why: "failed", says: this.#context.say(isUnsaid(error) ? SAYS.failed : error.says) };
      }
    };
    return { undo: event => under ??= undone(event) };
  }
}
