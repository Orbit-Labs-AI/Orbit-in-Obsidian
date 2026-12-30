import { following } from "./follow.ts";
import { editThrough, joinNotes, keepWork, moveBlocks, moves, resumeWork, tellMoved, undoWork, works } from "../../contracts/compose.ts";
import type { MoveKey, Work, WorkKey, WorkStep } from "../../contracts/compose.ts";
import { getBlocks, type ManagedNotes, type ManagedReceipt, type ManagedWork, type NoteChange, type NoteText } from "../../contracts/docmodel.ts";
import { ensureFile, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { digest, files, Refusal, type Caller, type Context, type Happened, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { apply, FileText } from "../../shared/markdown/text.ts";

export function refused(code: keyof typeof moveBlocks.refuses): never {
  throw new Refusal(code, moveBlocks.refuses[code]!);
}

export function requireRestorable(text: string, tree = parse(text)) {
  if (!text.isWellFormed() || new FileText(text).text !== text || tree.issues.length) throw new Refusal("broken", joinNotes.refuses.broken);
}

export const workKey = (key: string): WorkKey => `work:${digest(key)}`;
export const moveKey = (work: WorkKey): MoveKey => `move:${digest(work)}`;
export const titleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
export type Step = WorkStep;
export type Message = Of<typeof tellMoved.input>;
export const terminal = (error: unknown) => !(error instanceof Refusal) || ["stopped", "cancelled", "failed", "over", "uncertain", "too-long"].includes(error.code);
export const update = (row: Work, at: number, step: WorkStep) => ({ ...row, steps: row.steps.with(at, step) });
export type Side = "before" | "after" | "changed" | "missing";

export function stepOf(work: WorkKey, note: Pick<NoteText, "path" | "text">, edits: readonly NoteChange[], file?: FileKey, make = false): Step {
  const before = note.text, after = apply(before, edits);
  return {
    path: note.path, key: digest(JSON.stringify([work, note.path])), ...file && { file }, is: "meant",
    does: make ? "make" : "write", ...make && { text: after }, edits, back: new FileText(before).inverse(edits),
    before: digest(before), after: digest(after),
  };
}

function keep(tx: Tx, { work, ...row }: Work) {
  const old = tx.get(works, work);
  if (!old) { tx.create(works, row, { key: work }); return; }
  if (old.receipt !== row.receipt) throw new Refusal("reused", { en: "This key already belongs to another move.", zh: "这个编号已用于另一次移动。" });
  const { steps, state, pairs, along, stayed, agent, tracked } = row;
  tx.change(works, work, { steps, state, pairs, along, stayed, agent, ...tracked && { tracked } });
}

export class Journal {
  readonly context: Context;
  readonly notes: Promise<ManagedNotes>;
  readonly register: FileRegister;
  #publishing: { input: Message; current(eye: Look): boolean } | null = null;
  #saving: Work | null = null;
  #busy = false;
  readonly #follow: ReturnType<typeof following>;

  constructor(context: Context, notes: Promise<ManagedNotes>, register: FileRegister) {
    this.context = context;
    this.#follow = following(context);
    this.notes = notes;
    this.register = register;
  }

  async alone<T>(task: () => Promise<T>): Promise<T> {
    if (this.#busy) refused("busy");
    this.#busy = true;
    try { return await task(); } finally { this.#busy = false; }
  }

  visible(path: string, eye: Look) {
    const scope = this.register.privacy(path, eye);
    return scope === "shared" || scope === "private" && eye.readPrivate() || !eye.by.agent;
  }

  load(work: WorkKey, turn: Caller): Work | null {
    const found = this.context.own.get(works, work);
    if (!found) return null;
    const eye = this.context.look(turn);
    if (!found.steps.every(({ path }) => this.visible(path, eye) && turn.may(getBlocks, { file: path }).yes))
      throw new Refusal("no-work", undoWork.refuses["no-work"]);
    const { $, at, routes, release, tracked, ...row } = found;
    return { ...row, ...at && { at }, ...tracked && { tracked }, ...routes && { routes }, ...release != null && { release } };
  }

  async save(row: Work): Promise<Work> {
    this.#saving = row;
    try {
      await this.context.own.call(keepWork, row);
      return row;
    } finally { this.#saving = null; }
  }

  keep(tx: Tx, work: WorkKey) {
    if (this.#saving?.work !== work) throw new Refusal("not-prepared", keepWork.refuses["not-prepared"]);
    keep(tx, this.#saving);
  }

  async identify(path: string, turn: Caller) {
    const eye = this.context.look(turn);
    if (this.register.privacy(path, eye) !== "shared") return undefined;
    return this.register.keyOf(path, eye) ?? (await turn.call(ensureFile, { path })).out.file;
  }

  valid(step: Step, turn: Caller, shared: boolean) {
    const eye = this.context.look(turn);
    return (!shared || this.register.privacy(step.path, eye) === "shared")
      && (!step.file || this.register.keyOf(step.path, eye) === step.file);
  }

  async read(path: string, turn: Caller): Promise<NoteText> {
    return (await this.notes).read({ file: path }, turn);
  }

  async side(step: Step, turn: Caller): Promise<Side> {
    let note;
    try { note = await this.read(step.path, turn); }
    catch (error) {
      if (error instanceof Refusal && error.code === "no-note") return "missing";
      throw error;
    }
    if (step.does === "trash") return note.text === new FileText(step.text!).text ? "before" : "changed";
    const sum = digest(note.text);
    if (sum === step.after && step.after !== step.before) return "after";
    return sum === step.before ? "before" : "changed";
  }

  async saved<I>(step: Step, work: ManagedWork<I>, shared: boolean) {
    if (!this.valid(step, work.turn, shared)) return false;
    const notes = await this.notes;
    const result = await notes.write({
      file: step.path, undo: "none", key: "saved:" + step.key,
      make: now => {
        if (digest(now.text) !== step.before || !this.valid(step, work.turn, shared)) refused("changed");
        return [];
      },
    }, work);
    return result.saved && await this.side(step, work.turn) === "before";
  }

  async write<I>(step: Step, work: ManagedWork<I>, shared: boolean, reverse = false, guard?: (now?: NoteText) => boolean): Promise<Step> {
    const { path, key } = step, { turn } = work, notes = await this.notes;
    const check = (now?: NoteText) => {
      const restore = reverse && step.does === "trash";
      if (restore && !this.context.use(files, turn).get(path)) {
        const eye = this.context.look(turn), file = this.register.keyOf(path, eye);
        if (shared && this.register.privacy(path, eye) !== "shared" || file && file !== step.file) refused("changed");
      } else if (!this.valid(step, turn, shared)) refused("changed");
      if (guard && !guard(now)) refused("changed");
    };
    check();
    if (step.does === "trash") {
      const raw = step.text!, text = new FileText(raw).text, vault = this.context.use(files, turn);
      if (reverse) {
        const result = await notes.create({ path, key: "back:" + key, text, raw }, work);
        if (!result.saved || (await notes.read({ file: path, snapshot: true }, turn)).raw !== raw) refused("changed");
        if (step.file && await this.identify(path, turn) !== step.file) refused("changed");
        return { ...step, is: "reverted" };
      }
      requireRestorable(text);
      await notes.write({ file: path, undo: "none", dryRun: true, make: now => {
        check();
        if (now.text !== text) refused("changed");
        return [{ from: 0, to: text.length, insert: "" }];
      } }, work);
      if ((await notes.read({ file: path, snapshot: true }, turn)).raw !== raw) refused("changed");
      check();
      await vault.trash(path);
      if (vault.get(path)) refused("changed");
      return { ...step, is: "done" };
    }
    const result: ManagedReceipt = step.does === "make" && !reverse
      ? await notes.create({ path, key, text: step.text! }, work)
      : await notes.write({
        file: path, undo: "own step", key: reverse ? "back:" + key : key,
        ...reverse && step.rawBack && { rawBack: step.rawBack },
        ...work.operation.id === editThrough.id && { confirm: check },
        make: now => {
          check(now);
          if (now.path !== path || digest(now.text) !== (reverse ? step.after : step.before)) refused("changed");
          return reverse ? step.back : step.edits;
        },
      }, work);
    if (!result.saved) throw new Refusal("busy", { en: "The edit has not reached the file yet.", zh: "改动还没有存入文件。" });
    const { rawBack } = result;
    const changed: Step = { ...step, is: reverse ? "reverted" : "done", ...!reverse && rawBack && { rawBack } };
    if (await this.side(step, turn) !== (reverse ? "before" : "after")) refused("changed");
    if (reverse && step.does === "make") {
      const vault = this.context.use(files, turn);
      if (vault.get(path)?.bytes !== 0) refused("changed");
      check();
      await vault.trash(path);
      if (vault.get(path)) refused("changed");
    }
    return changed;
  }

  async delivered(event: Happened<typeof moves>, caller: Caller) {
    if (this.#busy || !event.here || event.private || event.operation !== tellMoved.id || !event.now()) return;
    for (const row of this.context.own.all(works)) {
      if (row.agent || !row.shared || row.state !== "begun" && row.state !== "undoing") continue;
      if (moveKey(row.work) === event.record || row.routes?.some((_, i) => moveKey(`${row.work}:${i}`) === event.record)) {
        await caller.call(resumeWork, { work: row.work });
        return;
      }
    }
  }

  async publish(row: Work, turn: Caller, back: boolean) {
    if (!row.shared) return row;
    const routes = row.routes ?? [{ source: row.steps.length - 1, target: 0, version: row.version, blocks: row.pairs }];
    for (const [i, { source, target, version, blocks }] of routes.entries()) {
      const old = row.steps[source]!, next = row.steps[target]!;
      if (!old.file || !next.file || !blocks.length) continue;
      const move = i ? moveKey(`${row.work}:${i}`) : moveKey(row.work), exists = this.context.get(moves, move);
      if (back ? !exists : exists?.back) continue;
      const valid = (step: Step) => {
        const removed = step.does === (back ? "make" : "trash") && !this.context.use(files, turn).get(step.path);
        return removed ? this.register.privacy(step.path, this.context.look(turn)) === "shared" : this.valid(step, turn, true);
      };
      if (!valid(old) || !valid(next)) continue;
      const input: Message = { move, from: old.file as FileKey, to: next.file as FileKey, version, blocks, back };
      if (!exists || back && !exists.back) {
        this.#publishing = {
          input,
          current: eye => [old, next].every(step => this.register.privacy(step.path, eye) === "shared"
            && (this.register.keyOf(step.path, eye) === step.file || step.does === (back ? "make" : "trash") && !this.register.keyOf(step.path, eye))),
        };
        try { await turn.call(tellMoved, input); } finally { this.#publishing = null; }
      }
      row = await this.#follow(this, row, turn, input, old, next);
    }
    return row;
  }

  tell(tx: Tx, input: Message) {
    const proof = this.#publishing?.input;
    if (!proof || !this.#publishing?.current(tx.visible) || input.move !== proof.move || input.from !== proof.from || input.to !== proof.to
      || input.version !== proof.version || input.back !== proof.back || JSON.stringify(input.blocks) !== JSON.stringify(proof.blocks))
      throw new Refusal("not-prepared", tellMoved.refuses["not-prepared"]);
    const { move, ...data } = proof;
    const old = tx.get(moves, move);
    if (old && data.back && !old.back) tx.change(moves, move, { back: true });
    else if (!old && !data.back) tx.create(moves, data, { key: move });
  }
}
