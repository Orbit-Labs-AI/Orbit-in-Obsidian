import { Refusal, type Stay, type Tx } from "../../kernel/index.ts";
import { beginStart, finishStart, start, type ModuleState, type Name, type Setting, type SettingsPartItem, type SettingsStay, type Stop } from "../../contracts/config.ts";
import type { Surroundings } from "../../contracts/services.ts";
import { moduleGuides } from "../../contracts/system-guide.ts";
import { inspect as inspectTransfer, transferStatus } from "../../contracts/transfer.ts";
import { Button, component, h, isCovered, openDialog, s, SettingIntro, SettingSheet, type Child, type From, type Line as MenuLine, type Screens, type Words } from "../../ui/index.ts";
import type { Offers } from "./pictures.ts";
import { attempt, PartRowView, SettingRowView } from "./rows.ts";
import { matchesWhen } from "./sentence.ts";

const words = {
  ready: ["Orbit 可以用了", "Orbit is ready"],
  readyIn: ["“{name}”的 Orbit 可以用了", "Orbit is ready in “{name}”"],
  computer: ["以后从右下角的 Orbit 打开看板、收件箱和设置。", "Orbit at the bottom right opens the board, your inbox and the settings."],
  tablet: ["以后从左侧边栏打开看板和收件箱。", "The left sidebar has the board and your inbox."],
  phone: ["以后从右下角的菜单打开看板和收件箱。", "The menu at the bottom right has the board and your inbox."],
  found: ["下面的设置已按这台设备的情况选好，可以直接修改。", "The settings below fit this device and can be changed right here."],
  updated: ["Orbit 更新了", "Orbit was updated"],
  brought: ["更新带来了下面的设置，可以直接修改。", "The update brings these settings, which can be changed right here."],
  choice: ["更新带来了下面的选择。", "The update brings this choice."],
  go: ["开始使用", "Start"],
  on: ["继续", "Continue"],
} satisfies Record<string, Words>;

type BeginInput = { readonly settings: readonly string[]; readonly welcome?: boolean | undefined };
type Settings = { readonly settings: readonly string[] };
/** What is new to this device is shown twice at most: once, and once more if Obsidian ended while the page stood there. */
export function begun(tx: Tx, { settings, welcome }: BeginInput) {
  const row = tx.get(start, "here"), untold = settings.filter(id => !row?.told.includes(id)), again = Boolean(row?.seen);
  const firstOnly = Boolean(welcome && !row?.seen && !(row?.told.length) && untold.length === 0);
  const same = firstOnly ? (row !== undefined && row.on.length === 0) : untold.every(id => row?.on.includes(id));
  const show = untold.length > 0 ? (!same || (row?.shown ?? 0) < 2) : firstOnly && (!same || (row?.shown ?? 0) < 2);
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

/** Where Orbit is found on this device, and what stands below. Only a setting is set already; what is marked in a picture waits for the button that ends the page. */
export function introWords(again: boolean, lines: readonly Line[], form: Surroundings["form"]): readonly Words[] {
  const isSet = lines.some(line => "setting" in line);
  if (again) return [isSet ? words.brought : words.choice];
  return [words[form], ...isSet ? [words.found] : []];
}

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
    form: s.own<Surroundings["form"]>(),
    /** Where Start leads: the first of the ways in that are there now. */
    front: s.own<() => MenuLine | undefined>(),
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
  const go = (from: From) => {
    const { again, front, onDone } = ui.props.peek(), leads = again ? undefined : front();
    onDone();
    return leads?.onPress(from);
  };
  return ({ stay, again, lines, form, aside, onDone }) => {
    const beside = again ? [] : aside();
    return h(SettingSheet, {
      act: h(Button, { label: again ? words.on : words.go, tone: "main", onPress: go }),
      ...beside.length > 0 && { beside: beside.map(({ id, icon, label, onPress }) => h(Button, { key: id, label, ...icon && { icon }, onPress: from => { onDone(); return onPress(from); } })) },
    },
      ...introWords(again, lines, form).map((text, index) => h(SettingIntro, { key: `intro-${index}`, text })),
      ...lines.map((line): Child => "setting" in line
        ? h(SettingRowView, { key: line.id, setting: line.setting, feature: line.feature, stay })
        : h(PartRowView, { key: line.id, part: line.part, stay, offers })));
  };
});

/** What a watch shows at first. */
async function firstOf<T>(watch: (show: (value: T) => void) => Stop): Promise<T> {
  const { promise, resolve } = Promise.withResolvers<T>(), stop = watch(resolve);
  try { return await promise; } finally { stop(); }
}

async function cameFromEarlier(me: Stay): Promise<boolean> {
  if (me.may(inspectTransfer, {}).yes && (await me.call(inspectTransfer, {})).out.installed.length > 0) return true;
  if (me.may(transferStatus, {}).yes) {
    const { store, first, later } = (await me.call(transferStatus, {})).out;
    if (store !== null || first !== null || later.length > 0) return true;
  }
  return false;
}

const dismissedByPerson = (reason: string) =>
  reason === "done" || reason === "closed" || reason === "escape" || reason === "back" || reason === "outside";

const covered = (ui: Screens) => Boolean(ui.host?.home && typeof ui.host.front === "function" && isCovered(ui.host.home));
const HOST_MODAL = ".modal, .prompt";

async function waitForHostModal(ui: Screens, signal: AbortSignal): Promise<boolean> {
  if (!covered(ui)) return true;
  const win = ui.host.home.win.peek();
  const doc = win?.document;
  if (!doc?.body || !doc.querySelector(HOST_MODAL) || typeof win.MutationObserver !== "function") return false;
  return await new Promise<boolean>(resolve => {
    const done = (ok: boolean) => { observer.disconnect(); signal.removeEventListener("abort", onAbort); resolve(ok); };
    const onAbort = () => done(false);
    const observer = new win.MutationObserver(() => {
      if (signal.aborted) return done(false);
      if (!doc.querySelector(HOST_MODAL)) done(!covered(ui));
    });
    signal.addEventListener("abort", onAbort, { once: true });
    observer.observe(doc.body, { childList: true, subtree: true });
    if (!doc.querySelector(HOST_MODAL)) done(!covered(ui));
  });
}

/** Everything runs already; the page only tells, and waits for nobody. It stands in the first window once any Obsidian modal from enabling it has closed, and never over another open dialog. */
export async function firstStart(ui: Screens, me: Stay, stay: SettingsStay, form: Surroundings["form"]) {
  if (me.me === "unclaimed") return;
  const allModules = await firstOf(stay.modules);
  const lines = firstLines(stay, allModules, await firstOf(stay.parts));
  if (stay.signal.aborted || !(await waitForHostModal(ui, stay.signal))) return;
  const guideSetting = allModules.filter(({ state }) => state !== "off").flatMap(({ settings = [] }) => settings).find(({ id }) => id === moduleGuides.id);
  const guideOn = Boolean(guideSetting && stay.setting(guideSetting));
  const welcome = lines.length === 0 && guideOn && !(await cameFromEarlier(me));
  if (stay.signal.aborted || covered(ui)) return;
  const { show, again, settings } = (await me.call(beginStart, { settings: lines.map(({ id }) => id), ...(welcome ? { welcome: true } : {}) })).out;
  if (!show || stay.signal.aborted || covered(ui)) return;
  const { workspace } = stay, name = workspace.kind === "team" ? workspace.name : null, untold = lines.filter(({ id }) => settings.includes(id));
  let rendered = false;
  const own = ui.host.life.child();
  own.on(stay.signal as EventTarget, "abort", () => own.end());
  openDialog(ui.host.home, own, {
    key: "config.start", start: {}, width: "small",
    title: again ? words.updated : name === null ? words.ready : [words.readyIn[0].replace("{name}", name), words.readyIn[1].replace("{name}", name)],
    draw: page => {
      rendered = true;
      return h(FirstPage, { stay, again, lines: untold, form, front: () => ui.lines("ribbon")[0], aside: () => ui.lines("config.start"), onDone: () => { page.layer.close("done"); } });
    },
    onClose: reason => {
      own.end();
      if (rendered && dismissedByPerson(reason) && !stay.signal.aborted) {
        void Promise.resolve(me.call(finishStart, { settings })).catch((error: unknown) => {
          if (!stay.signal.aborted && !(error instanceof Refusal && error.reason === "over")) ui.host.report(error);
        });
      }
    },
  });
}
