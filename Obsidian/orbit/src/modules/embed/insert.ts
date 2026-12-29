import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { openPicker, pickerDialog } from "../../contracts/embed.ts";
import { Refusal, type Context, type Eye, type Key, type Look, type Of } from "../../kernel/index.ts";
import { parseItemAddress, writeItemMarkdown } from "../../shared/item-link.ts";
import { insertion } from "../../shared/markdown/insertion.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { screens, type Screens } from "../../ui/index.ts";
import { sharedEye, type KnownItems } from "./known.ts";

const NO_CURSOR = openPicker.refuses!["no-cursor"]!;
const NO_ITEM = openPicker.refuses!["no-item"]!;

function activeCursor(ui: Screens | undefined, requested?: string): { readonly path: string; readonly caret: number } {
  const active = ui?.note.peek()?.path ?? null;
  if (!ui || !active || (requested !== undefined && requested !== active)) {
    throw new Refusal("no-cursor", NO_CURSOR);
  }
  const caret = ui.notes.caret?.(active) ?? null;
  if (caret === null) throw new Refusal("no-cursor", NO_CURSOR);
  return { path: active, caret };
}

export function createInserter(
  context: Context,
  known: KnownItems,
  getManaged: () => ManagedNotes | undefined,
  isPrivatePath: (path: string, eye: Look) => boolean = () => false,
  isPrivatePathAsync: (path: string, eye: Look) => Promise<boolean> = async () => false,
) {
  const formatPastedAddress = async (pasted: string, eye: Look): Promise<string | null> => {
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
    const initial = activeCursor(ui, path);
    const turn = ui!.stay(eye.signal);
    const note = await managed.read({ file: initial.path }, turn);
    const where = insertion(parse(note.text), initial.caret);
    if (!where) throw new Refusal("here", { zh: "这里不能插入条目。", en: "An item cannot be inserted here." });
    const allowPrivate = (await isPrivatePathAsync(note.path, eye)) && eye.readPrivate();
    const lookupEye = allowPrivate ? eye : sharedEye(eye);
    const entry = await known.snapshot(item, lookupEye);
    if (entry.is === "unknown" || entry.is === "on-its-way") {
      throw new Refusal("no-item", NO_ITEM);
    }
    const markdown = writeItemMarkdown(item, entry.title || item, "link");
    await managed.write(
      {
        file: initial.path,
        undo: "own step",
        make(now) {
          activeCursor(ui, initial.path);
          if (allowPrivate && !isPrivatePath(now.path, eye)) {
            throw new Refusal("no-item", NO_ITEM);
          }
          if (now.version !== note.version) throw new Refusal("changed", { zh: "笔记已变动，未插入条目。", en: "The note changed. Nothing was inserted." });
          return [{ ...where, insert: now.text[where.from - 1] === "!" ? " " + markdown : markdown }];
        },
      },
      { operation: openPicker, input: { path: initial.path }, turn },
    );
    return true;
  };

  const open = async (input: Of<typeof openPicker["input"]>, _eye: Eye): Promise<void> => {
    const ui = context.has(screens) ? context.use(screens) : undefined;
    const { path } = activeCursor(ui, input.path);
    await ui!.open(pickerDialog, { path });
  };

  return { open, formatPastedAddress, insertItemAtCursor };
}
