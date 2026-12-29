import { PRODUCT_NAME } from "../../kernel/brand.ts";
import { Refusal, type Stay, type Tx } from "../../kernel/index.ts";
import { beginStart, finishStart, start, type ModuleState, type Name, type Setting, type SettingsPartItem, type SettingsStay, type Stop } from "../../contracts/config.ts";
import { Button, component, h, openDialog, s, SettingIntro, SettingSheet, SettingWays, UnfoldingAction, type Child, type Line as MenuLine, type Screens, type Words } from "../../ui/index.ts";
import type { Offers } from "./pictures.ts";
import { attempt, PartRowView, SettingRowView } from "./rows.ts";
import { matchesWhen } from "./sentence.ts";

const words = {
  ready: ["Orbit 可以用了", "Orbit is ready"],
  readyIn: ["“{name}”的 Orbit 可以用了", "Orbit is ready in “{name}”"],
  found: ["它按这台设备的情况设成这样。带下划线的词可以改，以后也能在设置里改。", "This is what it found and set here. Change any underlined word now, or later in the settings."],
  later: [`以后想改什么，都在 Obsidian 设置的“${PRODUCT_NAME}”里。`, `Whatever you want to change later is in Obsidian's settings, under ${PRODUCT_NAME}.`],
  updated: ["Orbit 更新了", "Orbit was updated"],
  brought: ["更新带来了下面的设置。带下划线的词可以改，以后也能在设置里改。", "This is new. Change any underlined word now, or later in the settings."],
  choice: ["更新带来了下面的选择。", "The update brings this choice."],
  paletteOne: ["以后可以在命令面板里输入 Orbit 找到它。", "Later you find it in the command palette, under Orbit."],
  palette: ["以后可以在命令面板里输入 Orbit 找到它们。", "Later you find them in the command palette, under Orbit."],
  go: ["开始使用", "Start"],
} satisfies Record<string, Words>;

type Settings = { readonly settings: readonly string[] };
/** What is new to this device is shown twice at most: once, and once more if Obsidian ended while the page stood there. */
export function begun(tx: Tx, { settings }: Settings) {
  const row = tx.get(start, "here"), untold = settings.filter(id => !row?.told.includes(id)), again = Boolean(row?.seen);
  const same = untold.every(id => row?.on.includes(id)), show = !untold.length ? false : !same || (row?.shown ?? 0) < 2;
  if (!show) return { show, again, settings: [] };
  const shown = same && row ? row.shown + 1 : 1;
  if (row) tx.change(start, "here", { on: untold, shown }); else tx.create(start, { told: [], on: untold, shown }, { key: "here" });
  return { show, again, settings: untold };
}
export function finished(tx: Tx, { settings }: Settings): void {
  if (tx.by.agent && settings.length > 0) {
    throw new Refusal("person-only", {
      zh: "只有本人确认首次启动页后才能记录已告知的设置。",
      en: "Only the person confirming the first page can record disclosed settings.",
    });
  }
  const row = tx.get(start, "here");
  const disclosed = row && row.shown > 0 ? settings.filter(id => row.on.includes(id)) : [];
  const told = [...new Set([...row?.told ?? [], ...disclosed])];
  const now = { told, on: [], shown: 0, ...(disclosed.length || row?.seen || settings.length === 0 ? { seen: tx.now } : {}) };
  if (row) tx.change(start, "here", now); else if (settings.length === 0) tx.create(start, now, { key: "here" });
}

type Line = { readonly first: number; readonly id: string } & ({ readonly setting: Setting; readonly feature: Name } | { readonly part: SettingsPartItem });
export const paletteWords = (count: number): Words => count === 1 ? words.paletteOne : words.palette;

/** Only a setting has underlined words; a choice in pictures says itself what a press does. */
export const introWords = (again: boolean, lines: readonly Line[]): Words =>
  lines.some(line => "setting" in line) ? again ? words.brought : words.found : again ? words.choice : words.later;

/** The settings themselves and the parts of pages that are marked `first`, of the modules that are there and on. */
export function firstLines(stay: SettingsStay, modules: readonly ModuleState[], parts: readonly SettingsPartItem[]): readonly Line[] {
  const env = { workspace: stay.workspace, form: stay.form, carrier: stay.carrier };
  return [
    ...modules.filter(({ state }) => state !== "off").flatMap(({ settings = [], name }) => settings.filter(({ first, when }) => first !== undefined && matchesWhen(when, env)).map(setting => ({ first: setting.first!, id: setting.id, setting, feature: name }))),
    ...parts.filter(({ data }) => data.first !== undefined && matchesWhen(data.when, env)).map(part => ({ first: part.data.first!, id: part.id, part })),
  ].sort((a, b) => a.first - b.first || (a.id < b.id ? -1 : 1));
}

const FirstPage = component({
  id: "config-first-page",
  name: ["首页", "First page"],
  purpose: ["第一次启动时，用几句话说清 Orbit 设成了什么样。", "Says in a few sentences how Orbit is set when it starts for the first time."],
  props: {
    stay: s.own<SettingsStay>(),
    again: s.flag(),
    lines: s.own<readonly Line[]>(),
    intro: s.words(),
    ways: s.own<() => readonly MenuLine[]>(),
    /** What a module offers to somebody who is new here, such as the guide. */
    aside: s.own<() => readonly MenuLine[]>(),
    onDone: s.act(),
  },
  words: {},
  role: "group",
  keys: [],
  states: { rest: ["平时", "At rest"] },
}, ui => {
  const offers: Offers = new Map(), { home } = ui.host;
  ui.life.own(() => {
    const { stay } = ui.props.peek();
    if (!stay.signal.aborted) for (const act of offers.values()) void attempt(home, () => stay.invoke?.(act));
  });
  return ({ stay, again, lines, intro, ways, aside, onDone }) => {
    const open = ways(), beside = again ? [] : aside();
    return h(SettingSheet, {
      act: h(Button, { label: words.go, tone: "main", onPress: onDone }),
      ...beside.length > 0 && { beside: beside.map(({ id, icon, label, onPress }) => h(Button, { key: id, label, ...icon && { icon }, onPress: from => { onDone(); return onPress(from); } })) },
    },
      h(SettingIntro, { text: intro }),
      ...lines.map((line): Child => "setting" in line
        ? h(SettingRowView, { key: line.id, setting: line.setting, feature: line.feature, stay })
        : h(PartRowView, { key: line.id, part: line.part, stay, offers })),
      open.length > 0 && h(SettingWays, { key: "ways" }, ...open.map(({ id, icon = "circle", label, onPress }) =>
        h(UnfoldingAction, { key: id, icon, label, words: "shown", onPress: from => { onDone(); return onPress(from); } }))),
      open.length > 0 && h(SettingIntro, { key: "palette", text: paletteWords(open.length) }));
  };
});

/** What a watch shows at first. */
async function firstOf<T>(watch: (show: (value: T) => void) => Stop): Promise<T> {
  const { promise, resolve } = Promise.withResolvers<T>(), stop = watch(resolve);
  try { return await promise; } finally { stop(); }
}

/** Everything runs already; the page only tells, and waits for nobody. It stands in the first window: the one in which Orbit was switched on may be the settings, which close. */
export async function firstStart(ui: Screens, me: Stay, stay: SettingsStay) {
  const lines = firstLines(stay, await firstOf(stay.modules), await firstOf(stay.parts));
  const { show, again, settings } = (await me.call(beginStart, { settings: lines.map(({ id }) => id) })).out;
  if (!show || stay.signal.aborted) return;
  const { workspace } = stay, name = workspace.kind === "team" ? workspace.name : null, untold = lines.filter(({ id }) => settings.includes(id));
  let rendered = false;
  const own = ui.host.life.child();
  own.on(stay.signal as EventTarget, "abort", () => own.end());
  openDialog(ui.host.home, own, {
    key: "config.start", start: {}, width: "small",
    title: again ? words.updated : name === null ? words.ready : [words.readyIn[0].replace("{name}", name), words.readyIn[1].replace("{name}", name)],
    draw: form => {
      rendered = true;
      return h(FirstPage, { stay, again, lines: untold, ways: () => ui.lines("ribbon"), aside: () => ui.lines("config.start"), intro: introWords(again, untold), onDone: () => { form.layer.close("done"); } });
    },
    onClose: reason => {
      own.end();
      if (rendered && reason === "done" && !stay.signal.aborted) {
        void Promise.resolve(me.call(finishStart, { settings })).catch((error: unknown) => {
          if (!stay.signal.aborted && !(error instanceof Refusal && error.reason === "over")) ui.host.report(error);
        });
      }
    },
  });
}
