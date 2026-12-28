import { command, contract, dialog, fence, implement, json, maybe, operation, Refusal, shape, text, view, way, type Module } from "../../../src/kernel/index.ts";
import { screens } from "../../../src/ui/host.ts";
import { Button, component, h, menu, mount, openDialog, s, state, TextField } from "../../../src/ui/index.ts";
import { createElement } from "preact";

const Words = component({ id: "sample-words", name: ["样例", "Sample"], purpose: ["样例", "Sample"], props: { text: s.words() }, words: {}, role: "note", keys: [], states: { rest: ["平时", "At rest"] } },
  ui => ({ text }) => createElement("p", ui.at(), ui.say(text)));

const what = { zh: "测试用的样例。", en: "A sample for the tests." };
const filter = shape({ filter: maybe(text(40)) });
export const listView = view({ id: "sample.list", feature: "sample.list", name: { zh: "样例清单", en: "Sample list" }, icon: "list", place: "main", input: filter, type: "old-sample-list" });
export const sideView = view({ id: "sample.side", feature: "sample.list", name: { zh: "样例侧栏", en: "Sample side" }, icon: "panel-right", place: "side" });
const read = { feature: "sample.list", what, does: "read", agent: "may" } as const;
export const openList = operation({ ...read, id: "sample.open", name: { zh: "打开样例清单", en: "Open the sample list" }, input: filter });
export const openSide = operation({ ...read, id: "sample.open-side", name: { zh: "打开样例侧栏", en: "Open the sample side" }, input: shape({}) });
export const look = operation({ ...read, id: "sample.look", name: { zh: "看打开的笔记", en: "Look at the note" }, input: shape({}), output: json() });
export const refuse = operation({ ...read, id: "sample.refuse", name: { zh: "被拒绝的操作", en: "A refused act" }, input: shape({}) });
export const break_ = operation({ ...read, id: "sample.break", name: { zh: "出错的操作", en: "A broken act" }, input: shape({}) });
export const create = operation({ ...read, id: "sample.create", name: { zh: "新建样例", en: "New sample" }, input: shape({ title: text(80) }), agent: "never" });
export const touch = operation({ ...read, id: "sample.touch", name: { zh: "处理这篇笔记", en: "Handle this note" }, input: shape({ path: text(400) }) });
export const newDialog = dialog({ id: "sample.new", feature: "sample.list", name: { zh: "新建样例", en: "New sample" }, icon: "plus", size: "small", input: shape({ title: maybe(text(80)) }), main: create });
export const sampleFence = fence({ id: "sample.fence", feature: "sample.list", name: { zh: "样例块", en: "Sample block" }, icon: "code", fence: "orbit-sample" });

export const sample = contract({
  id: "sample", name: { zh: "样例", en: "Sample" },
  operations: { look, openList, openSide, refuse, break_, create, touch },
  gives: [listView, sideView, newDialog, sampleFence,
    command(openList, { icon: "list", replaces: ["team/orbit-old/command/open-list"] }), command(openSide), command(refuse), command(break_), command(create),
    way("ribbon", openList, { icon: "list", input: { filter: "ribbon" } }),
    way("menu", touch, { at: "file", icon: "list" }),
    way("menu", openList, { id: "sample.menu-open", at: "sample", group: "open", input: { filter: "menu" } }),
    way("menu", refuse, { id: "sample.menu-refuse", at: "sample", group: "danger" }),
    way("menu", create, { id: "sample.menu-create", at: "sample", group: "change" })],
});

type Seen = { drawn: string[]; ended: string[]; did: string[]; fail?: boolean };
const seen = (): Seen => (globalThis as unknown as { orbitSample: Seen }).orbitSample ??= { drawn: [], ended: [], did: [] };

export const sampleModule: Module = { of: sample, load: async () => ({ default: implement(sample, context => {
  if (seen().fail) throw new Error("the sample was told to fail");
  const ui = () => context.use(screens);
  const refusal = () => new Refusal("not-allowed", { zh: "样例不允许这样做。", en: "The sample does not allow this." });
  return {
    operations: {
      openList: input => ui().open(listView, input),
      look: () => { const { note } = ui(); return { note: note.value && { ...note.value } }; },
      openSide: () => ui().open(sideView),
      refuse: async () => { throw refusal(); },
      break_: async () => { throw new Error("broken on purpose"); },
      create: async ({ title }) => { seen().did.push("create:" + title); },
      touch: async ({ path }) => { seen().did.push("touch:" + path); },
    },
    gives: {
      "sample.list": (screen, stay) => {
        const { filter } = screen.input as { filter?: string };
        seen().drawn.push("list:" + (filter ?? ""));
        stay.leaving(() => { seen().ended.push("list:" + (filter ?? "")); });
        if (filter) screen.title("List " + filter);
        mount(screen, stay, () => [
          h(Words, { text: ["清单 " + (filter ?? "全部"), "List " + (filter ?? "all")] }),
          h(Button, { label: ["不等结果", "Unheard"], onPress: () => { void stay.call(refuse, {}); } }),
          h(Button, { label: ["等结果", "Heard"], onPress: async () => { await stay.call(refuse, {}); } }),
          h(Button, { label: ["更多", "More"], onPress: menu(() => ui().lines("sample")) }),
          h(Button, { label: ["自己开窗", "Own dialog"], onPress: () => { openDialog(ui().here, ui().host.life, { key: "own", title: ["自己的窗口", "Own"], start: {}, draw: () => h(Words, { text: ["在这里", "Here"] }) }); } }),
        ]);
      },
      "sample.side": (screen, stay) => { seen().drawn.push("side"); mount(screen, stay, () => h(Words, { text: ["侧栏", "Side"] })); },
      "sample.new": (screen, stay) => {
        const title = state((screen.input as { title?: string }).title ?? "");
        seen().drawn.push("new");
        stay.leaving(() => { seen().ended.push("new"); });
        mount(screen, stay, () => [
          h(TextField, { label: ["标题", "Title"], value: title }),
          h(Button, { label: ["创建", "Create"], tone: "main", onPress: async from => { await stay.call(create, { title: title.value }, { press: screen.pressed(from.event) }); screen.close(); } }),
        ]);
      },
      "sample.fence": (source, screen, stay) => { mount(screen, stay, () => h(Words, { text: ["块 " + source, "Block " + source] })); },
    },
  };
}) }) };
