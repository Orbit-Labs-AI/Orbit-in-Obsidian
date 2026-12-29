import { command, contract, fence, flag, implement, operation, shape, text, view, way, type Module, type Screen, type Stay } from "../../../src/kernel/index.ts";
import { mount, screens, sentence } from "../../../src/ui/index.ts";

const what = { zh: "测试用的边界情形。", en: "An edge case for the tests." };
const read = { feature: "edges.main", what, does: "read", agent: "may" } as const;
const named = (id: string, zh: string, en: string) => ({ ...read, id, name: { zh, en } });
const nothing = shape({});

type Seen = { drawn: string[]; did: string[]; denied: string[]; early: string[] };
export const seen = (): Seen => (globalThis as unknown as { orbitEdges: Seen }).orbitEdges ??= { drawn: [], did: [], denied: [], early: [] };
const says = (id: string, zh: string, en: string) => ({ [id]: (screen: Screen, stay: Stay) => {
  seen().drawn.push(id + ":" + JSON.stringify(screen.input ?? null));
  mount(screen, stay, () => sentence(["{what}在这里。", "{what} stands here."], { what: [zh, en] }));
} });

const oneView = view({ id: "edges.one", feature: "edges.main", name: { zh: "一项", en: "One item" }, icon: "file", place: "main", input: shape({ id: text(40) }), type: "old-edges-one" });
const chooserView = view({ id: "edges.chooser", feature: "edges.main", name: { zh: "全部项", en: "All items" }, icon: "files", place: "main" });
const openChooser = operation({ ...named("edges.choose", "选一项", "Choose an item"), input: nothing });
const guarded = operation({ ...named("edges.guarded", "受控操作", "Guarded act"), input: nothing });
const needy = operation({ ...named("edges.needy", "缺目标的操作", "Lacks a target"), input: shape({ target: text(40) }) });
const crewAct = operation({ ...named("edges.crew-act", "团队操作", "Crew act"), input: nothing, when: { workspace: "team" } });
const mark = operation({ ...named("edges.mark", "标记这篇笔记", "Mark this note"), input: shape({ path: text(400), loud: flag() }) });
const edges = contract({
  id: "edges", name: { zh: "边界", en: "Edges" }, operations: { guarded, needy, crewAct, mark },
  gives: [...[guarded, needy, crewAct].flatMap(one => [command(one, one === guarded ? { hotkey: "Mod+Shift+J" } : {}), way("ribbon", one, { icon: "star" })]),
    way("menu", mark, { at: "file", input: { loud: true } }), command(mark, { needs: "note", hotkey: "Mod+Shift+K", input: { loud: true } }),
    way("menu", mark, { id: "edges.mark-desk", name: { zh: "在桌面上标记", en: "Mark at the desk" }, at: "file", input: { loud: true }, when: { module: { id: "desk" } } })],
});
const edgesModule: Module = { of: edges, load: async () => ({ default: implement(edges, () => ({
  operations: {
    guarded: () => { seen().did.push("guarded"); }, needy: () => {}, crewAct: () => {},
    mark: ({ path }) => { seen().did.push("mark:" + path); },
  },
})) }) };

const items = contract({ id: "items", name: { zh: "项", en: "Items" }, operations: { openChooser }, gives: [oneView, chooserView, command(openChooser), way("ribbon", openChooser, { icon: "star" })] });
const itemsModule: Module = { of: items, load: async () => ({ default: implement(items, context => ({
  operations: { openChooser: () => context.use(screens).open(chooserView) },
  gives: { ...says("edges.one", "一项", "One item"), ...says("edges.chooser", "全部项", "All items") } as never,
})) }) };

const keeper = contract({ id: "keeper", name: { zh: "守卫", en: "Keeper" }, guards: true });
const tabs = () => {
  const early = seen().early;
  for (const one of [...document.querySelectorAll<HTMLElement>(".workspace-tab-header-inner-title, .view-header-title, .orbit-empty-state-reason, .orbit-failed-state")]) {
    const text = one.innerText || one.textContent || "";
    if (text && !early.includes(text)) early.push(text);
  }
};
const keeperModule: Module = { of: keeper, load: async () => {
  tabs();
  await new Promise(done => setTimeout(done, 200));
  tabs();
  void (async () => {
    for (let turn = 0; turn < 80 && !document.querySelector(".orbit-empty-state-reason"); turn += 1) {
      await new Promise(done => setTimeout(done, 25));
      tabs();
    }
  })();
  return { default: implement(keeper, () => ({ guard: {
  may: ({ operation, input }) => seen().denied.some(one => one === operation.id || one === operation.id + ":" + (input as { path?: string } | undefined)?.path)
    ? { yes: false, code: "not-allowed", says: { zh: "守卫不允许。", en: "The keeper does not allow this." } } : { yes: true },
  sees: () => true,
} })) }; } };

const place = (id: string, zh: string, en: string, when: NonNullable<Module["of"]["when"]>, needs: readonly Module["of"][] = []) => {
  const shown = view({ id: id + ".view", feature: "edges.place", name: { zh, en }, icon: "monitor", place: "main" });
  const block = fence({ id: id + ".fence", feature: "edges.place", name: { zh, en }, icon: "monitor", fence: "orbit-" + id });
  const open = operation({ ...named(id + ".open", "打开" + zh, "Open " + en), input: nothing });
  const of = contract({ id, name: { zh, en }, when, needs, operations: { open }, gives: [shown, block, command(open), way("ribbon", open, { icon: "monitor" })] });
  return { of, load: async () => ({ default: implement(of, context => ({
    operations: { open: () => context.use(screens).open(shown) },
    gives: { ...says(id + ".view", zh, en), [id + ".fence"]: (_: string, screen: Screen, stay: Stay) => says(id + ".fence", zh, en)[id + ".fence"]!(screen, stay) } as never,
  })) }) } satisfies Module;
};
export const desk = place("desk", "桌面工具", "Desk tool", { device: "computer" });
export const pocket = place("pocket", "口袋工具", "Pocket tool", { device: "phone" });
export const crew = place("crew", "团队板", "Crew board", { workspace: "team" });
export const onDesk = place("ondesk", "桌面附件", "Desk extra", {}, [desk.of]);

const besideView = view({ id: "beside.view", feature: "edges.place", name: { zh: "团队旁边", en: "Beside the crew" }, icon: "users", place: "main", input: shape({ id: text(40) }), when: { module: { id: "crew" } } });
const besideBlock = fence({ id: "beside.fence", feature: "edges.place", name: { zh: "团队旁边", en: "Beside the crew" }, icon: "users", fence: "orbit-beside", when: { module: { id: "crew" } } });
const beside = contract({ id: "beside", name: { zh: "旁边", en: "Beside" }, gives: [besideView, besideBlock] });
const besideModule: Module = { of: beside, load: async () => ({ default: implement(beside, () => ({ gives: {
  ...says("beside.view", "团队旁边", "Beside the crew"), "beside.fence": (_: string, screen: Screen, stay: Stay) => says("beside.fence", "团队旁边", "Beside the crew")["beside.fence"]!(screen, stay),
} as never })) }) };

export const edgeModules: readonly Module[] = [edgesModule, itemsModule, keeperModule, desk, pocket, crew, onDesk, besideModule];
