import { requests, type AnswerShown, type RequestRow } from "../../../contracts/agent.ts";
import type { BelowCode } from "../../../contracts/comment.ts";
import { openItem, openNew, type PartCode } from "../../../contracts/detail.ts";
import { createEntry, entries, rememberThis, type Memory } from "../../../contracts/memory.ts";
import type { Draw, Key, Stay } from "../../../kernel/index.ts";
import { asWritten, Button, h, ItemLink, mount, pair, sentence } from "../../../ui/index.ts";
import type { Actions } from "../page/actions.ts";
import { inItem, recentlyRemembered } from "../page/presentation.ts";

export const inDetails: PartCode = {
  says(item, stay, show) {
    return stay.live(entries, { where: row => inItem(row, item) }, rows => {
      const n = rows.length;
      show({ zh: n ? `${n} 条记忆` : "记忆", en: n ? n === 1 ? "1 memory" : `${n} memories` : "Memory" });
    });
  },
  draw(screen, stay) {
    const { item } = screen.input as { item: Key };
    mount(screen, stay, surface => {
      const rows = surface.live<Memory>(entries, { where: (row: Memory) => inItem(row, item) });
      return () => [
        ...rows.value.map(row => sentence(["{link}", "{link}"], {
          link: h(ItemLink, { title: row.text, to: "note", onOpen: () => stay.call(openItem, { item: row.key }) }),
        })),
        h(Button, { icon: "plus", label: ["记一条", "Add memory"], onPress: () => item.startsWith("project:")
          ? stay.call(openNew, { by: createEntry.id, with: { about: [item] } })
          : stay.call(rememberThis, { item }) }),
      ];
    });
  },
};

export const belowComment: BelowCode = {
  acts(stay, on, show) {
    show(new Map(on.map(item => [item, [{ id: "remember", icon: "brain", name: rememberThis.name, quiet: true, run: async () => { await stay.call(rememberThis, { item }); } }]])));
    return () => {};
  },
};

export function afterAnswer(setup: (stay: Stay) => Actions): Draw {
  return (screen, stay) => {
    const { request } = screen.input as AnswerShown;
    mount(screen, stay, surface => {
      const asked = surface.live<RequestRow>(requests, { where: (row: RequestRow) => row.request === request });
      const rows = surface.live<Memory>(entries, () => {
        const run = asked.value[0]?.run;
        return { where: (row: Memory) => !!run && recentlyRemembered(row, stay.me, run) };
      });
      const actions = setup(stay);
      return () => {
        const answer = asked.value[0]?.answer;
        return [
          ...rows.value.map(row => sentence(["已记住：{text} {undo} {edit}", "Remembered: {text} {undo} {edit}"], {
            text: asWritten(row.text),
            undo: h(Button, { label: ["撤销", "Undo"], onPress: from => actions.reverse(row.$.made.act, from) }),
            edit: h(Button, { label: ["更正", "Change"], onPress: () => actions.open(row.key) }),
          }, "side")),
          answer?.startsWith("turn:") && h(Button, { icon: "brain", label: pair(rememberThis.name), onPress: () => stay.call(rememberThis, { item: answer }) }),
        ];
      };
    });
  };
}
