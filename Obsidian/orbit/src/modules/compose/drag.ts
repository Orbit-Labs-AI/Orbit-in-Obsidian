import { moveBlocks, openCompose } from "../../contracts/compose.ts";
import type { NoteText } from "../../contracts/docmodel.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { placeFor } from "../../shared/markdown/place.ts";
import type { Screens } from "../../ui/index.ts";
import { refused, type Journal } from "./journal.ts";
import { choice, type Picked } from "./menu.ts";

export function drop(source: NoteText, picked: Picked, target: NoteText, offset: number) {
  if (source.path === target.path) refused("same");
  const tree = parse(target.text), block = tree.blockAt(offset);
  return {
    ...choice(source, picked, null), to: target.path, toSince: target.version,
    ...block && { at: placeFor(tree, block), where: "after" as const },
  };
}

export function drag(journal: Journal, ui: Screens) {
  if (!ui.dragSelection || ui.host.hands.peek().form !== "computer") return;
  const { context } = journal, stay = ui.stay(context.signal);
  const label = context.say({ en: "Drag selected blocks to another note", zh: "拖动选中的块到另一篇笔记" });
  context.defer(ui.dragSelection(label, path => { void stay.call(openCompose, { as: "move", path }); }, async (picked, path, at) => {
    const source = await journal.read(picked.path, stay), target = await journal.read(path, stay);
    await stay.call(moveBlocks, drop(source, picked, target, at));
  }));
}
