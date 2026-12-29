import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { openPicker } from "../../contracts/embed.ts";
import { Refusal, type Context, type Eye, type Key, type Of } from "../../kernel/index.ts";
import { parseItemAddress, writeItemMarkdown } from "../../shared/item-link.ts";
import { insertion } from "../../shared/markdown/insertion.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { screens, toast } from "../../ui/index.ts";
import type { KnownItems } from "./known.ts";

export function createInserter(context: Context, known: KnownItems, getManaged: () => ManagedNotes | undefined) {
  const formatPastedAddress = async (pasted: string, eye: Eye): Promise<string | null> => {
    const parsed = parseItemAddress(pasted);
    if (!parsed) return null;
    const entry = await known.snapshot(parsed.item, eye);
    const label = entry.title || parsed.item;
    return writeItemMarkdown(parsed.item, label, "link");
  };

  const insertItemAtCursor = async (path: string, item: Key, eye: Eye): Promise<boolean> => {
    const managed = getManaged();
    const ui = context.has(screens) ? context.use(screens) : undefined;
    if (!managed) return false;
    const turn = ui ? ui.stay(eye.signal) : context.own;
    const note = await managed.read({ file: path }, turn);
    const caret = ui?.notes.caret?.(path) ?? note.text.length;
    const where = insertion(parse(note.text), caret);
    if (!where) throw new Refusal("here", { zh: "这里不能插入条目。", en: "An item cannot be inserted here." });
    const entry = await known.snapshot(item, eye);
    const markdown = writeItemMarkdown(item, entry.title || item, "link");
    await managed.write(
      {
        file: path,
        undo: "own step",
        make(now) {
          if (now.version !== note.version) throw new Refusal("changed", { zh: "笔记已变动，未插入条目。", en: "The note changed. Nothing was inserted." });
          return [{ ...where, insert: now.text[where.from - 1] === "!" ? " " + markdown : markdown }];
        },
      },
      { operation: openPicker, input: { path }, turn },
    );
    return true;
  };

  const open = async (input: Of<typeof openPicker["input"]>, _eye: Eye): Promise<void> => {
    const ui = context.has(screens) ? context.use(screens) : undefined;
    if (!ui) return;
    const path = input.path ?? ui.note.value?.path;
    if (!path) return;
    toast(ui.here, {
      key: "embed.picker",
      text: ["粘贴条目链接，或用命令插入任务、决策或讨论。", "Paste an item link or use a command to insert a task, decision or thread."],
    });
  };

  return { open, formatPastedAddress, insertItemAtCursor };
}
