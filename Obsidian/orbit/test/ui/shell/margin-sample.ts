import { command, contract, implement, operation, shape, type Module } from "../../../src/kernel/index.ts";
import { derived, h, screens, state, TextField, type MarginCard, type NoteMargin } from "../../../src/ui/index.ts";

/** A module that says something about each "Mark 12." of the notes, for a check of the strip without comments. */
const name = { zh: "旁注", en: "Strip" }, begin = operation({ id: "strip.begin", feature: "strip.begin", name, what: name, does: "read", agent: "may", input: shape({}) });
const of = contract({ id: "strip", name, operations: { begin }, gives: [command(begin)] });
export const strip: readonly Module[] = [{ of, load: async () => ({ default: implement(of, context => {
  const ui = context.use(screens), begun = () => {
  const shown = state(false), wide = state(false), open = state<string | null>(null), opened: (string | null)[] = [], margins = new Set<NoteMargin>(), draft = state("");
  Object.assign(window, { strip: { shown, wide, open, opened, margins } });
  ui.noteMargin!(margin => {
    margins.add(margin);
    const cards = state<readonly MarginCard[]>([]), width = state(280);
    margin.life.own(() => { margins.delete(margin); });
    const fill = (path: string, tries: number): void => {
      void ui.notes.text(path).then(text => {
        if (margin.path.peek() !== path) return;
        if (text === "" && tries > 0) { margin.life.after(50, () => fill(path, tries - 1)); return; }
        cards.value = [...(text ?? "").matchAll(/Mark(\d+)\./g)].map(({ 1: id, index }): MarginCard => ({
          id: id!, at: index, mark: { text: "2", name: [`第 ${id} 条`, `Card ${id}`] }, brief: { by: "Lin", at: "2026-12-28T09:00:00Z", text: `Card ${id}. Count the birds again at low tide.`, facts: [["1 条回复", "1 reply"]] },
          draw: () => h(TextField, { label: ["回复", "Reply"], value: draft }),
        }));
      });
    };
    margin.life.effect(() => { fill(margin.path.value, 100); });
    return {
      content: derived(() => shown.value && cards.value.length ? { cards: cards.value, open: open.value, width: width.value, collapsed: margin.room.value !== "free" && !wide.value } : null),
      onOpen: card => { opened.push(card); open.value = card; },
      onWidth: to => { width.value = to; },
    };
  });
  };
  return { operations: { begin: begun } };
}) as never }) }];
