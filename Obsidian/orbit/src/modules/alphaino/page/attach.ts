import { NEW, nextOf, nexts, setNext } from "../../../contracts/alphaino.ts";
import type { Handle } from "../../../contracts/mention.ts";
import type { Rec } from "../../../kernel/index.ts";
import { ActionRow, Button, derived, fill, h, sentence, UnfoldingAction, type Words } from "../../../ui/index.ts";
import type { Along, DrawAlong } from "./parts.ts";
import { words } from "./words.ts";

type Next = Rec<typeof nexts>;
const NOTHING: Along = { about: [], files: [] };
export const isSame = (one: Handle, other: Handle): boolean => JSON.stringify(one.on) === JSON.stringify(other.on);

/** What a question takes along: what the whole chat is about, and what was added for this one question. */
export const drawAlong: DrawAlong = ({ surface: { stay, live }, subjects }, chat) => {
  const kept = live<Next>(nexts, () => { const key = nextOf(chat.value ?? NEW); return { where: (row: Next) => row.next === key }; });
  const now = derived<Along>(() => kept.value[0] ?? NOTHING);
  const leaveOut = (handle: Handle) => {
    const { about, files } = now.peek(), row = kept.peek()[0];
    return stay.call(setNext, { chat: chat.peek() ?? NEW, about: about.filter(one => !isSame(one, handle)), files, model: row?.model ?? null, thinking: row?.thinking ?? null });
  };
  return {
    now,
    hear() {},
    chips: always => {
      const all = [...always.map(handle => ({ handle, stays: true })), ...now.value.about.filter(one => !always.some(other => isSame(one, other))).map(handle => ({ handle, stays: false }))];
      return all.length > 0 && h(ActionRow, { label: words.acts }, all.map(({ handle, stays }) => {
        const what: Words = subjects.nameOf(handle, stay);
        return [
          sentence(words.about, { what: h(Button, { label: what, onPress: () => subjects.show(handle, stay) }) }, "side"),
          !stays && h(UnfoldingAction, { icon: "x", words: "icon", label: fill(words.take, { what }), onPress: () => leaveOut(handle) }),
        ];
      }));
    },
  };
};
