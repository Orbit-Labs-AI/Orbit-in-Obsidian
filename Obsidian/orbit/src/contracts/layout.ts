import {
  collection, command, contract, dialog, event, flag, give, json, list, maybe, moment, named, one,
  operation, orNull, property, service, setting, settingsPart, shape, signal, statusItems, text, way, whole, writes,
  type Given, type Json, type Of, type Rec, type Service, type StatusData,
} from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";

export const TEXT_WIDTH_MIN = 0;
export const TEXT_WIDTH_MAX = 100;
export const TEXT_WIDTH_STEP = 5;
export const TEXT_WIDTH_BASE_PX = 700;
export const TEXT_WIDTH_STEP_PX = 10;
export const TEXT_WIDTH_MAX_PX = TEXT_WIDTH_BASE_PX + TEXT_WIDTH_MAX * TEXT_WIDTH_STEP_PX;
export const DEFAULT_STATUS_MAX_VISIBLE = 4;

export function parseNoteWidth(raw: unknown): number | null {
  let value = raw;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d{1,4}(?:\.\d+)?$/.test(trimmed)) return null;
    value = Number(trimmed);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value >= TEXT_WIDTH_MIN && value <= TEXT_WIDTH_MAX) return Math.round(value);
  if (value >= TEXT_WIDTH_BASE_PX && value <= TEXT_WIDTH_MAX_PX) {
    return Math.min(TEXT_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, Math.round((value - TEXT_WIDTH_BASE_PX) / TEXT_WIDTH_STEP_PX)));
  }
  return null;
}

export type TextWidthSource = "note" | "device" | "person" | "team" | "normal";

const pathText = text(1_000, { zh: "仓库内的相对路径", en: "Vault-relative path" });
const idText = text(120);
const emptyInput = shape({});
const leftOut = list(whole(1, 20), 20, {
  zh: "没有放进去的启动条目，按给出的顺序从 1 数起：Orbit 还无法确认团队能看到它们",
  en: "Startup entries that stayed out, counted from 1 in the order given: Orbit can't tell yet that the team may see them",
});
const layoutGuardsRefuses = {
  "drag-in-progress": { zh: "正在拖放中，请松手后再切换布局。", en: "A drag is in progress; change layout when it ends." },
  "unsaved-draft": { zh: "笔记之外存在未保存的草稿，请先保存或关闭后再继续。", en: "Unsaved text is open outside a note; save or close it first." },
  "save-failed": { zh: "未能保存当前打开的笔记，已保持现有窗口不变，避免丢失内容。", en: "Could not save open notes, so the current window was left unchanged to avoid losing work." },
} as const;

export const startupEntryShape = shape({ kind: one("view", "note"), target: text(400), place: one("tab", "left", "right"), state: maybe(json(4_000)) });
export type StartupEntry = Of<typeof startupEntryShape>;
export const sidebarSnapshotShape = shape({ schema: whole(2, 2), form: one("computer"), left: json(32_000), right: json(32_000), ribbonHidden: named(flag(), 64) });
export type SidebarSnapshot = Of<typeof sidebarSnapshotShape>;
export const resolvedTextWidthShape = shape({
  value: whole(TEXT_WIDTH_MIN, TEXT_WIDTH_MAX), pixels: whole(TEXT_WIDTH_BASE_PX, TEXT_WIDTH_MAX_PX),
  source: one("note", "device", "person", "team", "normal"), noteOverride: orNull(whole(TEXT_WIDTH_MIN, TEXT_WIDTH_MAX)),
  fallbackValue: whole(TEXT_WIDTH_MIN, TEXT_WIDTH_MAX), fallbackSource: one("device", "person", "team", "normal"),
});
export type ResolvedTextWidth = Of<typeof resolvedTextWidthShape>;
export const pendingTabsOfferShape = shape({
  snapshotKey: text(180), fromDevice: text(80), fromDeviceName: text(120),
  paths: list(pathText, 40), active: orNull(pathText), savedAt: orNull(moment()),
});
export type PendingTabsOffer = Of<typeof pendingTabsOfferShape>;
export const teamOfferShape = shape({
  id: idText, revision: text(20_000), note: orNull(text(240)), digest: idText,
  publishedBy: orNull(idText), publishedAt: orNull(moment()), hasSidebars: flag(), startupCount: whole(0, 20),
});
export type TeamOffer = Of<typeof teamOfferShape>;

/** A status item whose icon alone stands in the bar; its words are said to a pointer and a screen reader. */
export interface SignStatusData extends StatusData { readonly sign: true }
export const statusSign = (data: StatusData): data is SignStatusData => (data as { readonly sign?: unknown }).sign === true;

export interface RenderedStatusEntry {
  readonly id: string;
  readonly name: { readonly zh: string; readonly en: string };
  readonly icon: string;
  readonly words: string;
  readonly tone: "quiet" | "attention";
  readonly clickable: boolean;
  /** Only its icon stands in the bar; the words are said to a pointer that rests on it and to a screen reader. */
  readonly sign: boolean;
}
export interface StatusBarHandlers {
  readonly language: "zh" | "en";
  onPress(id: string, at: Element, event: Event): void;
  onMore(anchor: HTMLElement, event: Event): void;
}
export interface StatusBarOptions {
  order(): readonly string[];
  actionFor(id: string): { readonly sign: boolean; open(at: Element, event: Event): void } | undefined;
}
export const ribbonRegistration = new WeakMap<object, (id: string, button: HTMLElement) => void>();

export interface LayoutHost {
  readonly statusBar?: {
    configure(options: StatusBarOptions): () => void;
    refresh(): void;
    snapshot(): { readonly visible: readonly RenderedStatusEntry[]; readonly overflow: readonly RenderedStatusEntry[]; readonly hiddenCount: number };
  };
  readonly desktop: boolean;
  readonly deviceName?: string | undefined;
  statusBarCapacity(): number;
  renderStatusBar(visible: readonly RenderedStatusEntry[], overflow: readonly RenderedStatusEntry[], handlers: StatusBarHandlers): void;
  clearStatusBar(): void;
  applyDeviceWidth?(pixels: number | null): void;
  refreshLeafWidths?(): { readonly activeNoteWidth: number | null };
  clearWidths?(): void;
  readLegacyTextWidth?(): number | null;
  hasStoredWorkspace?(): Promise<boolean>;
  isDragging?(): boolean;
  hasUnsavedDraft?(): boolean;
  saveEditors?(): Promise<void>;
  getWorkspaceLayout?(): Record<string, unknown> | null;
  changeWorkspaceLayout?(next: Record<string, unknown>): Promise<void>;
  getOpenMarkdownTabs?(): { readonly paths: readonly string[]; readonly active: string | null };
  openMarkdownTabs?(paths: readonly string[], active: string | null, mode: "append" | "replace", allow?: (path: string) => boolean): Promise<{ readonly opened: number; readonly skippedMissing: number }>;
  openStartupEntry?(entry: StartupEntry): Promise<boolean>;
  registeredViews?(): readonly string[];
  rightSidebarTypes?(): readonly string[];
  otherLeafTypes?(): readonly string[];
  closeRightLeaves?(indices: readonly number[]): number;
  seedRightLeaf?(type: string): Promise<boolean>;
  guardSideLeaf?(shouldRefuse: (type: string, side: string, options: unknown) => boolean): () => void;
  applyRibbonPrefs?(order: readonly string[], hidden: Readonly<Record<string, boolean>>): void;
  /** What the program calls a panel of its own, in its language. */
  viewName?(type: string): string | null;
  hasNote?(path: string): boolean;
  watchWorkspace?(handlers: { onLayoutChange(): void; onActiveLeafChange(type: string | null, inRight: boolean): void; onNoteWidthChange(): void; onIdleBlur(): void }): () => void;
}

export const layoutHost: Service<LayoutHost> = service<LayoutHost>(
  "layout.host",
  { zh: "当前环境无法访问窗口布局宿主。", en: "Window layout host is not available here." },
  ["layout"],
);

export const deviceState = collection({
  id: "layout.device-state", feature: "layout.sidebar-defaults", place: "device",
  name: { zh: "这台设备的窗口布局状态", en: "This device window layout state" },
  key: { device: text(80) },
  fields: {
    seededRightTabs: list(idText, 64), keptCoreTabs: list(idText, 64), startupSeeded: flag(),
    hasStoredWorkspace: flag(), customizedByPerson: flag(), dismissedTeamTemplates: list(idText, 64),
    priorSidebars: maybe(sidebarSnapshotShape), openTabs: list(pathText, 40), activeTab: maybe(pathText),
    lastAppliedTabsAt: maybe(moment()), ribbonOrder: list(idText, 64), ribbonHidden: named(flag(), 64),
    statusBarOrder: list(idText, 64), migratedLegacyWidth: flag(), lastOfferShown: maybe(text(200)), ownStartup: maybe(list(startupEntryShape, 20)),
  },
});
export const startupConfig = collection({
  id: "layout.startup", feature: "layout.startup-views",
  name: { zh: "启动时打开的视图与笔记列表", en: "Startup views and notes list" },
  key: { owner: idText }, fields: { entries: list(startupEntryShape, 20) },
});
export const tabHandoff = collection({
  id: "layout.tab-handoff", feature: "layout.account-tabs", neverShared: true,
  name: { zh: "跨设备标签页接续记录", en: "Cross-device tab handoff" },
  key: { key: text(180) },
  fields: {
    person: text(80), device: text(80), deviceName: text(120),
    form: one("computer", "phone"), paths: list(pathText, 40), active: maybe(pathText), savedAt: maybe(moment()),
  },
});
export const teamTemplate = collection({
  id: "layout.team-template", feature: "layout.team-sidebars",
  name: { zh: "团队推荐窗口布局", en: "Team recommended window layout" },
  key: { id: idText },
  fields: {
    sidebars: maybe(sidebarSnapshotShape), startupViews: list(startupEntryShape, 20),
    note: maybe(text(240)), digest: idText, publishedBy: maybe(idText), publishedAt: maybe(moment()),
  },
  replaces: ["team/orbit-sync/record/Tools/obsidian/layout.json"],
});

export type DeviceLayoutRec = Rec<typeof deviceState>;
export type StartupConfigRec = Rec<typeof startupConfig>;
export type TabHandoffRec = Rec<typeof tabHandoff>;
export type TeamTemplateRec = Rec<typeof teamTemplate>;

export const editorWidthProperty = property({
  id: "editor-width", feature: "layout.text-width",
  name: { zh: "单篇笔记正文宽度", en: "Per-note text width" },
  type: whole(TEXT_WIDTH_MIN, TEXT_WIDTH_MAX, { zh: "本篇笔记正文宽度刻度（0–100）", en: "Text width scale for this note (0-100)" }),
  replaces: ["team/orbit-identity/property/editor-width", "personal/orbit-personal/property/editor-width"],
});
export const tabsAvailable = event({ id: "layout.tabs-available", feature: "layout.account-tabs", name: { zh: "其他设备有可接续的标签页", en: "Open tabs available from another device" }, of: tabHandoff, is: "changed" });
export const teamTemplateUpdated = event({ id: "layout.team-template-updated", feature: "layout.team-sidebars", name: { zh: "团队推荐布局已更新", en: "Team recommended layout updated" }, of: teamTemplate, is: "changed" });
export const textWidthChangedSignal = signal<ResolvedTextWidth>({ id: "layout.text-width-changed", feature: "layout.text-width", name: { zh: "正文宽度已调整", en: "Text width changed" } });

export const applyTeamLayout = operation({
  id: "layout.apply-team-layout", feature: "layout.team-sidebars", does: "reach", stays: "here", agent: "may", when: { workspace: "team", device: "computer" },
  name: { zh: "应用团队推荐侧边栏布局", en: "Apply team recommended sidebar layout" },
  what: { zh: "先备份当前侧边栏并保存编辑器，再应用所选团队推荐侧边栏布局（保留本机栏宽、收起状态和已重开的核心标签页）。", en: "Saves editors and snapshots current sidebars for exact restore, then applies the chosen team offer keeping device sizes, collapse state, and kept core tabs." },
  input: shape({ templateId: maybe(idText), preserveOwnSizes: maybe(flag()), preserveKeptCoreTabs: maybe(flag()), openTeamStartup: maybe(flag()) }),
  output: shape({ applied: flag(), templateId: orNull(idText), backupSaved: flag(), startupOpened: whole(0, 20) }),
  refuses: {
    ...layoutGuardsRefuses,
    "no-template": { zh: "团队尚未发布推荐侧边栏布局。", en: "No team sidebar layout offer has been published yet." },
    "phone-unsupported": { zh: "桌面侧边栏模板不应用于手机端。", en: "Desktop sidebar templates do not apply on phones." },
  },
  says: (_input, lang) => lang === "zh" ? "应用团队推荐侧边栏布局（保留恢复备份）" : "Apply team recommended sidebar layout (keeping restore backup)",
});
export const deleteTeamLayout = operation({
  id: "layout.delete-team-layout", feature: "layout.team-sidebars", does: "write", agent: "may", when: { workspace: "team", role: "maintainer" },
  name: { zh: "删除团队推荐布局方案", en: "Delete a team layout offer" },
  what: { zh: "核对要删除的团队布局内容摘要无误后再删除，防止误删他人同时修改的方案。", en: "Verifies the expected digest of a team layout offer before deleting it." },
  input: shape({ id: idText, expectedDigest: idText }), output: shape({ deleted: flag() }),
  writes: [writes(teamTemplate, { delete: true })],
  refuses: {
    "missing-template": { zh: "找不到要删除的团队布局方案。", en: "The team layout offer to delete was not found." },
    "changed-since-seen": { zh: "该团队布局方案已变化，与预期删除的内容不一致。", en: "That team layout offer changed and no longer matches what you expected to delete." },
  },
  says: ({ id }, lang) => lang === "zh" ? `删除团队布局方案 ${id}` : `Delete team layout offer ${id}`,
  saysField: "id",
});
export const dismissTeamLayout = operation({
  id: "layout.dismiss-team-layout", feature: "layout.team-sidebars", does: "write", silent: true, agent: "may", when: { workspace: "team" },
  name: { zh: "保留当前个人侧边栏布局", en: "Keep current personal sidebar layout" },
  what: { zh: "记下已看过该团队布局方案，保持本机侧边栏不变。", en: "Dismisses a team layout offer without touching local sidebars." },
  input: shape({ templateId: idText }), output: shape({ acknowledged: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["dismissedTeamTemplates", "customizedByPerson"] })],
});
export const listDeviceTabs = operation({
  id: "layout.list-device-tabs", feature: "layout.account-tabs", does: "read", agent: "may",
  name: { zh: "列出其他设备打开的标签页", en: "List open tabs from other devices" },
  what: { zh: "列出本人在其他设备离开时私密保存的较新标签页列表。", en: "Lists newer tabs privately saved on your other devices." },
  input: emptyInput, output: shape({ snapshots: list(pendingTabsOfferShape, 32) }),
});
export const listTeamLayouts = operation({
  id: "layout.list-team-layouts", feature: "layout.team-sidebars", does: "read", agent: "may", when: { workspace: "team" },
  name: { zh: "列出团队推荐布局方案", en: "List team layout offers" },
  what: { zh: "并排列出所有待选团队推荐布局方案，不把其中某一个标为最新。", en: "Lists all available team layout offers side by side without labeling one as the latest." },
  input: emptyInput, output: shape({ offers: list(teamOfferShape, 32), dismissedIds: list(idText, 64), canRestorePrevious: flag() }),
});
export const openDeviceTabs = operation({
  id: "layout.open-device-tabs", feature: "layout.account-tabs", does: "reach", stays: "here", agent: "may", when: { workspace: "solo" },
  name: { zh: "打开其他设备的标签页", en: "Open tabs from another device" },
  what: { zh: "按追加（默认）或替换方式打开其他设备的非私有现有笔记；替换前检查拖放与未保存草稿并先保存编辑器。", en: "Opens non-private existing notes from another device (append by default; replace checks drag/draft guards and saves editors first)." },
  input: shape({ snapshotKey: text(180), mode: maybe(one({ append: { zh: "在旁边打开", en: "Open alongside" }, replace: { zh: "替换当前标签页", en: "Replace open tabs" } })) }),
  output: shape({ opened: whole(0, 40), skippedMissing: whole(0, 40) }),
  refuses: { ...layoutGuardsRefuses, "missing-snapshot": { zh: "找不到该设备的标签页记录。", en: "No tab handoff record found for that device." }, "open-failed": { zh: "未能打开所选笔记，请稍后重试。", en: "Could not open the selected notes; try again later." } },
  says: ({ mode }, lang) => lang === "zh" ? (mode === "replace" ? "用其他设备的标签页替换当前标签页" : "在旁边打开其他设备的标签页") : (mode === "replace" ? "Replace current tabs with tabs from another device" : "Open tabs from another device alongside current tabs"),
});
export const openOffers = operation({
  id: "layout.open-offers", feature: "layout.team-sidebars", does: "reach", stays: "here", agent: "may",
  name: { zh: "打开窗口布局和标签页", en: "Open window layout and tabs" },
  what: { zh: "打开团队布局方案、撤销条与其他设备接续标签页对话框。", en: "Opens the dialog showing team layout offers, Undo restore, and cross-device tab handoffs." },
  input: emptyInput, output: shape({ opened: flag() }),
  says: (_input, lang) => lang === "zh" ? "打开窗口布局和标签页" : "Open window layout and tabs",
});
export const openStartupViews = operation({
  id: "layout.open-startup-views", feature: "layout.startup-views", does: "reach", stays: "here", agent: "may",
  name: { zh: "打开启动视图与笔记", en: "Open startup views and notes" },
  what: { zh: "按需打开个人或团队配置的启动视图与笔记（跳过已打开或不存在的条目）。", en: "Opens configured personal or team startup views and notes, skipping already open or missing entries." },
  input: shape({ scope: maybe(one("person", "team")) }), output: shape({ opened: list(text(400), 20) }),
  says: ({ scope }, lang) => lang === "zh" ? `打开${scope === "team" ? "团队推荐的" : "个人的"}启动视图与笔记` : `Open ${scope === "team" ? "team" : "personal"} startup views and notes`,
});
export const publishTeamLayout = operation({
  id: "layout.publish-team-layout", feature: "layout.team-sidebars", does: "write", agent: "may", when: { workspace: "team", role: "maintainer", device: "computer" },
  name: { zh: "发布当前侧边栏为团队推荐布局", en: "Publish current sidebars as team layout offer" },
  what: { zh: "由维护者显式发布一份独立的团队推荐侧边栏方案，与同时发布的其他方案并列提供，永不自动静默覆盖成员窗口。", en: "Explicitly publishes a team sidebar offer with its own ID so concurrent publishes stand side by side." },
  input: shape({ id: maybe(idText), sidebars: sidebarSnapshotShape, startupViews: maybe(list(startupEntryShape, 20)), note: maybe(text(240)) }),
  output: shape({ published: flag(), id: idText, digest: idText, leftOut }),
  writes: [writes(teamTemplate, { create: true, fields: ["sidebars", "startupViews", "note", "digest", "publishedBy", "publishedAt"] })],
  refuses: { "ghost-leaf": { zh: "侧边栏包含未加载完成的占位标签页，请稍后再发布。", en: "Sidebars contain an unresolved placeholder leaf; publish once views finish loading." } },
  says: ({ note }, lang) => lang === "zh" ? `发布团队推荐侧边栏方案${note ? `：${note}` : ""}` : `Publish team sidebar layout offer${note ? `: ${note}` : ""}`,
  saysField: "note",
});
export const resetSidebarDefaults = operation({
  id: "layout.reset-sidebar-defaults", feature: "layout.sidebar-defaults", does: "reach", stays: "here", agent: "may",
  name: { zh: "恢复右侧边栏默认标签页", en: "Reset default right sidebar tabs" },
  what: { zh: "重置本机右侧边栏默认标签页记录并重新放入已启用的 Orbit 标签页。", en: "Resets seededRightTabs and keptCoreTabs and re-applies default enabled Orbit right-sidebar tabs." },
  input: emptyInput, output: shape({ closedCoreTabs: whole(0, 32), addedOrbitTabs: whole(0, 32) }),
  refuses: layoutGuardsRefuses,
  says: (_input, lang) => lang === "zh" ? "恢复右侧边栏默认标签页" : "Reset default right sidebar tabs",
});
export const resetTextWidth = operation({
  id: "layout.reset-text-width", feature: "layout.text-width", does: "reach", stays: "here", agent: "may",
  name: { zh: "恢复默认正文宽度", en: "Reset text width" },
  what: { zh: "通过 config.update 清除本机或个人层覆盖，回落到下一层默认值。", en: "Clears device or person override via config.update so the next layer takes effect." },
  input: shape({ scope: maybe(one("device", "person")) }), output: resolvedTextWidthShape,
  says: ({ scope }, lang) => lang === "zh" ? `恢复${scope === "person" ? "个人" : "这台设备的"}默认正文宽度` : `Reset ${scope ?? "device"} text width to default`,
});
export const restorePreviousSidebars = operation({
  id: "layout.restore-previous-sidebars", feature: "layout.team-sidebars", does: "reach", stays: "here", agent: "may", when: { device: "computer" },
  name: { zh: "恢复之前的侧边栏布局", en: "Restore previous sidebar layout" },
  what: { zh: "一键撤销团队布局应用，原样恢复应用前自动保存的本机侧边栏布置。", en: "Undoes a team layout apply by restoring the exact sidebar arrangement snapshotted beforehand." },
  input: emptyInput, output: shape({ restored: flag() }),
  refuses: { ...layoutGuardsRefuses, "no-backup": { zh: "没有可恢复的旧侧边栏备份。", en: "No previous sidebar backup is stored on this device." } },
  says: (_input, lang) => lang === "zh" ? "恢复应用团队布局前的侧边栏布置" : "Restore the sidebar layout saved before applying the team layout",
});
export const saveDeviceState = operation({
  id: "layout.save-device-state", feature: "layout.sidebar-defaults", does: "write", silent: true, agent: "may",
  name: { zh: "更新本机窗口布局状态", en: "Update device window layout state" },
  what: { zh: "静默更新这台设备的侧边栏、标签页或备份状态。", en: "Silently updates this device's sidebar, open tab, or restore snapshot state." },
  input: shape({
    seededRightTabs: maybe(list(idText, 64)), keptCoreTabs: maybe(list(idText, 64)), startupSeeded: maybe(flag()),
    hasStoredWorkspace: maybe(flag()), customizedByPerson: maybe(flag()), dismissedTeamTemplates: maybe(list(idText, 64)),
    priorSidebars: maybe(orNull(sidebarSnapshotShape)), openTabs: maybe(list(pathText, 40)), activeTab: maybe(orNull(pathText)),
    lastAppliedTabsAt: maybe(orNull(moment())), ribbonOrder: maybe(list(idText, 64)), ribbonHidden: maybe(named(flag(), 64)),
    statusBarOrder: maybe(list(idText, 64)), migratedLegacyWidth: maybe(flag()), lastOfferShown: maybe(text(200)),
  }),
  output: shape({ saved: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["seededRightTabs", "keptCoreTabs", "startupSeeded", "hasStoredWorkspace", "customizedByPerson", "dismissedTeamTemplates", "priorSidebars", "openTabs", "activeTab", "lastAppliedTabsAt", "ribbonOrder", "ribbonHidden", "statusBarOrder", "migratedLegacyWidth", "lastOfferShown"] })],
});
export const saveTabHandoff = operation({
  id: "layout.save-tab-handoff", feature: "layout.account-tabs", does: "write", agent: "may", when: { workspace: "solo" },
  name: { zh: "记录离开时的标签页", en: "Save tab handoff on leave" },
  what: { zh: "独自使用时，把打开的标签页存入自己的私密记录，供自己的其他设备接续；团队仓库里只保留在本机。", en: "Saves open tabs to your private log for your other devices when you work alone. In a team vault, tabs stay on this device." },
  input: shape({ deviceName: text(120), form: one("computer", "phone"), paths: list(pathText, 40), active: maybe(orNull(pathText)) }),
  output: shape({ saved: flag() }),
  writes: [writes(tabHandoff, { create: true, fields: ["person", "device", "deviceName", "form", "paths", "active", "savedAt"] })],
  says: (_input, lang) => lang === "zh" ? "保存离开设备时的标签页列表" : "Save open tabs when leaving this device",
});
export const setRibbonPrefs = operation({
  id: "layout.set-ribbon-prefs", feature: "layout.ribbon", does: "write", silent: true, agent: "may",
  name: { zh: "调整功能区入口顺序与显示", en: "Order and hide ribbon actions" },
  what: { zh: "排序并隐藏外壳绘制的功能区图标，不新增图标也不强行打开功能区。", en: "Orders and hides ribbon icons provided by the shell without adding icons or changing showRibbon." },
  input: shape({ order: list(idText, 64), hidden: named(flag(), 64) }), output: shape({ visibleCount: whole(0, 64) }),
  writes: [writes(deviceState, { create: true, fields: ["ribbonOrder", "ribbonHidden"] })],
});
export const setStartupViews = operation({
  id: "layout.set-startup-views", feature: "layout.startup-views", does: "write", agent: "may",
  name: { zh: "设置启动时打开的视图与笔记", en: "Set startup views and notes" },
  what: { zh: "保存个人每次启动都会打开的列表，在团队仓库里只留在这台设备上；或由维护者保存团队推荐列表。", en: "Saves the person's own startup list (opened at every start; in a team vault it stays on this device) or the team recommendation (auto-opened only on a blank vault)." },
  input: shape({ scope: one("person", "team"), entries: list(startupEntryShape, 20) }), output: shape({ count: whole(0, 20), leftOut }),
  writes: [writes(startupConfig, { create: true, fields: ["entries"] }), writes(deviceState, { create: true, fields: ["ownStartup"] })],
  refuses: {
    "not-shared": { zh: "Orbit 还无法确认团队能看到这些笔记，所以没有保存团队的启动列表。", en: "Orbit can't tell yet that the team may see these notes, so the team's startup list was not saved." },
    "invalid-entry": { zh: "启动列表包含无效的视图名或路径。", en: "Startup list contains an invalid view type or file path." },
    "maintainer-only": { zh: "只有团队维护者可以修改团队推荐启动列表。", en: "Only team maintainers can update the team startup list." },
  },
  says: ({ scope, entries }, lang) => lang === "zh" ? `更新${scope === "team" ? "团队推荐的" : "个人的"}启动列表（${entries.length} 项）` : `Update ${scope} startup list (${entries.length} entries)`,
});
export const setTextWidth = operation({
  id: "layout.set-text-width", feature: "layout.text-width", does: "reach", stays: "here", agent: "may",
  name: { zh: "调整正文宽度", en: "Adjust text width" },
  what: { zh: "按像素（700–1700）、刻度（0–100）或步进（±5）调用 config.update 写入对应层级，并同步更新所有窗口的正文宽度样式。", en: "Sets exact text width (700-1700 px or 0-100 scale) or step (±5) via config.update and updates CSS variables across windows." },
  input: shape({ pixels: maybe(whole(TEXT_WIDTH_BASE_PX, TEXT_WIDTH_MAX_PX)), value: maybe(whole(TEXT_WIDTH_MIN, TEXT_WIDTH_MAX)), delta: maybe(whole(-100, 100)), scope: maybe(one("device", "person", "team")) }),
  output: resolvedTextWidthShape,
  says: ({ pixels, value, delta }, lang) => lang === "zh"
    ? (delta !== undefined ? `调整正文宽度 ${delta > 0 ? "+" : ""}${delta}` : pixels !== undefined ? `设置正文宽度为 ${pixels} 像素` : `设置正文宽度为 ${value ?? 0}`)
    : (delta !== undefined ? `Adjust text width by ${delta > 0 ? "+" : ""}${delta}` : pixels !== undefined ? `Set text width to ${pixels} px` : `Set text width to ${value ?? 0}`),
});
export const status = operation({
  id: "layout.status", feature: "layout.status-bar", does: "read", agent: "may",
  name: { zh: "查看窗口布局状态", en: "Get window layout status" },
  what: { zh: "返回正文宽度、可用的团队布局方案数、跨设备标签页数、功能区与状态栏当前状态。", en: "Returns resolved text width, available team layouts, cross-device tabs, ribbon count, and status bar state." },
  input: emptyInput,
  output: shape({
    textWidth: resolvedTextWidthShape, pendingTeamOfferCount: whole(0, 32), canRestorePreviousSidebars: flag(),
    pendingTabCount: whole(0, 32), ribbonCount: whole(0, 64), statusVisibleCount: whole(0, 16),
    statusOverflowCount: whole(0, 64), statusHiddenCount: whole(0, 64), visibleIds: list(idText, 16), overflowIds: list(idText, 64),
  }),
});

const legacyWidthToPx = (old: Json): number | undefined => typeof old === "number" && Number.isFinite(old)
  ? TEXT_WIDTH_BASE_PX + Math.min(TEXT_WIDTH_MAX, Math.max(TEXT_WIDTH_MIN, Math.round(old))) * TEXT_WIDTH_STEP_PX : undefined;
const legacySliderToHidden = (old: Json): readonly string[] | undefined => old === false ? ["Text width"] : old === true ? [] : undefined;

export const settingStatusBarEntries = setting({
  id: "layout.status-bar-entries", feature: "layout.status-bar", type: list(idText, 64), normal: [], among: { of: statusItems, listed: "off" },
  for: "device", level: "advanced", agent: "may", when: { device: "computer" }, at: "general/window", order: 20,
  name: { zh: "状态栏条目", en: "Status bar items" },
  what: { zh: "选择在窗口底部的状态栏中显示哪些 Orbit 条目。仅影响这台设备的显示，隐藏后对应功能仍可通过命令面板使用。", en: "Choose which items of Orbit the status bar at the bottom of the window shows. It affects this device only; what is hidden remains available from the command palette." },
  says: {
    none: { zh: "这台设备的状态栏{显示 Orbit 的全部条目}。", en: "The status bar of this device {shows everything from Orbit}." },
    one: { zh: "这台设备的状态栏{不显示“<first>”}。", en: "The status bar of this device {leaves out “<first>”}." },
    some: { zh: "这台设备的状态栏{不显示“<first>”等 <n> 项}。", en: "The status bar of this device {leaves out <n> entries}." },
  },
  words: [
    { zh: "状态栏 滑块 正文宽度 同步状态 隐藏 底部", en: "status bar slider text width sync state hide bottom" },
    { zh: "状态栏太挤 正文宽度滑块不见了", en: "status bar too crowded text width slider missing" },
  ],
  replaces: [{ key: "team/orbit-identity/setting/textWidthSlider", read: legacySliderToHidden }, { key: "personal/orbit-personal/setting/textWidthSlider", read: legacySliderToHidden }],
});
export const settingTextWidthDefault = setting({
  id: "layout.text-width-default", feature: "layout.text-width",
  type: { ...whole(TEXT_WIDTH_BASE_PX, TEXT_WIDTH_MAX_PX), step: TEXT_WIDTH_STEP_PX, unit: { zh: "像素", en: "px" } },
  normal: TEXT_WIDTH_BASE_PX, for: "device", level: "main", agent: "may", at: "general/basics", order: 25,
  name: { zh: "正文默认宽度", en: "Default text width" },
  what: { zh: "设置笔记正文的最大宽度，范围为 700 至 1700 像素。窗口较窄时，正文随窗口收窄；单独设置过宽度的笔记不受影响。", en: "Sets the maximum width of note text on this device, from 700 to 1700 px. In a narrower window the text narrows with it, and notes with a width of their own keep it." },
  says: { some: { zh: "这台设备上，笔记正文最宽 {<n> 像素}，窗口变窄时跟着变窄。", en: "On this device, note text is at most {<n> px} wide and narrows with the window." } },
  words: [
    { zh: "行宽 版心 宽屏 排版 正文太窄 正文太宽", en: "line length readable width column too narrow too wide" },
    { zh: "笔记两边留白太多", en: "too much margin on sides of note" },
  ],
  replaces: [{ key: "team/orbit-identity/setting/textWidthDefault", read: legacyWidthToPx }, { key: "personal/orbit-personal/setting/textWidthDefault", read: legacyWidthToPx }],
});

export const cmdNarrowText = command(setTextWidth, { id: "layout.narrow-text", name: { zh: "收窄正文", en: "Make text narrower" }, input: { delta: -TEXT_WIDTH_STEP }, needs: "note", replaces: ["team/orbit-identity/command/text-width-narrower", "personal/orbit-personal/command/text-width-narrower"] });
export const windowInput = shape({ panel: maybe(one("person", "team", "publish", "reset")) });
export const dialogOffers = dialog({ id: "layout.offers", input: windowInput, feature: "layout.team-sidebars", name: { zh: "窗口布局和标签页", en: "Window layout and tabs" }, icon: "layout-panel-left", size: "medium" });
export const offersPart = settingsPart({ id: "layout.window", feature: "layout.team-sidebars", name: dialogOffers.name, icon: "layout-panel-left", at: "general/window", order: 30, words: [{ zh: "启动时打开笔记 视图 侧边栏 重置标签页", en: "startup notes views sidebars reset tabs" }] });
export const statusOffers = give(statusItems, { id: "layout.offers-status", feature: "layout.account-tabs", order: 30, when: { device: "computer", workspace: "solo" }, data: { id: "layout.offers-status", feature: "layout.account-tabs", name: dialogOffers.name, icon: "layout-panel-left", opens: dialogOffers } });
export const placeOffers = way("menu", openOffers, { id: "layout.places", at: "places", order: 40, icon: "layout-panel-left", name: dialogOffers.name });
export const cmdResetTextWidth = command(resetTextWidth, { needs: "note", replaces: ["team/orbit-identity/command/text-width-reset", "personal/orbit-personal/command/text-width-reset"] });
export const statusTextWidth = give(statusItems, { id: "layout.text-width-status", feature: "layout.text-width", order: 20, when: { device: "computer" }, data: { id: "layout.text-width-status", feature: "layout.text-width", name: { zh: "正文宽度", en: "Text width" }, icon: "move-horizontal" } });
export const cmdWidenText = command(setTextWidth, { id: "layout.widen-text", name: { zh: "加宽正文", en: "Make text wider" }, input: { delta: TEXT_WIDTH_STEP }, needs: "note", replaces: ["team/orbit-identity/command/text-width-wider", "personal/orbit-personal/command/text-width-wider"] });

export const layoutModule = contract({
  id: "layout", name: { zh: "窗口布局", en: "Window layout" },
  what: { zh: "设置正文宽度、默认标签页和团队布局，调整功能区和状态栏。", en: "Sets text width, default tabs and team layouts, and customizes the ribbon and status bar." },
  collections: [deviceState, startupConfig, tabHandoff, teamTemplate],
  operations: { applyTeamLayout, deleteTeamLayout, dismissTeamLayout, listDeviceTabs, listTeamLayouts, openDeviceTabs, openOffers, openStartupViews, publishTeamLayout, resetSidebarDefaults, resetTextWidth, restorePreviousSidebars, saveDeviceState, saveTabHandoff, setRibbonPrefs, setStartupViews, setTextWidth, status },
  events: [tabsAvailable, teamTemplateUpdated],
  signals: [textWidthChangedSignal],
  settings: [settingStatusBarEntries, settingTextWidthDefault],
  properties: [editorWidthProperty],
  gives: [give(startsWithOrbit, { id: "layout.boot", feature: "layout.status-bar", data: null }), cmdNarrowText, dialogOffers, statusOffers, command(openOffers, { icon: "layout-panel-left" }), placeOffers, cmdResetTextWidth, statusTextWidth, cmdWidenText, offersPart],
});

export type StatusItemOpens = Given;
