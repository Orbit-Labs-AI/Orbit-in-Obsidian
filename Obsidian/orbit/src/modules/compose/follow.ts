import { followers, type Follow } from "../../contracts/compose-follow.ts";
import type { Work } from "../../contracts/compose.ts";
import { getBlocks } from "../../contracts/docmodel.ts";
import { digest, type Caller, type Context, type Item, type Look } from "../../kernel/index.ts";
import type { Journal, Message, Step } from "./journal.ts";

export function following(context: Context) {
  let handlers: readonly Item<{ readonly kind: "comments" | "tasks" }, Follow>[] = [];
  context.defer(context.items(followers, items => { handlers = items; }));
  return async (journal: Journal, row: Work, turn: Caller, input: Message, source: Step, target: Step) => {
    const { move, version, blocks, back } = input;
    if (!handlers.length || !row.shared) return row;
    const from = back ? target : source, to = back ? source : target;
    const allowed = (eye: Look) => [from, to].every(step =>
      journal.register.privacy(step.path, eye) === "shared" &&
      (journal.register.keyOf(step.path, eye) === step.file || step === from && step.does === (back ? "make" : "trash") && !journal.register.keyOf(step.path, eye)));
    const eye = context.look(turn);
    if (!allowed(eye) || !turn.may(getBlocks, { file: to.path }).yes || !turn.may(getBlocks, { file: from.path }).yes) return row;
    const note = await journal.read(to.path, turn);
    if (digest(note.text) !== (back ? to.before : to.after)) return row;
    for (const item of handlers) {
      const { kind } = item.data, tracked = row.tracked ?? [];
      const old = tracked.find(entry => entry.kind === kind && entry.move === move);
      if (back && !old) continue;
      const prepare = item.code ?? await item.load();
      const ready = await prepare({
        move, version, blocks, text: note.text, back: !!back, allowed, ...old && { prior: old.prior },
        from: back ? input.to : input.from, to: back ? input.from : input.to,
      }, eye);
      if (!ready) continue;
      if (!old) row = await journal.save({ ...row, tracked: [...tracked, { kind, move, prior: ready.prior }] });
      if (!allowed(eye)) break;
      const count = await ready.apply(turn);
      if (!back && count) row = await journal.save({ ...row, along: { ...row.along, [kind]: row.along[kind] + count } });
    }
    return row;
  };
}
