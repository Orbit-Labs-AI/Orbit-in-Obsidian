import { command, contract, implement, operation, shape, view, way, type Draw, type Module, type When } from "../../../src/kernel/index.ts";
import { modules as real } from "../../../src/modules/index.ts";
import { h, mount, screens, state, TextField } from "../../../src/ui/index.ts";

type Spec = { readonly zh: string; readonly en: string; readonly rank: number; readonly icon: string; readonly side?: true; readonly when?: When; readonly forgets?: true };
/** A place with a search, which is its look. One that forgets keeps it to itself, as a page does that knows nothing of tabs yet. */
function place(id: string, { zh, en, rank, icon, side, when, forgets }: Spec): Module {
  const name = { zh, en }, page = view({ id: `${id}.page` as const, feature: `${id}.page` as const, name, icon, place: side ? "side" : "main", rank });
  const open = operation({ id: `${id}.open` as const, feature: `${id}.page` as const, name: { zh: `打开${zh}`, en: `Open ${en}` }, what: name, does: "read", agent: "may", input: shape({}) });
  const of = contract({ id, name, ...when && { when }, operations: { open }, gives: [page, command(open), ...rank === 11 ? [way("ribbon", open, { icon })] : []] });
  return { of, load: async () => ({ default: implement(of, context => ({
    operations: { open: () => context.use(screens).open(page) },
    gives: { [page.id]: ((screen, stay) => {
      const { search: kept } = (screen.look ?? {}) as { search?: string }, search = state(kept ?? "");
      mount(screen, stay, ({ life }) => {
        if (!forgets) life.effect(() => { screen.keep?.({ search: search.value }); });
        return () => h(TextField, { label: [`查找${zh}`, `Find in ${en}`], value: search });
      });
    }) satisfies Draw },
  }) as never) }) };
}
const extra: readonly Module[] = [
  place("sheets", { zh: "表格", en: "Sheets", rank: 11, icon: "square-kanban" }),
  place("stiff", { zh: "旧页", en: "Old page", rank: 12, icon: "calendar", forgets: true }),
  place("talk", { zh: "留言板", en: "Message board", rank: 40, icon: "messages-square", when: { alone: { id: "helper" } } }),
  place("crews", { zh: "小组", en: "Crews", rank: 45, icon: "activity", when: { workspace: "team" } }),
  place("tray", { zh: "收件箱", en: "Inbox", rank: 10, icon: "inbox", side: true }),
  place("helper", { zh: "AlphainO", en: "AlphainO", rank: 20, icon: "bot", side: true }),
];
/** The real modules, and beside them the places that are still to come. */
export const withPlaces: readonly Module[] = [...real, ...extra];
