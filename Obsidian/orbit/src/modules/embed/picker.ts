import { openPicker } from "../../contracts/embed.ts";
import { itemSources, type ItemSource } from "../../contracts/search.ts";
import { Refusal, type Context, type Draw, type Item, type Key, type Look, type Name, type Stop } from "../../kernel/index.ts";
import { asWritten, h, mount, pair, PickerList, screens, state, type PickerOption } from "../../ui/index.ts";
import { sharedEye } from "./known.ts";

type SourceMeta = { readonly kind: string; readonly name: Name; readonly icon: string };
type InsertAtCursor = (path: string, item: Key, eye: Parameters<Draw>[1]) => Promise<boolean>;

const NO_CURSOR = openPicker.refuses!["no-cursor"]!;
const NO_ITEM = openPicker.refuses!["no-item"]!;

export function createPickerDialog(
  context: Context,
  isPrivatePath: (path: string, eye: Look) => Promise<boolean>,
  watchPrivacy: (listener: () => void) => Stop,
  insertItemAtCursor: InsertAtCursor,
): Draw {
  let sources: readonly Item<SourceMeta, ItemSource>[] = [];
  context.defer(context.items(itemSources, all => { sources = all; }));

  return (screen, stay) => {
    const ui = context.use(screens);
    const input = openPicker.input.check(screen.input, "");
    const active = ui.note.peek()?.path ?? null;
    const path = input.path ?? active;
    if (!path || path !== active || (ui.notes.caret?.(path) ?? null) === null) {
      screen.close();
      return;
    }

    const query = state("");
    const options = state<readonly PickerOption[]>([]);

    mount(screen, stay, surface => {
      surface.title(["插入条目", "Insert an item"]);
      let cancelled = false;
      let loadId = 0;
      let loadedScope: "all" | "shared" | null = null;
      let visibleIds = new Set<string>();
      surface.life.own(() => { cancelled = true; });

      const resolveScope = async (): Promise<"all" | "shared"> =>
        (await isPrivatePath(path, stay)) && stay.readPrivate() ? "all" : "shared";

      const loadRows = async (knownScope?: "all" | "shared"): Promise<void> => {
        const currentLoad = ++loadId;
        const scope = knownScope ?? await resolveScope();
        if (cancelled || stay.signal.aborted || currentLoad !== loadId) return;
        if (loadedScope !== null && loadedScope !== scope) {
          options.value = [];
          visibleIds = new Set();
        }
        const sourceEye = scope === "all" ? stay : sharedEye(stay);
        const seen = new Set<string>();
        const rows: PickerOption[] = [];
        for (const source of sources) {
          if (cancelled || stay.signal.aborted || currentLoad !== loadId) return;
          let code: ItemSource | undefined;
          try { code = source.code ?? await source.load(); } catch { continue; }
          if (!code || cancelled || stay.signal.aborted || currentLoad !== loadId) return;
          try {
            for await (const found of code.entries(sourceEye, scope)) {
              if (cancelled || stay.signal.aborted || currentLoad !== loadId) return;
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
        if (cancelled || stay.signal.aborted || currentLoad !== loadId) return;
        const scopeAfter = await resolveScope();
        if (cancelled || stay.signal.aborted || currentLoad !== loadId) return;
        if (scopeAfter !== scope) {
          await loadRows(scopeAfter);
          return;
        }
        loadedScope = scope;
        visibleIds = seen;
        options.value = rows;
      };

      surface.life.own(watchPrivacy(() => {
        void resolveScope().then(nextScope => {
          if (cancelled || stay.signal.aborted) return;
          if (loadedScope !== null && nextScope !== loadedScope) {
            options.value = [];
            visibleIds = new Set();
            loadedScope = null;
            void loadRows(nextScope);
          }
        });
      }));

      void loadRows();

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
            void (async () => {
              const currentActive = ui.note.peek()?.path ?? null;
              const currentCaret = currentActive ? ui.notes.caret?.(currentActive) ?? null : null;
              if (currentActive !== path || currentCaret === null) {
                options.value = [];
                visibleIds = new Set();
                throw new Refusal("no-cursor", NO_CURSOR);
              }
              const scopeNow = await resolveScope();
              if (cancelled || stay.signal.aborted) return false;
              if (loadedScope !== scopeNow) {
                options.value = [];
                visibleIds = new Set();
                loadedScope = null;
                await loadRows(scopeNow);
                if (cancelled || stay.signal.aborted) return false;
                if (!visibleIds.has(option.id)) {
                  throw new Refusal("no-item", NO_ITEM);
                }
              } else if (!visibleIds.has(option.id)) {
                throw new Refusal("no-item", NO_ITEM);
              }
              return insertItemAtCursor(path, option.id as Key, stay);
            })().then(
              inserted => { if (inserted) screen.close(); },
              error => { ui.host.report(error, surface.ground); },
            );
          },
        },
      });
    });
  };
}
