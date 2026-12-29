import type { ManagedNotes } from "../../contracts/docmodel.ts";
import { openHere, updateLink } from "../../contracts/embed.ts";
import { Refusal, type Context, type Eye, type Of, type Speaker } from "../../kernel/index.ts";
import { findItemLinks } from "../../shared/item-link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { apply } from "../../shared/markdown/text.ts";
import { screens } from "../../ui/index.ts";
import type { KnownItems } from "./known.ts";

const NO_NOTE = { zh: "没有这篇笔记。", en: "There is no such note." };
const NOT_ALONE = { zh: "它在句子、标题或表格里，只能是链接。", en: "It stands in a sentence, a heading or a table, where it can only be a link." };
const MOVED = { zh: "这个条目已不在原处，未作任何修改。", en: "The item no longer stands there. Nothing was changed." };
const NO_ITEM = { zh: "光标处没有条目。", en: "There is no item at the cursor." };

export function createFormOps(context: Context, known: KnownItems, getManaged: () => ManagedNotes | undefined) {
  const update = async (input: Of<typeof updateLink["input"]>, turn: Eye & Speaker): Promise<Of<typeof updateLink["output"]>> => {
    const managed = getManaged();
    if (!managed) throw new Refusal("no-note", NO_NOTE);
    const entry = await known.snapshot(input.item, turn);
    const title = entry.title || input.item;
    let nextAt = input.at;

    const written = await managed.write(
      {
        file: input.file,
        undo: "own step",
        make(now) {
          const tree = parse(now.text);
          const found = findItemLinks(tree, known.blocks).find(one => one.item === input.item && one.at === input.at);
          if (!found) throw new Refusal("moved", MOVED);
          if ((input.as === "card" || input.as === "block") && !found.alone) {
            throw new Refusal("not-alone", NOT_ALONE);
          }
          const replacement = known.markdown(input.item, found.label || title, input.as, found.prefix);
          const edits = [{ from: found.from, to: found.to, insert: replacement }];
          const after = findItemLinks(parse(apply(now.text, edits)), known.blocks).find(one => one.item === input.item && one.from === found.from && one.form === input.as);
          if (!after) throw new Refusal("moved", MOVED);
          nextAt = after.at;
          return edits;
        },
      },
      { operation: updateLink, input, turn },
    );

    return { since: written.version, at: nextAt };
  };

  const openAtCursor = async (input: Of<typeof openHere["input"]>, eye: Eye): Promise<void> => {
    const ui = context.has(screens) ? context.use(screens) : undefined;
    const path = input.path ?? ui?.note.value?.path;
    if (!ui || !path) throw new Refusal("no-item", NO_ITEM);
    const text = await ui.notes.text(path);
    if (text === null) throw new Refusal("no-item", NO_ITEM);
    const picked = ui.notes.picked();
    const caret = picked && picked.path === path && picked.spans.length
      ? picked.spans[0]!.from
      : ui.notes.caret?.(path) ?? null;
    if (caret === null) throw new Refusal("no-item", NO_ITEM);
    const links = findItemLinks(parse(text), known.blocks);
    const hit = links.find(one => caret >= one.from && caret <= one.to);
    if (!hit) throw new Refusal("no-item", NO_ITEM);
    const action = known.openAction(hit.item);
    const stay = ui.stay(eye.signal);
    await stay.call(action.by, action.input);
  };

  return { update, openAtCursor };
}
