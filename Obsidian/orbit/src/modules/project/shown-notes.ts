import type { ProjectKey } from "../../contracts/project.ts";
import type { Context, Draw, Name, Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { ActionRow, Button, fill, formatDay, h, list, mount, screens, state, type Words } from "../../ui/index.ts";
import { folderOf, nameOfFile, type Note, type ProjectNotes } from "./notes.ts";

const SHOWN = 20;
const words = {
  notes: ["笔记", "Notes"], none: ["还没有笔记", "No notes yet"], folder: ["文件夹", "Folder"], changed: ["修改于", "Changed"],
  all: ["全部 {n} 篇", "All {n}"], allIn: ["“{folder}”中的全部 {n} 篇", "All {n} in {folder}"],
} satisfies Record<string, Words>;

export const notesSay = (n: number): Name | null => n ? n === 1 ? { zh: "1 篇笔记", en: "1 note" } : { zh: `${n} 篇笔记`, en: `${n} notes` } : null;

/** The one folder in which all of them lie, for the line that leads to the rest. */
function common(notes: readonly Note[]): string {
  let shared = notes.length ? folderOf(notes[0]!.path) : "";
  for (const { path } of notes) while (shared && !path.startsWith(`${shared}/`)) shared = folderOf(shared);
  return shared;
}

export const drawNotes = (context: Context, of: (item: ProjectKey, stay: Stay) => ProjectNotes | null): Draw => (screen, stay) => {
  mount(screen, stay, surface => {
    const notes = of((screen.input as { readonly item: ProjectKey }).item, stay), shown = state<readonly Note[]>(notes?.all ?? []), whole = state(false);
    if (notes) surface.life.own(notes.follow(() => { shown.value = notes.all; }));
    const open = ({ path }: Note, beside: boolean) => {
      if (!beside) screen.close();
      return context.use(screens).notes.show(path);
    };
    return () => {
      const all = shown.value, rest = !whole.value && all.length > SHOWN, folder = common(all);
      return [
        list<Note>({
          label: words.notes, place: "project.notes", rows: rest ? all.slice(0, SHOWN) : all, id: ({ path }) => path, name: ({ path }) => nameOfFile(path), empty: words.none, onOpen: open,
          facts: [
            { id: "folder", name: words.folder, width: 168, draw: ({ path }) => folderOf(path) === folder ? null : folderOf(path).slice(folder ? folder.length + 1 : 0) },
            { id: "changed", name: words.changed, width: 104, end: true, draw: ({ changed }) => [formatDay(localDay(changed), "zh"), formatDay(localDay(changed), "en")] },
          ],
        }),
        rest && h(ActionRow, { label: words.notes }, h(Button, { label: folder ? fill(words.allIn, { n: all.length, folder }) : fill(words.all, { n: all.length }), onPress: () => { whole.value = true; } })),
      ];
    };
  });
};
