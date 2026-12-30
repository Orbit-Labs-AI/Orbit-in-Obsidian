import { createMember, join, type Member, type Members } from "../../../../contracts/identity.ts";
import type { Screen, Stay } from "../../../../kernel/index.ts";
import { asWritten, Button, fill, h, Page, PlainField, SettingIntro, SettingItemRow, SettingSheet, state, type From, type Surface } from "../../../../ui/index.ts";
import { usernameOf } from "../members/naming.ts";
import { W } from "./words.ts";

export function joining({ screen, stay }: Surface<Screen, Stay>, members: Members, suggestion: string | null, back: () => void) {
  const value = state("");
  const save = async (from: From, row?: Member) => {
    const press = screen.pressed(from.event);
    let as = row?.key;
    if (row?.stands === "in-a-note") {
      const username = usernameOf(row.key);
      [as = row.key] = (await stay.call(createMember, { members: [{ name: row.name, ...username && { username } }] })).out.added;
    }
    await stay.call(join, { name: row?.name ?? value.peek(), ...as && { as } }, { press });
    back();
  };
  return {
    begin(mine?: Member, called?: string) { value.value = mine?.name ?? (called?.trim() || suggestion || ""); },
    draw(mine?: Member) {
      const choices = !mine && !value.value ? members.list().filter(row => !row.left) : [];
      return h(Page, { title: mine ? W.change : W.join, back: { label: W.back, onPress: back } }, [
        !mine && h(SettingIntro, { key: "how", text: W.first }),
        h(SettingSheet, {
          act: h(Button, { label: mine ? W.save : W.join, tone: "main", onPress: from => save(from), ...!value.value.trim() && { blocked: W.empty } }),
        }, h(PlainField, { label: W.name, kind: "words", place: "dialog", value, first: true, ...!mine && !value.value && suggestion && { note: W.given }, clears: true })),
        ...choices.map(row => h(SettingItemRow, { key: row.key, name: asWritten(row.name), ...row.also.length && { beside: fill(W.earlier, { name: row.also.join(", ") }) } },
          h(Button, { label: W.use, onPress: from => save(from, row) }))),
      ]);
    },
  };
}
