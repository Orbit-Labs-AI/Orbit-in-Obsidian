import {
  deleteTeamLayout, dialogOffers, publishTeamLayout, resetSidebarDefaults, windowInput, type LayoutHost, type StartupEntry,
} from "../../contracts/layout.ts";
import { views, type Draw, type Item, type Line, type Name, type Of, type Stay, type ViewData } from "../../kernel/index.ts";
import { ActionRow, AlertBar, Button, h, mount, pair, SettingIntro, WindowSketch, type From, type Words } from "../../ui/index.ts";
import { panelNames, sketchOf } from "./panels.ts";
import { startupEditor } from "./startup.ts";
import { captureSidebars, hasGhostLeaf, leafType, walkTree } from "./workspace.ts";

type Panel = NonNullable<Of<typeof windowInput>["panel"]>;
const names = {
  person: { en: "My startup views and notes", zh: "我的启动视图和笔记" },
  team: { en: "Team startup recommendation", zh: "团队推荐的启动列表" },
  publish: { en: "Offer sidebars to the team", zh: "向团队推荐侧边栏布局" },
  reset: { en: "Default right sidebar tabs", zh: "右侧边栏默认标签页" },
};
const reset = {
  en: "Adds missing default Orbit tabs and closes duplicate tabs and the Backlinks, Outgoing links, Outline, Footnotes and Tags tabs on the right. You can undo this change.",
  zh: "补齐右侧边栏中缺少的 Orbit 默认标签页，关闭重复的标签页和反向链接、出链、大纲、脚注、标签。此操作可撤销。",
};
const offer = {
  en: "Offer the current sidebar arrangement without open notes, searches or startup lists. Each member decides whether to apply it.",
  zh: "仅推荐当前侧边栏布局，不包含打开的笔记、搜索内容或启动列表。成员可自行决定是否应用。",
};
const available = (panel: Panel, stay: Stay, desktop: boolean) => {
  switch (panel) {
    case "person": return true;
    case "team": return stay.workspace.kind === "team" && stay.may(deleteTeamLayout).yes;
    case "publish": return desktop && stay.workspace.kind === "team" && stay.may(publishTeamLayout).yes;
    case "reset": return desktop && stay.may(resetSidebarDefaults).yes;
  }
};
export function windowRows(stay: Stay, desktop: boolean) {
  const rows: Line[] = [];
  const add = (panel: Panel, what: Name, words: Name) => {
    const name = names[panel];
    if (available(panel, stay, desktop)) rows.push({ kind: "row", id: `layout.window.${panel}`, name, what,
      control: { words, act: { opens: dialogOffers, input: { panel }, name } } });
  };
  const edit = { en: "Edit list", zh: "编辑列表" };
  add("person", stay.workspace.kind === "team"
    ? { en: "Choose what opens each time this vault starts on this device. Your list stays on this device.", zh: "选择在本机每次打开仓库时启动的内容。列表仅保存在本机。" }
    : { en: "Choose which views and notes open each time you open this vault, and where they appear.", zh: "选择每次打开仓库时要打开的视图和笔记，并指定显示位置。" }, edit);
  add("team", { en: "Recommend views and shared notes to the team. They open automatically only on first use without a saved window layout.", zh: "向团队推荐视图和共享笔记。仅在首次使用且没有已保存的窗口布局时自动打开。" }, edit);
  add("publish", offer, { en: "Preview", zh: "预览" });
  add("reset", reset, { en: "Review reset", zh: "查看重置内容" });
  return rows;
}

export function drawWindow(host: LayoutHost | undefined, startupOf: (scope: "person" | "team") => readonly StartupEntry[], offers: Draw): Draw {
  return (screen, stay) => {
    const { panel } = windowInput.check(screen.input ?? {}, "");
    if (!panel) return offers(screen, stay);
    if (!available(panel, stay, host?.desktop ?? true)) return screen.close();
    mount(screen, stay, surface => {
      const title = pair(names[panel]);
      surface.title(title);
      const actions = (label: Words, onPress: (from: From) => Promise<void>) => h(ActionRow, { label: title },
        h(Button, { label: ["取消", "Cancel"], onPress: () => screen.close() }),
        h(Button, { tone: "main", label, onPress }));
      if (panel === "reset") return [
        h(SettingIntro, { text: pair(reset) }),
        actions(["重置标签页", "Reset tabs"], async ({ event }) => {
          await stay.call(resetSidebarDefaults, {}, { press: screen.pressed(event) });
          screen.close();
        }),
      ];
      const shown = surface.items<Item<ViewData, Draw>>(views);
      if (panel !== "publish") return startupEditor(surface, panel, startupOf(panel), shown, host);
      const capture = captureSidebars(host?.getWorkspaceLayout?.() ?? null);
      if (!capture || hasGhostLeaf(capture)) return h(AlertBar, { tone: "warn", text: pair(publishTeamLayout.refuses!["ghost-leaf"]!) });
      // A view can store arbitrary data even in its title. Offer panel types, not the view payload or local ribbon choices.
      const sidebars = { ...capture, ribbonHidden: {} };
      for (const side of [sidebars.left, sidebars.right]) walkTree(side, node => {
        const type = leafType(node);
        if (type) node.state = { type };
        else delete node.state;
      });
      return () => [
        h(SettingIntro, { text: pair(offer) }),
        h(WindowSketch, { label: title, ...sketchOf(sidebars, sidebars, panelNames(shown.value, host)), middle: { groups: [] } }),
        actions(["推荐给团队", "Offer to team"], async ({ event }) => {
          await stay.call(publishTeamLayout, { sidebars }, { press: screen.pressed(event) });
          screen.close();
        }),
      ];
    });
  };
}
