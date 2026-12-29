import {
  collection, command, contract, dialog, each, event, flag, give, key, list, maybe, named, number, one,
  operation, orNull, point, property, service, setting, settingsPart, shape, signal, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Json, Key, Name, Of, Rec, Screen, Stay, When } from "../kernel/index.ts";

export type DeviceId = string;

export type FileSection = "human" | "agent";
export type AgentItemKind = "record" | "audit";
export type PaneId = "upper" | "middle" | "agent" | Key<"pane">;
export type SnapshotKey = Key<"split-snapshot">;
export type SplitLayoutMode = "panes" | "lists" | "single";
export type SortOrder = "alphabetical" | "alphabeticalReverse" | "byModifiedTime" | "byModifiedTimeReverse" | "byCreatedTime" | "byCreatedTimeReverse";
export type HookGroup = "explorer-core" | "explorer-optional" | "file-manager" | "hidden-adapter" | "iconic";

const pathText = text(1_000, { zh: "仓库内的相对路径", en: "Vault-relative path" });
const paneIdText = text<PaneId>(80, { zh: "栏编号", en: "Pane ID" });
const sectionType = one({ human: { zh: "人工分区", en: "Human section" }, agent: { zh: "Agent 分区", en: "Agent section" } }, { zh: "目标分区", en: "Target file section" });
const kindType = one({ record: { zh: "Agent 日志", en: "Agent log" }, audit: { zh: "Agent 笔记", en: "Agent note" } }, { zh: "标记类型", en: "Agent item kind" });
const placeKind = one(["record", "audit", "ordinary"]);
const ruleScopeType = one({ vault: { zh: "仓库共享规则", en: "Shared vault rules" }, device: { zh: "仅这台设备", en: "This device only" } }, { zh: "保存位置", en: "Where to save" });
const sortOrderType = one(["alphabetical", "alphabeticalReverse", "byModifiedTime", "byModifiedTimeReverse", "byCreatedTime", "byCreatedTimeReverse"], { zh: "排序方式", en: "Sort order" });
const layoutType = one({ panes: { zh: "分成三栏", en: "Three panes" }, lists: { zh: "上下两个列表", en: "Two lists" }, single: { zh: "不分栏", en: "One list" } }, { zh: "文件列表的样式", en: "How files are listed" });
const nameShape = shape({ zh: text(80, { zh: "中文名", en: "Chinese name" }), en: text(80, { zh: "英文名", en: "English name" }) });

export const folderEntryShape = shape({ path: pathText, icon: text(60, { zh: "图标名", en: "Lucide icon name" }) });
export type FolderEntry = Of<typeof folderEntryShape>;

export const paneConfigShape = shape({
  id: paneIdText,
  name: nameShape,
  section: sectionType,
  folders: list(folderEntryShape, 64),
  order: whole(0, 32),
  hidden: flag(),
  catchAll: flag({ zh: "接收未分配文件夹、根目录文件及隐藏栏内容", en: "Receives unnamed folders, root files, and items from hidden panes" }),
});
export type PaneConfig = Of<typeof paneConfigShape>;

export const globRuleShape = shape({
  pattern: text(400, { zh: "路径或通配符模式", en: "Exact path or glob pattern" }),
  target: one(["human", "agent", "record", "audit", "clear-kind"], { zh: "匹配结果", en: "Rule target" }),
  negated: flag({ zh: "以 ! 开头取反", en: "Leading ! negation" }),
  foldersOnly: flag({ zh: "以 / 结尾仅匹配文件夹", en: "Trailing / matches folders only" }),
});
export type GlobRule = Of<typeof globRuleShape>;

export const placeEntryShape = shape({ section: maybe(sectionType), kind: maybe(placeKind) });
export type PlaceEntry = Of<typeof placeEntryShape>;

export const deviceHistoryEntryShape = shape({
  id: text(80),
  at: number(0, 9_999_999_999_999),
  summary: nameShape,
  beforePlaces: named(placeEntryShape, 2_000, pathText),
  beforePatterns: list(globRuleShape, 500),
  beforeHiddenExceptions: list(pathText, 500),
});
export type DeviceHistoryEntry = Of<typeof deviceHistoryEntryShape>;

export type ClassificationReason =
  | { readonly by: "store-root"; readonly root: string }
  | { readonly by: "pending"; readonly section: FileSection }
  | { readonly by: "property"; readonly key: string; readonly value: string }
  | { readonly by: "place"; readonly scope: "vault" | "device"; readonly path: string }
  | { readonly by: "glob"; readonly scope: "vault" | "device"; readonly pattern: string }
  | { readonly by: "hidden-default"; readonly section: FileSection }
  | { readonly by: "parent"; readonly parentPath: string }
  | { readonly by: "default" };

export type KindReason =
  | { readonly by: "type-property"; readonly value: string }
  | { readonly by: "tag"; readonly tag: string }
  | { readonly by: "place"; readonly scope: "vault" | "device"; readonly path: string }
  | { readonly by: "glob"; readonly scope: "vault" | "device"; readonly pattern: string }
  | { readonly by: "parent"; readonly parentPath: string }
  | { readonly by: "none" };

export type HiddenBy = "shown" | "extension" | "dot-protected" | "dot-off" | "dot-rule" | "collapsed-kind";

export interface PathInspection {
  readonly path: string;
  readonly exists: boolean;
  readonly section: FileSection;
  readonly sectionReason: ClassificationReason;
  readonly kind: AgentItemKind | null;
  readonly kindReason: KindReason;
  readonly pane: PaneId;
  readonly visible: boolean;
  readonly hiddenBy: HiddenBy;
}

export interface HookHealth {
  readonly group: HookGroup;
  readonly status: "active" | "degraded" | "unsupported-platform" | "absent";
  readonly missing: readonly string[];
  readonly fallback: Name;
}

export interface PaneModeData {
  readonly id: string;
  readonly feature: `${string}.${string}`;
  readonly name: Name;
  readonly icon: string;
  readonly panes: readonly PaneId[];
  readonly order: number;
  readonly when?: When;
}

export interface PaneModeBadge {
  readonly count: number;
  readonly label: Name;
  readonly attention: boolean;
}

export interface PaneModeHandler {
  badge(folders: readonly string[], stay: Stay, update: (badge: PaneModeBadge) => void): () => void;
  draw(folders: readonly string[], screen: Screen, stay: Stay): void | Promise<void>;
}

export interface ItemDecoration {
  readonly tooltip?: string;
  readonly icon?: string;
  readonly iconColor?: string;
  readonly muted?: boolean;
  readonly lockBadge?: boolean;
}

export interface ItemDecorationProvider {
  readonly priority: number;
  decorate(path: string, isFolder: boolean): ItemDecoration | null;
  subscribe(changed: (paths: readonly string[] | "all") => void): () => void;
}

export interface NoteMeta {
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
  readonly tags: readonly string[];
}

export interface SplitHostAdapter {
  readonly configDir: string;
  readonly storeRoot: string;
  readonly memberRoot?: string;
  readonly currentMemberFolder?: string;
  readonly filesPluginEnabled: boolean;
  readonly hookHealth: readonly HookHealth[];
  showExplorer?(): Promise<boolean>;
  moveActiveFile?(path: string): boolean;
  noteMeta(path: string): NoteMeta | null;
  readLegacyRules?(): Promise<string | null>;
  watchLegacyRules?(changed: () => void): () => void;
  iconicDecoration?(path: string, isFolder: boolean): ItemDecoration | null;
  subscribeIconic?(listener: (paths: readonly string[] | "all") => void): () => void;
  openFile?(path: string): Promise<void> | void;
  revealNative?(path: string): Promise<boolean> | boolean;
  createFile?(path: string, kind: "note" | "folder"): Promise<string>;
  isPrivatePath?(path: string): boolean;
  isProtectedPath?(path: string): boolean;
  writeSectionProperty?(path: string, key: string, section: FileSection | null): Promise<void>;
  writeKindProperty?(path: string, kind: AgentItemKind, marked: boolean): Promise<void>;
  reconcileHidden?(showHidden: boolean, shows: (path: string) => boolean): Promise<void>;
}

export const splitHost = service<SplitHostAdapter>("split.host", {
  zh: "分栏视图需要宿主文件接口。",
  en: "Split view requires the host file adapter.",
});

export const deviceRules = collection({
  id: "split.device-rules",
  feature: "split.section-rules",
  place: "device",
  name: { zh: "这台设备的分区规则", en: "This device file section rules" },
  key: { device: text<DeviceId>(80) },
  fields: {
    places: named(placeEntryShape, 2_000, pathText),
    patterns: list(globRuleShape, 500),
    hiddenExceptions: list(pathText, 500),
    history: list(deviceHistoryEntryShape, 100),
  },
});

const layoutFields = {
  weights: named(number(0, 100), 16),
  collapsed: named(flag(), 16),
  scope: named(orNull(pathText), 16),
  sortOrder: named(sortOrderType, 16),
  newestFirst: named(flag(), 16),
  reveals: list(text(1_100), 2_000),
  unified: flag(),
  localHidden: named(flag(), 16),
};

export const deviceState = collection({
  id: "split.device-state",
  feature: "split.keyboard-resize",
  place: "device",
  name: { zh: "这台设备的分栏状态", en: "This device pane state" },
  key: { device: text<DeviceId>(80) },
  fields: {
    ...layoutFields,
    pending: maybe(shape({ snapshot: key("split-snapshot"), token: key("restore") })),
  },
});

export const panes = collection({
  id: "split.panes",
  feature: "split.manage-panes",
  name: { zh: "分栏配置", en: "Split view panes" },
  key: { key: one(["default"]) },
  fields: { panes: each(paneConfigShape, 8, p => p.id) },
});

export const places = collection({
  id: "split.places",
  feature: "split.move-section",
  name: { zh: "路径分区归属", en: "Per-path file section assignments" },
  key: { path: pathText },
  fields: { section: maybe(sectionType), kind: maybe(placeKind), prior: maybe(placeEntryShape) },
});

export const snapshots = collection({
  id: "split.snapshots",
  feature: "split.section-history",
  place: "device",
  most: 50,
  name: { zh: "本机分区快照", en: "Device file section snapshots" },
  key: { key: key("split-snapshot") },
  shownAs: "name",
  fields: {
    name: text(120),
    panes: list(paneConfigShape, 8),
    vaultPlaces: named(placeEntryShape, 2_000, pathText),
    vaultPatterns: list(globRuleShape, 500),
    devicePlaces: named(placeEntryShape, 2_000, pathText),
    devicePatterns: list(globRuleShape, 500),
    vaultHidden: maybe(list(pathText, 500)), deviceHidden: maybe(list(pathText, 500)),
    layout: maybe(shape(layoutFields)),
  },
});

export const vaultRules = collection({
  id: "split.vault-rules",
  feature: "split.section-rules",
  name: { zh: "仓库分区规则", en: "Vault file section rules" },
  key: { key: one(["default"]) },
  fields: {
    patterns: list(globRuleShape, 500), hiddenExceptions: each(pathText, 500),
    legacy: maybe(shape({ source: text(100), patterns: list(globRuleShape, 10_000) })),
  },
  replaces: ["team/orbit-split-explorer/record/.split-explorer", "personal/orbit-split-explorer/record/.split-explorer"],
});

export type SplitPanesRec = Rec<typeof panes>;
export type SplitPlaceRec = Rec<typeof places>;
export type SplitVaultRulesRec = Rec<typeof vaultRules>;
export type SplitDeviceRulesRec = Rec<typeof deviceRules>;
export type SplitDeviceStateRec = Rec<typeof deviceState>;
export type SplitSnapshotRec = Rec<typeof snapshots>;

export const workspaceProperty = property({
  id: "workspace",
  feature: "split.sections",
  name: { zh: "分区属性", en: "File section property" },
  type: sectionType,
  what: {
    zh: "兼容读取旧笔记中的分区属性；已使用该属性的仓库继续写入，新仓库默认写入内核存储。",
    en: "Legacy file section property; vaults already carrying it keep writing it while new vaults write to the kernel store.",
  },
});

export const panesChanged = event({
  id: "split.panes-changed",
  feature: "split.manage-panes",
  name: { zh: "分栏配置已更新", en: "Split view panes updated" },
  of: panes,
  is: "changed",
});

export const placeChanged = event({
  id: "split.place-changed",
  feature: "split.move-section",
  name: { zh: "路径分区归属已修改", en: "Path file section changed" },
  of: places,
  is: "changed",
  replaces: ["personal/orbit-split-explorer/event/orbit-split-view:changed"],
});

export const rulesChanged = event({
  id: "split.rules-changed",
  feature: "split.section-rules",
  name: { zh: "仓库分区规则已更新", en: "Vault file section rules updated" },
  of: vaultRules,
  is: "changed",
});

export const hookDegradedSignal = signal<{ readonly group: HookGroup; readonly missing: readonly string[] }>({
  id: "split.hook-degraded",
  feature: "split.incremental-refresh",
  name: { zh: "分栏视图钩子已退回", en: "Split view hook fell back" },
});

export const splitChangedSignal = signal<{ readonly reason: "panes" | "rules" | "place" | "kind" | "unified" | "scope"; readonly paths: readonly string[] | "all" }>({
  id: "split.changed",
  feature: "split.api",
  name: { zh: "分栏视图已变化", en: "Split view changed" },
});

export const itemDecorations = point<{ readonly priority: number }, ItemDecorationProvider>({
  id: "split.item-decorations",
  feature: "split.api",
  name: { zh: "文件列表项装饰", en: "Explorer item decorations" },
});

export const paneModes = point<PaneModeData, PaneModeHandler>({
  id: "split.pane-modes",
  feature: "split.api",
  name: { zh: "分栏附加模式", en: "Split pane modes" },
});

const emptyInput = shape({});

export const restoreStep = operation({
  id: "split.restore-step", feature: "split.section-history", does: "write", agent: "asks",
  name: { zh: "继续恢复分区快照", en: "Resume restoring a split snapshot" },
  what: { zh: "每次恢复一个存储位置，最后清除本机恢复标记。", en: "Restore one store at a time and clear the device marker last." },
  input: shape({ snapshot: key("split-snapshot"), stage: one(["begin", "vault", "rules", "finish"]) }),
  output: shape({ token: key("restore") }),
  writes: [
    writes(panes, { create: true, fields: ["panes"] }),
    writes(places, { create: true, fields: ["section", "kind"] }),
    writes(vaultRules, { create: true, fields: ["patterns", "hiddenExceptions"] }),
    writes(deviceRules, { create: true, fields: ["patterns", "places", "hiddenExceptions"] }),
    writes(deviceState, { create: true, fields: ["pending", ...Object.keys(layoutFields) as (keyof typeof layoutFields)[]] }),
  ],
  says: ({ snapshot }, lang, nameOf) => lang === "zh" ? `恢复快照“${nameOf(snapshot)}”` : `Restore "${nameOf(snapshot)}"`,
});

export const check = operation({
  id: "split.check",
  feature: "split.inspect-path",
  does: "read",
  agent: "may",
  name: { zh: "排查文件未显示的原因", en: "Check why a file is not shown" },
  what: {
    zh: "检查文件落入哪一栏，以及后缀、点开头隐藏规则或折叠日志是否将其隐藏。",
    en: "Checks which pane owns a file and whether its extension, dot-item rules, or collapsed logs hide it.",
  },
  input: shape({ path: maybe(pathText) }),
  output: shape({
    findings: list(shape({ id: text(80), fine: flag(), says: nameShape }), 16),
  }),
});

export const createInPane = operation({
  id: "split.create-in-pane",
  feature: "split.new-item-routing",
  does: "reach",
  agent: "asks",
  name: { zh: "在当前栏新建笔记或文件夹", en: "Create note or folder in active pane" },
  what: {
    zh: "在当前栏的活动文件夹中新建笔记或文件夹，跳过归档与受保护路径。",
    en: "Creates a new note or folder inside the active pane's target folder while avoiding Archive and protected paths.",
  },
  input: shape({
    pane: maybe(paneIdText),
    kind: one({ note: { zh: "笔记", en: "Note" }, folder: { zh: "文件夹", en: "Folder" } }),
    folder: maybe(pathText),
    name: maybe(text(200)),
  }),
  output: shape({ path: pathText, pane: paneIdText }),
  says: ({ kind, folder }, lang) => lang === "zh" ? `新建${kind === "note" ? "笔记" : "文件夹"}${folder ? `到 ${folder}` : ""}` : `Create ${kind}${folder ? ` in ${folder}` : ""}`,
});

export const createSnapshot = operation({
  id: "split.create-snapshot",
  feature: "split.section-history",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "保存本机分区快照", en: "Save device split snapshot" },
  what: { zh: "在本机保存当前分栏配置与分区规则的命名快照，便于日后回退。", en: "Saves a named device-local snapshot of current panes and rules." },
  input: shape({ name: maybe(text(120, { zh: "快照名称", en: "Snapshot name" })) }),
  output: shape({ snapshot: key("split-snapshot") }),
  writes: [writes(snapshots, { create: true })],
});

export const expandAll = operation({
  id: "split.expand-all",
  feature: "split.pane-options",
  does: "read",
  agent: "may",
  name: { zh: "展开或收起当前栏全部文件夹", en: "Expand or collapse all folders in pane" },
  what: { zh: "分帧展开或收起指定栏内的全部文件夹，不阻塞界面。", en: "Expands or collapses all folders in one pane across frames without blocking." },
  input: shape({ pane: maybe(paneIdText), collapsed: flag({ zh: "收起全部", en: "Collapse all" }) }),
  output: shape({ pane: paneIdText, affected: whole(0, 100_000) }),
});

export const focusMemberFolder = operation({
  id: "split.focus-member-folder",
  feature: "split.member-folders",
  does: "read",
  agent: "may",
  when: { workspace: "team" },
  name: { zh: "展开当前成员文件夹", en: "Expand current member folder" },
  what: {
    zh: "在团队成员根目录下展开当前成员的文件夹并收起其他成员的文件夹。",
    en: "Expands the signed-in member's folder under the team member root and collapses other members' folders.",
  },
  input: emptyInput,
  output: shape({ folder: orNull(pathText), collapsedOthers: whole(0, 1_000) }),
});

export const inspectPath = operation({
  id: "split.inspect-path",
  feature: "split.inspect-path",
  does: "read",
  agent: "may",
  name: { zh: "检查路径分区归属", en: "Inspect path file section" },
  what: {
    zh: "按 dev.23 优先级链解释指定路径落入该分区、类别与分栏的原因。",
    en: "Explains which store root, property, place record, glob rule, hidden default, or parent decides a path's section and pane.",
  },
  input: shape({ path: pathText }),
  output: shape({
    path: pathText,
    exists: flag(),
    section: sectionType,
    kind: orNull(kindType),
    pane: paneIdText,
    visible: flag(),
    hiddenBy: one(["shown", "extension", "dot-protected", "dot-off", "dot-rule", "collapsed-kind"]),
    summary: text(400),
  }),
});

export const listHistory = operation({
  id: "split.list-history",
  feature: "split.section-history",
  does: "read",
  agent: "may",
  name: { zh: "列出分区操作历史", en: "List file section history" },
  what: {
    zh: "按时间合并列出本机规则修改记录与本机快照；仓库记录撤销会保留他人同时修改的项并予以说明。",
    en: "Lists device rule changes and device snapshots in one timeline; vault undo leaves a place alone where somebody else set it too and names it.",
  },
  input: shape({ before: maybe(text(120)), limit: maybe(whole(1, 200)) }),
  output: shape({
    entries: list(shape({ id: text(120), source: one(["device-rule", "snapshot"]), at: number(0, 9_999_999_999_999), summary: text(400), undoable: flag() }), 200),
    hasMore: flag(),
  }),
});

export const listPanes = operation({
  id: "split.list-panes",
  feature: "split.api",
  does: "read",
  agent: "may",
  name: { zh: "列出分栏配置", en: "List split view panes" },
  what: { zh: "返回所有分栏、所属文件夹、兜底标记、收起状态和当前范围。", en: "Lists panes with folders, catch-all flag, collapse state, and active folder scope." },
  input: shape({ includeHidden: maybe(flag()) }),
  output: shape({
    panes: list(shape({ pane: paneConfigShape, collapsed: flag(), activeScope: orNull(pathText), forcedVisible: flag() }), 16),
    catchAll: paneIdText,
    hasAgentPane: flag(),
  }),
});

export const markKind = operation({
  id: "split.mark-kind",
  feature: "split.mark-logs-and-agent-notes",
  does: "write",
  agent: "asks",
  name: { zh: "设为或取消 Agent 日志与笔记", en: "Mark or unmark Agent log or Agent note" },
  what: {
    zh: "将笔记或文件夹标记或取消标记为 Agent 日志或 Agent 笔记；当 Agent 栏不可见时拒绝。",
    en: "Marks or clears notes or folders as Agent logs or Agent notes; refused while no Agent pane is visible.",
  },
  input: shape({ paths: list(pathText, 10_000), kind: one(["record", "audit", "ordinary", "inherit"]), marked: maybe(flag()), scope: maybe(ruleScopeType) }),
  output: shape({ updated: list(pathText, 10_000) }),
  writes: [writes(places, { create: true, fields: ["kind", "prior"] }), writes(deviceRules, { create: true, fields: ["places", "history"] })],
  refuses: {
    "no-agent-pane": { zh: "当前没有可见的 Agent 栏，无法标记为 Agent 日志或笔记。", en: "No Agent pane is visible; cannot mark items as Agent logs or Agent notes." },
    "private-in-vault": { zh: "私有路径只能保存在这台设备的规则中。", en: "Private paths may only be saved in this-device rules." },
  },
  says: ({ paths, kind }, lang) => lang === "zh" ? `修改 ${paths.length} 项的 ${kind === "record" ? "Agent 日志" : "Agent 笔记"}标记` : `Toggle ${kind === "record" ? "Agent log" : "Agent note"} mark on ${paths.length} item(s)`,
});

export const moveDeviceRulesToVault = operation({
  id: "split.move-device-rules-to-vault",
  feature: "split.section-rules",
  does: "reach",
  agent: "asks",
  name: { zh: "将本机分区规则移入仓库规则", en: "Move device section rules to vault" },
  what: {
    zh: "将这台设备的精确分区与通配符规则合并进仓库共享规则，并清空本机规则（私有路径会被拒绝）。",
    en: "Merges this device's exact places and glob patterns into shared vault rules and clears device rules; refuses private paths.",
  },
  input: emptyInput,
  output: shape({ patterns: whole(0, 500), places: whole(0, 2_000) }),
  refuses: {
    "private-in-vault": { zh: "仓库规则不能包含私有或被忽略路径。", en: "Vault rules may not reference private or ignored paths." },
  },
  says: (_input, lang) => lang === "zh" ? "将本机分区规则移入仓库规则" : "Move this-device section rules to vault",
});

export const openFolderPicker = operation({
  id: "split.open-folder-picker", feature: "split.move-to-folder", does: "read", agent: "may",
  name: { zh: "将当前笔记移动到文件夹…", en: "Move the current note to a folder…" },
  what: { zh: "打开 Obsidian 的移动窗口。", en: "Open Obsidian's folder picker for the active note." },
  input: shape({ path: pathText }), output: shape({ opened: flag() }),
});

export const undoLastChange = operation({
  id: "split.undo-last-change", feature: "split.section-history", does: "write", agent: "asks",
  name: { zh: "撤销上次分区修改", en: "Undo the last file section change" },
  what: { zh: "撤销这台设备上最近一次分区修改。", en: "Undo the latest section change on this device." },
  input: emptyInput, output: shape({ undone: flag() }),
  writes: [writes(places, { fields: ["section", "kind", "prior"] }), writes(deviceRules, { fields: ["places", "patterns", "hiddenExceptions", "history"] })],
  says: (_, lang) => lang === "zh" ? "撤销上次分区修改" : "Undo the last file section change",
});

export const openAgent = operation({
  id: "split.open-agent",
  feature: "split.sections",
  does: "reach",
  says: (_, lang) => lang === "zh" ? "打开 Agent 栏" : "Open the Agent pane",
  agent: "may",
  name: { zh: "打开 Agent 栏", en: "Open the Agent pane" },
  what: { zh: "打开、展开并聚焦 Agent 栏，无需指定文件路径。", en: "Opens, expands, and focuses the Agent pane without requiring a file path." },
  input: emptyInput,
  output: shape({ shown: flag() }),
});

export const openHistory = operation({
  id: "split.open-history",
  feature: "split.section-history",
  does: "read",
  agent: "may",
  name: { zh: "打开分区操作历史", en: "Open file section history" },
  what: { zh: "打开分区操作历史与本机快照弹窗。", en: "Opens the Section History and snapshots dialog." },
  input: emptyInput,
  output: shape({ opened: flag() }),
});

export const restoreSnapshot = operation({
  id: "split.restore-snapshot",
  feature: "split.section-history",
  does: "reach",
  agent: "asks",
  name: { zh: "恢复本机分区快照", en: "Restore device split snapshot" },
  what: {
    zh: "恢复指定的本机分区快照中的仓库配置与本机规则；与其他设备同时发布的分栏配置并列显示为冲突，不会静默覆盖。",
    en: "Restores vault configuration and device rules from a saved device-local split snapshot; concurrent pane layouts remain rival values for conflict resolution.",
  },
  input: shape({ snapshot: key("split-snapshot") }),
  output: shape({ restored: flag(), notRestored: list(text(80), 10) }),
  says: ({ snapshot }, lang, nameOf) => lang === "zh" ? `恢复分区快照“${nameOf(snapshot)}”` : `Restore split snapshot "${nameOf(snapshot)}"`,
});

export const reveal = operation({
  id: "split.reveal",
  feature: "split.reveal-in-pane",
  does: "read",
  agent: "may",
  name: { zh: "在所属栏中定位文件", en: "Reveal file in owning pane" },
  what: { zh: "在拥有该文件的栏中定位它，必要时切换范围并展开收起的日志。", en: "Reveals a file in its owning pane, adjusting scope and uncovering collapsed logs if needed." },
  input: shape({ path: pathText, focus: maybe(flag()) }),
  output: shape({ revealed: flag(), pane: paneIdText, scopeCleared: flag(), kindRevealed: orNull(kindType) }),
});

export const scopePane = operation({
  id: "split.scope-pane",
  feature: "split.folder-switcher",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "切换栏的根文件夹", en: "Scope pane to folder" },
  what: { zh: "在本机将指定栏限定到某个一级文件夹，或显示该栏全部文件夹。", en: "Scopes a pane to one top-level folder on this device, or clears scope." },
  input: shape({ pane: paneIdText, folder: orNull(pathText) }),
  output: shape({ pane: paneIdText, folder: orNull(pathText) }),
  writes: [writes(deviceState, { create: true, fields: ["scope"] })],
});

export const setSort = operation({
  id: "split.set-sort",
  feature: "split.pane-options",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "设置栏排序方式", en: "Set pane sort order" },
  what: { zh: "在本机设置指定栏的文件排序方式与日期最新在前选项。", en: "Sets the file sort order and newest-first preference for a pane on this device." },
  input: shape({ pane: paneIdText, sortOrder: sortOrderType, newestFirst: maybe(flag()) }),
  output: shape({ pane: paneIdText, sortOrder: sortOrderType, newestFirst: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["sortOrder", "newestFirst"] })],
});

export const status = operation({
  id: "split.status",
  feature: "split.incremental-refresh",
  does: "read",
  agent: "may",
  name: { zh: "查看分栏视图状态", en: "Get split view status" },
  what: { zh: "返回分栏视图开关、钩子健康度与各栏文件统计。", en: "Returns active state, hook health, and pane/section counts." },
  input: emptyInput,
  output: shape({
    active: flag(),
    unified: flag(),
    paneCount: whole(0, 16),
    humanCount: whole(0, 500_000),
    agentCount: whole(0, 500_000),
    logCount: whole(0, 500_000),
    agentNoteCount: whole(0, 500_000),
    hiddenCount: whole(0, 500_000),
    degradedHooks: list(text(60), 16),
  }),
});

export const switchSection = operation({
  id: "split.switch-section",
  feature: "split.move-section",
  does: "write",
  agent: "asks",
  name: { zh: "切换文件所属分区", en: "Switch file section" },
  what: {
    zh: "不移动磁盘文件，在仓库规则或本机规则中切换归属分区；撤销时若他人也修改了同一路径，会保留该路径并说明。",
    en: "Switches items between Human and Agent file sections in vault or device rules; undo leaves a place alone where somebody else set it too and names it.",
  },
  input: shape({ paths: list(pathText, 10_000), section: sectionType, scope: maybe(ruleScopeType) }),
  output: shape({ updated: list(pathText, 10_000) }),
  writes: [writes(places, { create: true, fields: ["section", "prior"] }), writes(deviceRules, { create: true, fields: ["places", "history"] })],
  refuses: {
    "no-agent-pane": { zh: "当前没有可见的 Agent 栏，不能将文件切入不可见分区。", en: "No Agent pane is visible; cannot switch items out of view." },
    "private-in-vault": { zh: "私有路径只能保存在这台设备的规则中。", en: "Private paths may only be saved in this-device rules." },
  },
  says: ({ paths, section }, lang) => lang === "zh" ? `将 ${paths.length} 项切换到${section === "agent" ? " Agent 分区" : "人工分区"}` : `Switch ${paths.length} item(s) to ${section === "agent" ? "Agent" : "Human"} file section`,
});

export const toggleKindVisibility = operation({
  id: "split.toggle-kind-visibility",
  feature: "split.logs-and-agent-notes",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "切换 Agent 日志与笔记显示", en: "Toggle Agent logs or Agent notes visibility" },
  what: { zh: "在本机展开或收起指定栏或文件夹中的 Agent 日志或 Agent 笔记。", en: "Shows or collapses Agent logs or Agent notes in a pane or folder on this device." },
  input: shape({ kind: kindType, pane: maybe(paneIdText), folder: maybe(pathText), visible: maybe(flag()) }),
  output: shape({ visible: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["reveals"] })],
});

export const togglePane = operation({
  id: "split.toggle-pane",
  feature: "split.collapse-panes",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "收起或展开分栏", en: "Collapse or expand pane" },
  what: { zh: "在本机收起、展开或调整指定分栏的高度占比。", en: "Collapses, expands, or resizes a pane's height weight on this device." },
  input: shape({ pane: paneIdText, collapsed: maybe(flag()), weight: maybe(number(0, 100)) }),
  output: shape({ pane: paneIdText, collapsed: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["collapsed", "weights"] })],
});

export const toggleUnified = operation({
  id: "split.toggle-unified",
  feature: "split.unified-view",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "切换分栏和单个列表", en: "Switch between panes and one list" },
  what: { zh: "在本机切换分栏视图与单树统一视图，保留已记忆的栏高。", en: "Switches between split view and one unified file tree while keeping saved pane heights." },
  input: shape({ unified: maybe(flag()) }),
  output: shape({ unified: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["unified"] })],
});

export const undoDeviceChange = operation({
  id: "split.undo-device-change",
  feature: "split.section-history",
  does: "write",
  silent: true,
  agent: "asks",
  name: { zh: "撤销本机分区规则修改", en: "Undo device section rule change" },
  what: { zh: "撤销这台设备上最近一次或指定的本机分区规则修改。", en: "Undoes the latest or specified device-local section rule change on this device." },
  input: shape({ entryId: maybe(text(80)) }),
  output: shape({ undone: flag(), entryId: orNull(text(80)) }),
  writes: [writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "history"] })],
});

export const updatePane = operation({
  id: "split.update-pane",
  feature: "split.manage-panes",
  does: "write",
  agent: "asks",
  name: { zh: "管理分栏名称与顺序", en: "Manage split view panes" },
  what: {
    zh: "可视化创建、重命名、排序、分配文件夹、指定兜底栏、隐藏或删除分栏；读取时始终保证恰好一个可见人工栏接收其余所有文件，并发发布的布局作为冲突呈现。",
    en: "Manages panes visually while always resolving one visible Human catch-all pane on read; concurrent layouts remain rival values for conflict resolution.",
  },
  input: shape({
    action: one(["create", "update", "reorder", "hide", "show", "remove", "set-catch-all"]),
    pane: maybe(paneIdText),
    name: maybe(nameShape),
    section: maybe(sectionType),
    folders: maybe(list(folderEntryShape, 64)),
    order: maybe(list(paneIdText, 8)),
    scope: maybe(one(["vault", "device"])),
  }),
  output: shape({ panes: list(paneConfigShape, 8) }),
  writes: [writes(panes, { create: true, fields: ["panes"] }), writes(deviceState, { create: true, fields: ["localHidden"] })],
  refuses: { "last-catch-all": { zh: "至少保留一个可见人工栏接收未分配的文件夹与文件。", en: "One visible Human pane must remain the catch-all pane." } },
  says: ({ action, pane }, lang) => lang === "zh" ? `更新分栏配置（${action}${pane ? `：${pane}` : ""}）` : `Update split panes (${action}${pane ? `: ${pane}` : ""})`,
});

export const followPaths = operation({
  id: "split.follow-paths", feature: "split.section-rules", does: "write", agent: "asks",
  name: { zh: "跟随文件改名", en: "Follow renamed files" },
  what: { zh: "改名时保留分区、标记和分栏文件夹。", en: "Keep sections, marks and pane folders when files move." },
  input: shape({ scope: one(["vault", "device", "state"]), moves: list(shape({ from: pathText, to: pathText }), 10_000) }),
  output: shape({}),
  writes: [
    writes(panes, { fields: ["panes"] }), writes(places, { create: true, fields: ["section", "kind"] }),
    writes(vaultRules, { fields: ["patterns", "hiddenExceptions", "legacy"] }),
    writes(deviceRules, { fields: ["places", "patterns", "hiddenExceptions", "history"] }),
    writes(deviceState, { fields: ["scope", "reveals"] }),
  ],
  says: ({ moves }, lang) => lang === "zh" ? `跟随 ${moves.length} 项改名` : `Follow ${moves.length} renames`,
});

export const importRules = operation({
  id: "split.import-rules", feature: "split.section-rules", does: "write", agent: "asks",
  name: { zh: "读取旧版分区规则", en: "Read legacy section rules" },
  what: { zh: "只更新旧版文件中的规则。", en: "Replace only the rules read from .split-explorer." },
  input: shape({ patterns: list(globRuleShape, 10_000) }), output: shape({}),
  writes: [writes(vaultRules, { create: true, fields: ["patterns", "hiddenExceptions", "legacy"] })],
  says: () => "Read .split-explorer",
});

export const updateRules = operation({
  id: "split.update-rules",
  feature: "split.section-rules",
  does: "write",
  agent: "asks",
  name: { zh: "保存分区通配符规则", en: "Save file section glob rules" },
  what: {
    zh: "保存仓库或本机的通配符规则与精确路径归属（不支持正则表达式）。",
    en: "Saves vault or device glob rules and optional exact path places (regular expressions rejected).",
  },
  input: shape({
    scope: ruleScopeType,
    patterns: list(globRuleShape, 500),
    hiddenExceptions: maybe(list(pathText, 500)),
    places: maybe(named(placeEntryShape, 2_000, pathText)),
    clearPlaces: maybe(flag()),
  }),
  output: shape({ count: whole(0, 500) }),
  writes: [
    writes(vaultRules, { create: true, fields: ["patterns", "hiddenExceptions"] }),
    writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "history"] }),
    writes(places, { create: true, fields: ["section", "kind"] }),
  ],
  refuses: {
    "private-in-vault": { zh: "仓库规则不能包含私有或被忽略路径。", en: "Vault rules may not reference private or ignored paths." },
    "regex-unsupported": { zh: "分区规则仅支持通配符，不支持正则表达式。", en: "Section rules support globs only, not regular expressions." },
  },
  says: ({ scope }, lang) => lang === "zh"
    ? `保存${scope === "vault" ? "仓库" : "本机"}分区规则`
    : `Save ${scope} file section rules`,
});

export const settingDefaultMoveScope = setting({
  id: "split.default-move-scope",
  feature: "split.section-rules",
  type: ruleScopeType,
  normal: "vault",
  for: "device",
  level: "advanced",
  at: "files/file-list-more",
  order: 50,
  name: { zh: "分区移动保存位置", en: "Where file section moves save" },
  what: { zh: "分区只决定文件在哪里列出，文件本身不移动。", en: "A section only decides where a file is listed; the file itself isn't moved." },
  says: {
    vault: { zh: "在这台设备上给文件换分区，{所有设备都跟着换}。", en: "When a file changes its section on this device, {all devices follow}." },
    device: { zh: "在这台设备上给文件换分区，{其他设备不变}。", en: "When a file changes its section on this device, {the others stay as they are}." },
  },
  words: [
    { zh: "保存位置 规则 共享 本机 移动", en: "save moves vault device rules scope" },
    { zh: "移动分区不想影响其他人", en: "moving section should not affect team" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/moves", read: (old: Json) => old === "vault" || old === "device" ? old : "vault" },
    { key: "personal/orbit-split-explorer/setting/moves", read: (old: Json) => old === "vault" || old === "device" ? old : "vault" },
  ],
});

export const settingDeviceRules = setting({
  id: "split.device-rules",
  feature: "split.section-rules",
  type: list(text(200), 100),
  normal: ["AGENTS.md"],
  for: "device",
  level: "advanced",
  at: "files/file-list-more",
  order: 60,
  name: { zh: "这台设备的分区规则", en: "Device section rules" },
  what: { zh: "匹配的文件归入 Agent 分区，前面加 ! 则归入人工分区。", en: "What matches goes to the Agent section, or with ! in front to the Human section." },
  says: {
    none: { zh: "这台设备{没有自己的分区规则}。", en: "This device {has no section rules of its own}." },
    one: { zh: "这台设备自己的分区规则只有一条：{<first>}。", en: "This device has one section rule of its own: {<first>}." },
    some: { zh: "这台设备自己的分区规则有 {<n> 条}。", en: "This device has {<n> section rules} of its own." },
  },
  words: [
    { zh: "分区规则 本机规则 匹配 AGENTS.md 归类", en: "device rules section patterns classify agents" },
    { zh: "文件被分到了错误的区", en: "file placed in the wrong section" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/rules", read: (old: Json) => Array.isArray(old) ? old.filter((v): v is string => typeof v === "string").map(v => v.trim()).filter(Boolean) : undefined },
    { key: "personal/orbit-split-explorer/setting/rules", read: (old: Json) => Array.isArray(old) ? old.filter((v): v is string => typeof v === "string").map(v => v.trim()).filter(Boolean) : undefined },
  ],
});

export const settingHiddenExceptions = setting({
  id: "split.hidden-exceptions",
  feature: "split.hidden-items",
  type: list(text(200), 100),
  normal: [],
  for: "device",
  level: "advanced",
  when: { device: "computer" },
  at: "files/file-list-more",
  order: 35,
  name: { zh: "隐藏项例外规则", en: "Hidden item exceptions" },
  what: { zh: "名字前加 ! 表示隐藏，不加表示显示，例如 !node_modules。", en: "A name with ! in front is hidden, one without it is shown, such as !node_modules." },
  says: {
    none: { zh: "这台设备上，以点开头的文件{没有例外}。", en: "On this device, files that start with a dot have {no exceptions}." },
    one: { zh: "这台设备上，以点开头的文件有一个例外：{<first>}。", en: "On this device, files that start with a dot have one exception: {<first>}." },
    some: { zh: "这台设备上，以点开头的文件有 {<n> 个例外}。", en: "On this device, files that start with a dot have {<n> exceptions}." },
  },
  words: [
    { zh: "例外 白名单 黑名单 隐藏模式 规则", en: "hidden patterns whitelist exceptions ignore dotfiles" },
    { zh: "只想显示某一个隐藏文件", en: "show only one specific hidden file" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/hidden", read: (old: Json) => Array.isArray(old) ? old.filter((v): v is string => typeof v === "string").map(v => v.trim()).filter(Boolean) : undefined },
    { key: "personal/orbit-split-explorer/setting/hidden", read: (old: Json) => Array.isArray(old) ? old.filter((v): v is string => typeof v === "string").map(v => v.trim()).filter(Boolean) : undefined },
  ],
});

export const settingHiddenExtensions = setting({
  id: "split.hidden-extensions",
  feature: "split.hidden-extensions-and-sort",
  type: list(text(40), 50),
  normal: [],
  for: "person",
  level: "advanced",
  at: "files/file-list-more",
  order: 10,
  name: { zh: "隐藏的文件后缀", en: "Hidden file extensions" },
  what: { zh: "文件还在，搜索和链接照常能打开。", en: "The files stay, and search and links still open them." },
  says: {
    none: { zh: "文件列表{显示所有类型的文件}。", en: "The file list {shows files of every type}." },
    one: { zh: "文件列表{不显示 <first> 文件}。", en: "The file list {leaves out <first> files}." },
    some: { zh: "文件列表{不显示 <first> 等 <n> 种文件}。", en: "The file list {leaves out <first> and <more|other type|other types>}." },
  },
  words: [
    { zh: "后缀 扩展名 隐藏文件 json canvas", en: "extension file type hide json canvas clutter" },
    { zh: "文件列表里杂文件太多", en: "too many non-markdown files in explorer" },
  ],
  replaces: [
    {
      key: "team/orbit-split-explorer/setting/hiddenExtensions",
      read: (old: Json) => Array.isArray(old) ? [...new Set(old.filter((v): v is string => typeof v === "string").map(v => v.trim().replace(/^\.+/, "").toLowerCase()).filter(v => /^[a-z0-9][a-z0-9._+-]*$/.test(v)).map(v => `.${v}`))] : undefined,
    },
    {
      key: "personal/orbit-split-explorer/setting/hiddenExtensions",
      read: (old: Json) => Array.isArray(old) ? [...new Set(old.filter((v): v is string => typeof v === "string").map(v => v.trim().replace(/^\.+/, "").toLowerCase()).filter(v => /^[a-z0-9][a-z0-9._+-]*$/.test(v)).map(v => `.${v}`))] : undefined,
    },
  ],
});

export const settingHiddenSection = setting({
  id: "split.hidden-section",
  feature: "split.hidden-items",
  type: one({ agent: { zh: "Agent 分区", en: "Agent section" }, human: { zh: "人工分区", en: "Human section" } }),
  normal: "agent",
  for: "device",
  level: "advanced",
  when: { device: "computer" },
  at: "files/file-list-more",
  order: 30,
  name: { zh: "隐藏项归属分区", en: "File section for hidden items" },
  what: { zh: "这类文件多半由程序写入，所以一开始归 Agent。", en: "Programs write most of these files, so at first they go to the agents." },
  says: {
    agent: { zh: "在这台设备上，以点开头的文件归入 {Agent 分区}。", en: "On this device, files that start with a dot go to the {Agent section}." },
    human: { zh: "在这台设备上，以点开头的文件归入{人工分区}。", en: "On this device, files that start with a dot go to the {Human section}." },
  },
  words: [
    { zh: "隐藏项 分区 归属 Agent 人工", en: "hidden section dot files agent human placement" },
    { zh: "隐藏文件跑到人工区了", en: "hidden files appear in human section" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/hiddenSection", read: (old: Json) => old === "agent" || old === "human" ? old : "agent" },
    { key: "personal/orbit-split-explorer/setting/hiddenSection", read: (old: Json) => old === "agent" || old === "human" ? old : "agent" },
  ],
});

export const settingKeepHistory = setting({
  id: "split.keep-history",
  feature: "split.section-history",
  type: flag(),
  normal: true,
  for: "device",
  level: "advanced",
  at: "files/file-list-more",
  order: 70,
  name: { zh: "记录分区修改记录", en: "Keep file section edit history" },
  what: { zh: "记录只留在这台设备上。", en: "The record stays on this device." },
  says: {
    on: { zh: "文件换分区时，这台设备{留下记录}，可以撤销。", en: "When a file changes its section, this device {keeps a record}, so it can be undone." },
    off: { zh: "文件换分区时，这台设备{不留记录}，不能撤销。", en: "When a file changes its section, this device {keeps no record}, so it can't be undone." },
  },
  words: [
    { zh: "历史 撤销 移动记录 分区记录", en: "history undo section moves restore log" },
    { zh: "刚才把文件移错区了怎么撤销", en: "undo moving a file to another section" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/history", read: (old: Json) => typeof old === "boolean" ? old : true },
    { key: "personal/orbit-split-explorer/setting/history", read: (old: Json) => typeof old === "boolean" ? old : true },
  ],
});

export const settingLayout = setting({
  id: "split.layout",
  feature: "split.three-panes",
  type: layoutType,
  normal: "panes",
  for: "device",
  level: "main",
  at: "files/file-list",
  order: 10,
  name: { zh: "文件列表的样式", en: "How files are listed" },
  what: {
    zh: "分栏把常用文件夹、自己的文件和 Agent 的文件分开列出，文件本身不移动。",
    en: "Panes list pinned folders, your files and the agents' files separately, without moving any file.",
  },
  says: {
    panes: { zh: "这台设备的文件列表{分成三栏}。", en: "On this device, files are listed {in three panes}." },
    lists: { zh: "这台设备的文件列表{分成上下两个列表}。", en: "On this device, files are listed {in two lists, one above the other}." },
    single: { zh: "这台设备的文件列表{不分栏，用 Obsidian 自己的}。", en: "On this device, files are listed {in Obsidian's own single list}." },
  },
  words: [
    { zh: "分栏 三栏 双列表 统一视图 文件列表 侧边栏 关闭分栏", en: "split panes two lists unified view file explorer turn off split" },
    { zh: "文件列表变成了三栏 怎么恢复原来的文件列表", en: "file explorer split in three how to get the normal file list back" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/layout", read: (old: Json) => old === "lists" ? "lists" : "panes" },
    { key: "personal/orbit-split-explorer/setting/layout", read: (old: Json) => old === "lists" ? "lists" : "panes" },
  ],
});

export const settingSectionProperty = setting({
  id: "split.section-property",
  feature: "split.section-rules",
  type: text(60),
  normal: "workspace",
  for: "team",
  level: "advanced",
  at: "files/file-list-more",
  order: 40,
  name: { zh: "分区识别属性名", en: "File section property name" },
  what: { zh: "旧笔记可能用它写明分区，改名前先确认。", en: "Older notes may name their section in it; check them before you change it." },
  says: {
    none: { zh: "分区{不看笔记的属性}。", en: "File sections {don't follow any note property}." },
    some: { zh: "笔记放在哪个分区，也看它的属性 {<text>}。", en: "The section of a note also follows its property {<text>}." },
  },
  words: [
    { zh: "属性 字段 workspace 分区标记", en: "property field workspace section tag metadata" },
    { zh: "改了属性没分到对应区", en: "note property does not move file to section" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/property", read: (old: Json) => typeof old === "string" && old.trim() && !["__proto__", "constructor", "prototype"].includes(old.trim().toLowerCase()) ? old.trim() : "workspace" },
    { key: "personal/orbit-split-explorer/setting/property", read: (old: Json) => typeof old === "string" && old.trim() && !["__proto__", "constructor", "prototype"].includes(old.trim().toLowerCase()) ? old.trim() : "workspace" },
  ],
});

export const settingShowHidden = setting({
  id: "split.show-hidden",
  feature: "split.hidden-items",
  type: flag(),
  normal: true,
  for: "device",
  level: "advanced",
  when: { device: "computer" },
  at: "files/file-list-more",
  order: 20,
  name: { zh: "显示点开头隐藏项", en: "Show dot-prefixed items" },
  what: { zh: "例如 .claude 文件夹里的说明和记录。", en: "Such as the instructions and records in the folder .claude." },
  says: {
    on: { zh: "这台设备的文件列表{显示}以点开头的文件和文件夹。", en: "On this device, the file list {shows} files and folders that start with a dot." },
    off: { zh: "这台设备的文件列表{不显示}以点开头的文件和文件夹。", en: "On this device, the file list {hides} files and folders that start with a dot." },
  },
  words: [
    { zh: "隐藏文件 点文件 dotfiles 看不见", en: "hidden files dotfiles dot folders invisible" },
    { zh: "看不到点开头的文件夹", en: "cannot see hidden dot folders" },
  ],
  replaces: [
    { key: "team/orbit-split-explorer/setting/showHidden", read: (old: Json) => typeof old === "boolean" ? old : true },
    { key: "personal/orbit-split-explorer/setting/showHidden", read: (old: Json) => typeof old === "boolean" ? old : true },
  ],
});

export const viewAgent = view({
  id: "split-explorer-agent",
  feature: "split.three-panes",
  name: { zh: "Agent 栏", en: "Agent pane" },
  icon: "bot",
  place: "side",
  type: "split-explorer-agent",
  replaces: ["team/orbit-split-explorer/view/split-explorer-agent", "personal/orbit-split-explorer/view/split-explorer-agent"],
});

export const viewMiddle = view({
  id: "split-explorer-middle",
  feature: "split.three-panes",
  name: { zh: "中栏", en: "Middle pane" },
  icon: "folder-tree",
  place: "side",
  type: "split-explorer-middle",
  replaces: ["team/orbit-split-explorer/view/split-explorer-middle", "personal/orbit-split-explorer/view/split-explorer-middle"],
});

export const viewCustomPane = view({
  id: "split-explorer-pane",
  feature: "split.manage-panes",
  name: { zh: "自定义分栏", en: "Custom split pane" },
  icon: "folder",
  place: "side",
  input: shape({ pane: paneIdText }),
});

export const dialogHistory = dialog({
  id: "split.history-dialog",
  feature: "split.section-history",
  name: { zh: "分区操作历史", en: "File section history" },
  icon: "history",
  size: "large",
});

export const iconicDecorationGift = give(itemDecorations, {
  id: "split.iconic",
  feature: "split.iconic-icons",
  data: { priority: 20 },
});

export const menuCollapseAll = way("menu", expandAll, {
  id: "split.menu-collapse-all",
  at: "pane-header",
  group: "change",
  order: 61,
  name: { zh: "收起本栏全部文件夹", en: "Collapse all in pane" },
  input: { collapsed: true },
});

export const menuExpandAll = way("menu", expandAll, {
  id: "split.menu-expand-all",
  at: "pane-header",
  group: "change",
  order: 60,
  name: { zh: "展开本栏全部文件夹", en: "Expand all in pane" },
  input: { collapsed: false },
});

const kindMenu = (id: string, kind: string, order: number, zh: string, en: string) => way("menu", markKind, {
  id, at: ["file", "folder", "files-multi"], group: "change", order, name: { zh, en },
  input: { kind, marked: true },
});

export const menuNewFolder = way("menu", createInPane, {
  id: "split.menu-new-folder",
  at: "folder",
  group: "change",
  order: 31,
  name: { zh: "在此新建文件夹", en: "New folder here" },
  input: { kind: "folder" },
});

export const menuNewNote = way("menu", createInPane, {
  id: "split.menu-new-note",
  at: "folder",
  group: "change",
  order: 30,
  name: { zh: "在此新建笔记", en: "New note here" },
  input: { kind: "note" },
});

export const menuShowAgentNotes = way("menu", toggleKindVisibility, {
  id: "split.menu-show-agent-notes",
  at: "folder",
  group: "open",
  order: 23,
  name: { zh: "在此显示 Agent 笔记", en: "Show Agent notes here" },
  input: { kind: "audit" },
});

export const menuShowLogs = way("menu", toggleKindVisibility, {
  id: "split.menu-show-logs",
  at: "folder",
  group: "open",
  order: 22,
  name: { zh: "在此显示 Agent 日志", en: "Show Agent logs here" },
  input: { kind: "record" },
});

export const menuSwitchAgent = way("menu", switchSection, {
  id: "split.menu-switch-agent",
  at: ["file", "folder", "files-multi"],
  group: "change",
  order: 42,
  name: { zh: "切换到 Agent 分区", en: "Switch to Agent file section" },
  input: { section: "agent" },
});

export const menuSwitchHuman = way("menu", switchSection, {
  id: "split.menu-switch-human",
  at: ["file", "folder", "files-multi"],
  group: "change",
  order: 43,
  name: { zh: "切换到人工分区", en: "Switch to Human file section" },
  input: { section: "human" },
});

const replaces = (name: string) => ["team", "personal"].map(line => `${line}/orbit-split-explorer/command/${name}`);

export const dialogPaneManager = dialog({
  id: "split.pane-manager",
  feature: "split.manage-panes",
  name: { zh: "管理分栏", en: "Manage panes" },
  icon: "layout-panel-top",
  size: "medium",
});

export const splitStatusPart = settingsPart({
  id: "split.status-summary",
  feature: "split.sections",
  name: { zh: "分栏视图状态", en: "Split view status" },
  icon: "folder-tree",
  at: "files/file-list",
  order: 20,
});

export const viewSplit = view({
  id: "split.view",
  feature: "split.sections",
  name: { zh: "分栏文件列表", en: "Split file explorer" },
  icon: "rows-3",
  place: "side",
});

export const splitModule = contract({
  id: "split",
  guards: true,
  alarms: true,
  name: { zh: "分栏视图", en: "Split view" },
  what: {
    zh: "把文件分栏列出，人和 Agent 的分开。",
    en: "Lists vault files in collapsible panes separated into Human and Agent sections without moving files on disk.",
  },
  collections: [deviceRules, deviceState, panes, places, snapshots, vaultRules],
  operations: {
    restoreStep,
    check,
    createInPane,
    createSnapshot,
    expandAll,
    focusMemberFolder,
    followPaths,
    importRules,
    inspectPath,
    listHistory,
    listPanes,
    markKind,
    moveDeviceRulesToVault,
    openAgent,
    openFolderPicker,
    undoLastChange,
    openHistory,
    restoreSnapshot,
    reveal,
    scopePane,
    setSort,
    status,
    switchSection,
    toggleKindVisibility,
    togglePane,
    toggleUnified,
    undoDeviceChange,
    updatePane,
    updateRules,
  },
  events: [panesChanged, placeChanged, rulesChanged],
  signals: [splitChangedSignal, hookDegradedSignal],
  settings: [
    settingDefaultMoveScope,
    settingDeviceRules,
    settingHiddenExceptions,
    settingHiddenExtensions,
    settingHiddenSection,
    settingKeepHistory,
    settingLayout,
    settingSectionProperty,
    settingShowHidden,
  ],
  properties: [workspaceProperty],
  points: [itemDecorations, paneModes],
  gives: [
    viewAgent,
    viewMiddle,
    viewCustomPane,
    dialogHistory,
    iconicDecorationGift,
    menuCollapseAll,
    menuExpandAll,
    kindMenu("split.menu-mark-log", "record", 45, "设为 Agent 日志", "Mark as Agent log"),
    kindMenu("split.menu-mark-agent-note", "audit", 46, "设为 Agent 笔记", "Mark as Agent note"),
    kindMenu("split.menu-ordinary", "ordinary", 47, "取消标记，设为普通项目", "Clear mark and make ordinary"),
    kindMenu("split.menu-inherit", "inherit", 48, "恢复按规则标记", "Use inherited kind"),
    menuNewFolder,
    menuNewNote,
    menuShowAgentNotes,
    menuShowLogs,
    menuSwitchAgent,
    menuSwitchHuman,
    command(switchSection, {
      id: "split.move-to-agent", name: { zh: "把这个文件换到 Agent 分区", en: "Put this file into the Agent section" },
      input: { section: "agent" }, needs: "note", replaces: replaces("move-to-agent"),
    }),
    command(switchSection, {
      id: "split.move-to-human", name: { zh: "把这个文件换到人工分区", en: "Put this file into the Human section" },
      input: { section: "human" }, needs: "note", replaces: replaces("move-to-human"),
    }),
    command(openAgent, { replaces: replaces("show-agent-section") }),
    command(toggleUnified, { replaces: replaces("toggle-unified-view") }),
    command(togglePane, {
      id: "split.toggle-upper", name: { zh: "收起或展开上栏", en: "Collapse or expand the upper pane" },
      input: { pane: "upper" }, replaces: replaces("toggle-section-upper"),
    }),
    command(togglePane, {
      id: "split.toggle-middle", name: { zh: "收起或展开中栏", en: "Collapse or expand the middle pane" },
      input: { pane: "middle" }, replaces: replaces("toggle-section-middle"),
    }),
    command(togglePane, {
      id: "split.toggle-agent", name: { zh: "收起或展开 Agent 栏", en: "Collapse or expand the Agent pane" },
      input: { pane: "agent" }, replaces: replaces("toggle-section-agent"),
    }),
    command(toggleKindVisibility, {
      id: "split.toggle-logs", name: { zh: "显示或收起 Agent 日志", en: "Show or hide Agent logs" },
      input: { kind: "record" }, replaces: replaces("show-records"),
    }),
    command(toggleKindVisibility, {
      id: "split.toggle-agent-notes", name: { zh: "显示或收起 Agent 笔记", en: "Show or hide Agent notes" },
      input: { kind: "audit" }, replaces: replaces("show-audits"),
    }),
    command(openHistory, { replaces: replaces("show-history") }),
    command(createSnapshot, { replaces: replaces("save-split") }),
    command(undoLastChange, { replaces: replaces("undo-last-change") }),
    command(openFolderPicker, { needs: "note", replaces: replaces("move-to-folder") }),
    dialogPaneManager,
    splitStatusPart,
    viewSplit,
  ],
});
