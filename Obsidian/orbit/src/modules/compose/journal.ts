import { keepWork, moveBlocks, moves, tellMoved, undoWork, works } from "../../contracts/compose.ts";
import type { MoveKey, Work, WorkKey, WorkStep } from "../../contracts/compose.ts";
import { getBlocks, type ManagedNotes, type ManagedWork, type NoteChange, type NoteText } from "../../contracts/docmodel.ts";
import { ensureFile, type FileKey, type FileRegister } from "../../contracts/document.ts";
import { digest, files, Refusal, type Caller, type Context, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { apply, FileText } from "../../shared/markdown/text.ts";

export function refused(code: keyof typeof moveBlocks.refuses): never {
  throw new Refusal(code, moveBlocks.refuses[code]!);
}

export const workKey = (key: string): WorkKey => `work:${digest(key)}`;
export const moveKey = (work: WorkKey): MoveKey => `move:${digest(work)}`;
export const titleOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
export type Step = WorkStep;
export type Message = Of<typeof tellMoved.input>;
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
  const { steps, state, pairs, along, stayed, agent } = row;
  tx.change(works, work, { steps, state, pairs, along, stayed, agent });
}

export class Journal {
  readonly context: Context;
  readonly notes: Promise<ManagedNotes>;
  readonly register: FileRegister;
  #publishing: Message | null = null;
  #saving: Work | null = null;
  #busy = false;

  constructor(context: Context, notes: Promise<ManagedNotes>, register: FileRegister) {
    this.context = context;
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
    const { $, at, ...row } = found;
    return { ...row, ...at && { at } };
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
    const sum = digest(note.text);
    if (sum === step.after && step.after !== step.before) return "after";
    return sum === step.before ? "before" : "changed";
  }

  async saved<I>(step: Step, work: ManagedWork<I>, shared: boolean) {
    const vault = this.context.use(files, work.turn);
    const onDisk = async () => digest(new FileText(await vault.read(step.path)).text);
    if (!this.valid(step, work.turn, shared)) return false;
    const was = await onDisk();
    if (was === step.before) return true;
    if (was !== step.after) return false;
    const notes = await this.notes;
    const result = await notes.write({
      file: step.path, undo: "none", key: "saved:" + step.key,
      make: now => {
        if (digest(now.text) !== step.before || !this.valid(step, work.turn, shared)) refused("changed");
        return [];
      },
    }, work);
    return result.saved && await onDisk() === step.before;
  }

  async write<I>(step: Step, work: ManagedWork<I>, shared: boolean, reverse = false, guard?: () => boolean): Promise<Step> {
    const { path, key } = step, { turn } = work, notes = await this.notes;
    const check = () => {
      if (!this.valid(step, turn, shared) || guard && !guard()) refused("changed");
    };
    check();
    const result = step.does === "make" && !reverse
      ? await notes.create({ path, key, text: step.text! }, work)
      : await notes.write({
        file: path, undo: "own step", key: reverse ? "back:" + key : key,
        ...reverse && step.rawBack && { rawBack: step.rawBack },
        make: now => {
          check();
          if (now.path !== path || digest(now.text) !== (reverse ? step.after : step.before)) refused("changed");
          return reverse ? step.back : step.edits;
        },
      }, work);
    if (!result.saved) throw new Refusal("busy", { en: "The edit has not reached the file yet.", zh: "改动还没有存入文件。" });
    const rawBack = (result as { rawBack?: readonly NoteChange[] }).rawBack;
    const changed: Step = { ...step, is: reverse ? "reverted" : "done", ...!reverse && rawBack && { rawBack } };
    if (await this.side(step, turn) !== (reverse ? "before" : "after")) refused("changed");
    if (reverse && step.does === "make") {
      const vault = this.context.use(files, turn);
      if (await vault.read(path) !== "") refused("changed");
      check();
      await vault.trash(path);
      if (vault.get(path)) refused("changed");
    }
    return changed;
  }

  async publish(row: Work, turn: Caller, back: boolean) {
    const old = row.steps.at(-1)!, target = row.steps[0]!;
    if (!row.shared || !old.file || !target.file || !row.pairs.length) return;
    const move = moveKey(row.work), exists = this.context.get(moves, move);
    if (back ? !exists || exists.back : !!exists) return;
    const removed = back && target.does === "make" && !this.context.use(files, turn).get(target.path);
    if (!this.valid(old, turn, true) || !removed && !this.valid(target, turn, true)) return;
    const input: Message = { move, from: old.file as FileKey, to: target.file as FileKey, version: row.version, blocks: row.pairs, back };
    this.#publishing = input;
    try { await turn.call(tellMoved, input); } finally { this.#publishing = null; }
  }

  tell(tx: Tx, input: Message) {
    const proof = this.#publishing;
    if (!proof || input.move !== proof.move || input.from !== proof.from || input.to !== proof.to
      || input.version !== proof.version || input.back !== proof.back || JSON.stringify(input.blocks) !== JSON.stringify(proof.blocks))
      throw new Refusal("not-prepared", tellMoved.refuses["not-prepared"]);
    const { move, ...data } = proof;
    const old = tx.get(moves, move);
    if (old && data.back && !old.back) tx.change(moves, move, { back: true });
    else if (!old && !data.back) tx.create(moves, data, { key: move });
  }
}
