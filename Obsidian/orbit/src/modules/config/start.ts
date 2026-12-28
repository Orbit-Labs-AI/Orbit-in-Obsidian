import type { Stay, Tx } from "../../kernel/index.ts";
import { beginStart, finishStart, start, type ModuleState, type Setting, type SettingsPartItem, type SettingsStay } from "../../contracts/config.ts";
import { Button, component, h, openDialog, s, SettingIntro, SettingSheet, state, type Child, type Screens, type Words } from "../../ui/index.ts";
import { PartRowView, SettingRowView } from "./rows.ts";
import { matchesWhen } from "./sentence.ts";

const words = {
  ready: ["Orbit 可以用了", "Orbit is ready"],
  readyIn: ["“{name}”的 Orbit 可以用了", "Orbit is ready in “{name}”"],
  found: ["它按这台设备的情况设成这样。带下划线的词可以改，以后也能在设置里改。", "This is what it found and set here. Change any underlined word now, or later in the settings."],
  later: ["以后想改什么，都在 Obsidian 设置的“Orbit in Obsidian”里。", "Whatever you want to change later is in Obsidian's settings, under Orbit in Obsidian."],
  go: ["开始使用", "Start"],
} satisfies Record<string, Words>;

/** Shown twice at most: once, and once more if Obsidian ended while the page stood there. */
export function begun(tx: Tx): { show: boolean } {
  const row = tx.get(start, "here");
  if (row?.seen) return { show: false };
  if (!row) tx.create(start, { shown: 1 }, { key: "here" });
  else if (row.shown < 2) tx.change(start, "here", { shown: row.shown + 1 });
  else { finished(tx); return { show: false }; }
  return { show: true };
}
export function finished(tx: Tx): void {
  if (tx.get(start, "here")) tx.change(start, "here", { seen: tx.now }); else tx.create(start, { shown: 1, seen: tx.now }, { key: "here" });
}

type Line = { readonly first: number; readonly id: string } & ({ readonly setting: Setting } | { readonly part: SettingsPartItem });
/** The settings themselves and the parts of pages that are marked `first`, of the modules that are there and on. */
export function firstLines(stay: SettingsStay, modules: readonly ModuleState[], parts: readonly SettingsPartItem[]): readonly Line[] {
  const env = { workspace: stay.workspace, form: stay.form, carrier: stay.carrier };
  return [
    ...modules.filter(({ state }) => state !== "off").flatMap(({ settings = [] }) => settings).filter(({ first, when }) => first !== undefined && matchesWhen(when, env)).map(setting => ({ first: setting.first!, id: setting.id, setting })),
    ...parts.filter(({ data }) => data.first !== undefined && matchesWhen(data.when, env)).map(part => ({ first: part.data.first!, id: part.id, part })),
  ].sort((a, b) => a.first - b.first || (a.id < b.id ? -1 : 1));
}

const FirstPage = component({
  id: "config-first-page",
  name: ["首页", "First page"],
  purpose: ["第一次启动时，用几句话说清 Orbit 设成了什么样。", "Says in a few sentences how Orbit is set when it starts for the first time."],
  props: { stay: s.own<SettingsStay>(), onDone: s.act() },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const { stay } = ui.props.peek(), modules = state<readonly ModuleState[] | null>(null), parts = state<readonly SettingsPartItem[] | null>(null);
  ui.life.own(stay.modules(next => { modules.value = next; }));
  ui.life.own(stay.parts(next => { parts.value = next; }));
  return ({ onDone }) => {
    if (!modules.value || !parts.value) return null;
    const lines = firstLines(stay, modules.value, parts.value);
    return h(SettingSheet, { act: h(Button, { label: words.go, tone: "main", onPress: onDone }) },
      h(SettingIntro, { text: lines.length ? words.found : words.later }),
      ...lines.map((line): Child => "setting" in line
        ? h(SettingRowView, { key: line.id, setting: line.setting, stay })
        : h(PartRowView, { key: line.id, part: line.part, stay })));
  };
});

/** Everything runs already; the page only tells, and waits for nobody. It stands in the first window: the one in which Orbit was switched on may be the settings, which close. */
export async function firstStart(ui: Screens, me: Stay, stay: SettingsStay) {
  const { show } = (await me.call(beginStart, {})).out;
  if (!show || stay.signal.aborted) return;
  const { workspace } = stay;
  openDialog(ui.host.home, ui.host.life, {
    key: "config.start", start: {}, width: "small",
    title: workspace.kind === "team" ? [words.readyIn[0].replace("{name}", workspace.name), words.readyIn[1].replace("{name}", workspace.name)] : words.ready,
    draw: form => h(FirstPage, { stay, onDone: () => { form.layer.close("done"); } }),
    onClose: reason => {
      if (["done", "closed", "escape", "outside"].includes(reason)) void me.call(finishStart, {});
    },
  });
}
