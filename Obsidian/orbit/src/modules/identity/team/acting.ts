import { undo, type ActId, type Screen, type Stay } from "../../../kernel/index.ts";
import { h, PlainField, popover, state, toast, type From, type Surface, type Words } from "../../../ui/index.ts";
import { W } from "./members/words.ts";

/** What has happened at once is said in one line with the way back. */
export const acted = ({ stay, ground }: Surface<Screen, Stay>) => (text: Words, act?: ActId | null) => toast(ground, {
  key: "identity.team", text, ...act && { action: { label: W.undo, onPress: async () => { await stay.call(undo, { act }); } } },
});

/** Asks for one name in a slip, with the present one standing there. */
export const naming = (label: Words, name: string, save: (name: string) => PromiseLike<unknown>) => Object.assign((from: From) => {
  const value = state(name);
  return popover({
    title: label, head: "heard",
    draw: close => h(PlainField, {
      label, value, kind: "words", place: "slip", first: true, validate: raw => raw.trim() ? undefined : W.empty,
      onCommit: raw => raw.trim() === name ? undefined : save(raw.trim()), onDone: () => close(),
    }),
  })(from);
}, { opens: "dialog" as const });
