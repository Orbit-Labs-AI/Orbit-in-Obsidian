import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { openPicker } from "../../contracts/embed.ts";
import type { Context, Eye, Key, Of } from "../../kernel/index.ts";
import { parseItemAddress, writeItemMarkdown } from "../../shared/item-link.ts";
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
    const entry = await known.snapshot(item, eye);
    const markdown = writeItemMarkdown(item, entry.title || item, "link");
    const caret = ui?.notes.caret?.(path) ?? null;
    const turn = ui ? ui.stay(eye.signal) : context.own;
    await managed.write(
      {
        file: path,
        undo: "own step",
        make(now) {
          const at = caret !== null && caret >= 0 && caret <= now.text.length ? caret : now.text.length;
          const prefix = at === now.text.length && now.text.length > 0 && !now.text.endsWith("\n") ? "\n" : "";
          return [{ from: at, to: at, insert: prefix + markdown }];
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
