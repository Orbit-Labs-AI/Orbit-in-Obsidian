import { openPicker } from "../../contracts/embed.ts";
import { itemSources, type ItemSource } from "../../contracts/search.ts";
import type { Context, Draw, Item, Key, Look, Name } from "../../kernel/index.ts";
import { asWritten, h, mount, pair, PickerList, screens, state, type PickerOption } from "../../ui/index.ts";

type SourceMeta = { readonly kind: string; readonly name: Name; readonly icon: string };
type InsertAtCursor = (path: string, item: Key, eye: Parameters<Draw>[1]) => Promise<boolean>;

export function createPickerDialog(
  context: Context,
  isPrivatePath: (path: string, eye: Look) => Promise<boolean>,
  insertItemAtCursor: InsertAtCursor,
): Draw {
  let sources: readonly Item<SourceMeta, ItemSource>[] = [];
  context.defer(context.items(itemSources, all => { sources = all; }));

  return (screen, stay) => {
    const ui = context.use(screens);
    const input = openPicker.input.check(screen.input, "");
    const path = input.path ?? ui.note.peek()?.path;
    if (!path) { screen.close(); return; }

    const query = state("");
    const options = state<readonly PickerOption[]>([]);

    mount(screen, stay, surface => {
      surface.title(["插入条目", "Insert an item"]);
      let cancelled = false;
      surface.life.own(() => { cancelled = true; });

      void (async () => {
        const scope = stay.readPrivate() && await isPrivatePath(path, stay) ? "all" : "shared";
        if (cancelled || stay.signal.aborted) return;
        const seen = new Set<string>();
        const rows: PickerOption[] = [];
        for (const source of sources) {
          if (cancelled || stay.signal.aborted) return;
          let code: ItemSource | undefined;
          try { code = source.code ?? await source.load(); } catch { continue; }
          if (!code || cancelled || stay.signal.aborted) return;
          try {
            for await (const found of code.entries(stay, scope)) {
              if (cancelled || stay.signal.aborted) return;
              if (seen.has(found.item)) continue;
              seen.add(found.item);
              rows.push({
                id: found.item,
                label: asWritten(found.title || found.item),
                group: pair(source.data.name),
                icon: source.data.icon,
                ...(found.state ? { note: pair(found.state) } : found.where ? { note: asWritten(found.where) } : {}),
                keywords: [found.item, source.data.name.en, source.data.name.zh, ...(found.where ? [found.where] : [])],
              });
            }
          } catch { continue; }
        }
        if (!cancelled && !stay.signal.aborted) options.value = rows;
      })();

      return () => h(PickerList, {
        spec: {
          label: ["选择条目", "Choose an item"],
          empty: ["没有可插入的条目", "No items to insert"],
          options: () => options.value,
          kind: "generic",
          workspace: context.workspace.kind === "solo" ? "personal" : "team",
          wakeableOnly: false,
          multiple: false,
          query,
          showSearch: true,
          inline: false,
          selectedIds: () => [],
          onClose: reason => { if (reason !== "done") screen.close(); },
          onSelect: option => {
            void insertItemAtCursor(path, option.id as Key, stay).then(
              inserted => { if (inserted) screen.close(); },
              error => { ui.host.report(error, surface.ground); },
            );
          },
        },
      });
    });
  };
}
