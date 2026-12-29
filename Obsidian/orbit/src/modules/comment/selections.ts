import { evidence, type Evidence } from "../../contracts/anchor.ts";
import { commentRefusals, mostPassages, type SelectionKey } from "../../contracts/comment.ts";
import type { FileKey } from "../../contracts/document.ts";
import { DRAFTS_KEPT, drafts } from "../../contracts/editor.ts";
import { key, list, Refusal, shape, type Key, type Of, type Watch } from "../../kernel/index.ts";
import { fileOfPlace } from "../../shared/passage/index.ts";
import { state, type Keep } from "../../ui/index.ts";
import type { CurrentPrivacy } from "./privacy.ts";

const choice = shape({ selection: key("selection"), file: key("file"), reads: list(evidence, mostPassages) });
const saved = list(choice, DRAFTS_KEPT + 1);
const unavailable = { zh: "本机无法保存所选原文。草稿未改动。", en: "This device couldn’t keep the selected passages. The draft hasn’t changed." };
export type SelectionRow = Of<typeof choice>;
export type Selections = ReturnType<typeof selectionsFor>;
export const filesOf = (file: FileKey, reads: readonly Evidence[]) =>
  [file, ...reads.flatMap(read => read.around ? [fileOfPlace(read.place), fileOfPlace(read.around)] : [fileOfPlace(read.place)])];

export function selectionsFor(keep: Keep, owner: Pick<Watch, "me" | "all">, privacy: CurrentPrivacy, same: (a: Key, b: Key) => boolean) {
  const key = `comment.selections:${owner.me}`;
  const found = saved.check(keep.read(key) ?? []);
  if (!found.ok) throw new Refusal("failed", unavailable);
  const rows = state(found.value);
  const get = (selection: SelectionKey) => rows.peek().find(row => row.selection === selection);
  const writing = () => new Set([...owner.all(drafts)].flatMap(({ parts: [module, person, kind, id] }) =>
    module === "comment" && person === owner.me && kind === "new" && id ? [id] : []));
  const save = (next: readonly SelectionRow[]) => {
    if (!keep.write(key, next.length ? next : null)) throw new Refusal("failed", unavailable);
    rows.value = next;
  };
  return {
    rows, get,
    set({ selection, file, reads }: { selection?: SelectionKey; file: FileKey; reads: readonly Evidence[] }): SelectionKey {
      const row = selection && get(selection);
      if (!reads.length || (selection && !row && !writing().has(selection))) throw new Refusal("no-passage", commentRefusals["no-passage"]);
      const files = filesOf(file, reads);
      for (const target of new Set(files)) {
        const scope = privacy(target);
        if (scope !== "shared") throw new Refusal("private", scope === "private" ? commentRefusals.privatePassage : commentRefusals.private);
      }
      if (files.some(on => !same(file, on)) || row && !same(file, row.file)) throw new Refusal("other-note", commentRefusals["other-note"]);
      const next = choice.check({ selection: selection ?? `selection:${crypto.randomUUID()}`, file: row?.file ?? file, reads });
      if (!next.ok) throw new Refusal("invalid", commentRefusals["no-passage"]);
      const all = rows.peek().filter(item => item !== row);
      if (all.length >= DRAFTS_KEPT) {
        const active = writing(), unused = all.findIndex(item => !active.has(item.selection));
        if (unused >= 0) all.splice(unused, 1);
        else if (all.length > DRAFTS_KEPT) throw new Refusal("failed", unavailable);
      }
      save([...all, next.value]);
      return next.value.selection;
    },
    release(selection: SelectionKey) {
      if (get(selection) && !writing().has(selection)) save(rows.peek().filter(row => row.selection !== selection));
    },
  };
}
