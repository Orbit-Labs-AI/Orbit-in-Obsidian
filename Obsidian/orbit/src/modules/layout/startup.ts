import { openStartupViews, setStartupViews, startupConfig, type LayoutHost, type StartupEntry } from "../../contracts/layout.ts";
import { type Draw, type Item, type Screen, type Stay, type ViewData } from "../../kernel/index.ts";
import { withoutMarkdownExtension } from "../../shared/path.ts";
import {
  ActionRow, AlertBar, asWritten, Button, choiceMenu, fill, h, menu, notes, pair, popover, SettingIntro, SettingItemRow, state, UnfoldingAction,
  type From, type Line, type Live, type Surface, type Words,
} from "../../ui/index.ts";
import { opensEmpty, panelNames, typesOf } from "./panels.ts";
import { validStartupEntry } from "./workspace.ts";

const places = {
  tab: ["新标签页", "New tab"], left: ["左侧边栏", "Left sidebar"], right: ["右侧边栏", "Right sidebar"],
} as const;
const addNotes = { en: "Add notes", zh: "添加笔记" };
const addView: Words = ["添加视图", "Add view"];
const changeView: Words = ["更换视图", "Change view"];
const changeNote = { en: "Change note", zh: "更换笔记" };
const full: Words = ["启动列表最多包含 20 项。", "The startup list holds up to 20 items."];

export function startupEditor(
  { screen, stay }: Surface<Screen, Stay>, scope: "person" | "team", initial: readonly StartupEntry[],
  shown: Live<readonly Item<ViewData, Draw>[]>, host?: LayoutHost,
) {
  const team = scope === "team", revision = team && stay.get(startupConfig, "team")?.$.revision;
  const draft = state(initial), omitted = state<Words | null>(null);
  const save = async ({ event }: From) => {
    const entries = draft.peek();
    const { out } = await stay.call(setStartupViews, { scope, entries }, { press: screen.pressed(event), ...revision && { expect: revision } });
    if (!out.leftOut.length) return screen.close();
    const paths = out.leftOut.map(n => entries[n - 1]!.target).join(", ");
    omitted.value = fill(["已保存 {n} 项。以下笔记未确认可供团队查看，未加入列表：{paths}", "Saved {n} items. These notes were not shared with the team: {paths}"], { n: out.count, paths });
  };
  const open = async ({ event }: From) => {
    await stay.call(openStartupViews, { scope }, { press: screen.pressed(event) });
    screen.close();
  };
  const chooseNote = (index?: number) => {
    const label = index === undefined ? addNotes : changeNote;
    return popover({ title: pair(label), draw: close => notes({
      label, linked: () => draft.peek().filter(entry => entry.kind === "note").map(entry => entry.target),
      most: index === undefined ? 20 - draft.peek().length : 1,
      onApply: paths => {
        const next = [...draft.peek()];
        next.splice(index ?? next.length, index === undefined ? 0 : 1,
          ...paths.map((target): StartupEntry => ({ kind: "note", target, place: index === undefined ? "tab" : next[index]!.place })));
        draft.value = next;
      },
    }, close) });
  };

  return () => {
    if (omitted.value) return h(AlertBar, { text: omitted.value, tone: "warn", exits: [{ label: ["完成", "Done"], onPress: () => screen.close() }] });
    const entries = draft.value, names = panelNames(shown.value, host);
    const registered = new Set(host?.registeredViews?.() ?? []);
    const available = shown.value.filter(opensEmpty).flatMap(view => {
      const target = typesOf(view).find(type => !registered.size || registered.has(type));
      return target ? [{ target, label: pair(view.data.name), icon: view.data.icon }] : [];
    });
    for (const target of registered) {
      if (names.own.has(target)) continue;
      const name = names.called(target);
      if (name && validStartupEntry({ kind: "view", target, place: "tab" })) available.push({ target, label: asWritten(name), icon: "app-window" });
    }
    const choices = available.filter(view => !entries.some(entry => entry.kind === "view" && entry.target === view.target));
    const chooseView = (index?: number) => choiceMenu(index === undefined ? addView : changeView, choices, ({ target, label, icon }) => ({
      id: `layout.view.${target}`, label, icon, onPress: () => {
        const next = [...entries];
        next.splice(index ?? next.length, index === undefined ? 0 : 1, { kind: "view", target, place: index === undefined ? "tab" : next[index]!.place });
        draft.value = next;
      },
    }));
    const move = (at: number, to?: number) => {
      const next = [...entries];
      next.splice(at, 1);
      if (to !== undefined) next.splice(to, 0, entries[at]!);
      draft.value = next;
    };
    const row = (entry: StartupEntry, at: number) => {
      const { target, kind, place } = entry;
      const view = names.own.get(target), called = kind === "view" && names.called(target);
      const name: Words = kind === "note" ? asWritten(withoutMarkdownExtension(target)) : view?.name ?? (called ? asWritten(called) : ["视图不可用", "Unavailable view"]);
      const options: Line[] = [];
      if (kind === "note") options.push({ id: "layout.change-note", label: pair(changeNote), icon: "replace", onPress: chooseNote(at) });
      else if (choices.length) options.push({ id: "layout.change-view", label: changeView, icon: "replace", onPress: chooseView(at) });
      if (at) options.push({ id: "layout.up", label: ["上移", "Move up"], icon: "arrow-up", onPress: () => move(at, at - 1) });
      if (at < entries.length - 1) options.push({ id: "layout.down", label: ["下移", "Move down"], icon: "arrow-down", onPress: () => move(at, at + 1) });
      options.push({ id: "layout.remove", section: "danger", label: ["移除", "Remove"], icon: "x", onPress: () => move(at) });
      return h(SettingItemRow, { key: at, name, icon: kind === "note" ? "file-text" : view?.icon ?? "app-window",
        ...kind === "note" && !names.has(target) && { beside: ["找不到笔记", "Note not found"] as Words },
      },
      h(Button, { label: places[place], icon: "chevrons-up-down", onPress: choiceMenu(["打开位置", "Open in"], ["tab", "left", "right"] as const, next => ({
        id: `layout.place.${next}`, label: places[next], current: next === place,
        onPress: () => { draft.value = entries.map((item, i) => i === at ? { ...item, place: next } : item); },
      })) }),
      h(UnfoldingAction, { label: ["更多操作", "More actions"], icon: "ellipsis", words: "icon", onPress: menu(options) }));
    };
    const info: Words = team
      ? ["团队成员首次使用且没有已保存的布局时，按此顺序打开。仅可推荐共享笔记。", "For team members starting without a saved layout, these items open in order on first use. Only shared notes can be recommended."]
      : stay.workspace.kind === "team"
        ? ["每次打开仓库时按此顺序打开。此列表仅保存在本机。", "These items open in order each time you open this vault. The list stays on this device."]
        : ["每次打开仓库时按此顺序打开，跳过已打开或找不到的项目。", "Items open in this order each time you open the vault. Missing or already open items are skipped."];
    const changed = draft.value !== initial;
    return [
      h(SettingIntro, { key: "info", text: info }),
      ...entries.map(row),
      h(ActionRow, { key: "actions", label: ["启动列表", "Startup list"], end: [
        h(Button, { key: "cancel", label: ["取消", "Cancel"], onPress: () => screen.close() }),
        changed ? h(Button, { key: "save", label: team ? ["保存团队推荐", "Save for team"] : ["保存", "Save"], tone: "main", onPress: save })
          : !team && entries.length > 0 && h(Button, { key: "open", label: ["立即打开", "Open now"], tone: "main", onPress: open }),
      ] },
      h(Button, { icon: "file-plus", label: pair(addNotes), onPress: chooseNote(), ...entries.length >= 20 && { blocked: full } }),
      choices.length > 0 && h(Button, { icon: "panels-top-left", label: addView, onPress: chooseView(), ...entries.length >= 20 && { blocked: full } })),
    ];
  };
}
