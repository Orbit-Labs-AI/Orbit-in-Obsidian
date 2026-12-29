import { isolateHistory, undo, undoDepth } from "@codemirror/commands";
import { Transaction, type ChangeSet, type EditorState, type StateEffect, type TransactionSpec } from "@codemirror/state";

/** A change of an editor: an update of a window, or one transaction. */
export interface Edited { readonly startState: EditorState; readonly state: EditorState; readonly changes: ChangeSet }

/** What a turn has written into one editor, and what came after it there. */
export class Written {
  readonly #before: EditorState;
  #doc: EditorState["doc"];
  #own: ChangeSet | undefined;
  #since: ChangeSet | undefined;
  constructor(before: unknown) {
    this.#before = before as EditorState;
    this.#doc = this.#before.doc;
  }

  add({ startState, state, changes }: Edited, isOwn: boolean): void {
    if (startState.doc !== this.#doc) return;
    this.#doc = state.doc;
    if (isOwn) this.#own = this.#own?.compose(changes) ?? changes;
    else this.#since = this.#since?.compose(changes) ?? changes;
  }

  /**
   * The steps in which the turn has never been: they leave what came after it, and undo and redo know nothing of it. Words that were replaced can only
   * go back through the history of the editor: if they are put back past it, an undo puts them back once more. null: not everything was seen.
   */
  withdraw(now: EditorState, effects: readonly StateEffect<unknown>[] = []): readonly [Transaction, ...Transaction[]] | null {
    if (!this.#own || now.doc !== this.#doc) return null;
    const before = this.#before.doc;
    const back = this.#own.invert(before);
    const exact = this.#since ? back.map(this.#since) : back;
    const steps: Transaction[] = [];
    const at = () => steps.at(-1)?.state ?? now;
    const step = (spec: TransactionSpec) => at().update({ userEvent: "orbit.withdraw", ...spec });
    const last = { selection: now.selection.map(exact), effects: effects.flatMap(effect => effect.map(exact) ?? []) };
    const unseen = Transaction.addToHistory.of(false);
    for (let left = undoDepth(now) - undoDepth(this.#before); left > 0; left--) undo({ state: at(), dispatch: tr => { steps.push(tr); } });
    if (at().doc.eq(before)) {
      const rest = this.#since?.map(back, true);
      if (rest && !rest.empty) steps.push(step({ changes: rest, annotations: isolateHistory.of("full"), ...last }));
      else {
        // A new step makes the editor forget what could be redone; taken away past the history it leaves nothing behind.
        steps.push(step({ changes: { from: before.length, insert: " " }, annotations: isolateHistory.of("full") }));
        steps.push(step({ changes: { from: before.length, to: before.length + 1 }, annotations: unseen, ...last }));
      }
      return steps as [Transaction, ...Transaction[]];
    }
    return [now.update({ changes: exact, annotations: unseen, userEvent: "orbit.withdraw", ...last })];
  }
}
