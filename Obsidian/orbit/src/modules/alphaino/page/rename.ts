import { updateChat, type ChatKey } from "../../../contracts/alphaino.ts";
import type { Stay } from "../../../kernel/index.ts";
import { h, openDialog, pair, PlainField, type From } from "../../../ui/index.ts";
import { words } from "./words.ts";

export const renaming = (stay: Stay, chat: ChatKey, title: string) => ({ ground }: From): void => {
  openDialog(ground, ground.view, {
    key: `alphaino.rename:${chat}`, title: words.rename, width: "small", start: { title },
    draw: ({ fields }) => h(PlainField, { label: words.title, value: fields.title, kind: "words", first: true }),
    save: { label: words.renameAct, refuse: typed => typed.title.trim() ? null : pair(updateChat.refuses.empty), run: async typed => { await stay.call(updateChat, { chat, title: typed.title.trim() }); } },
  });
};
