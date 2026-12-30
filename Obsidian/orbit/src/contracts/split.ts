import {
  collection, command, contract, dialog, digest, each, event, flag, give, key, list, maybe, named, number, one,
  operation, orNull, property, service, setting, settingsPart, shape, signal, text, view, way, whole, writes,
} from "../kernel/index.ts";
import type { Files, Json, Key, Of, Operation, Words } from "../kernel/index.ts";
import { touching, type Touch } from "./access-touches.ts";
import { deviceTakers, taken } from "./transfer.ts";
import {
  continueMove, copyFiles, fileSection as sectionType, keepMove, moveFiles, moves, takeOver, undoLast, undoMove, vaultPath as pathText,
} from "./split-moves.ts";

export type FileSection = "human" | "agent";
export type AgentItemKind = "record" | "audit";
export type PaneId = "upper" | "middle" | "agent" | Key<"pane">;
export type SortOrder = Of<typeof sortOrderType>;

const paneIdText = text<PaneId>(80, { zh: "栏编号", en: "Pane ID" });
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
  beforePlaces: named(placeEntryShape, 10_000, pathText),
  beforePatterns: list(globRuleShape, 500),
  beforeHiddenExceptions: list(pathText, 500),
});
export type DeviceHistoryEntry = Of<typeof deviceHistoryEntryShape>;

export type ClassificationReason =
  | { readonly by: "store-root"; readonly root: string }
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

export type HiddenBy = "shown" | "extension" | "dot-protected" | "dot-off" | "dot-rule" | "records-off" | "collapsed-kind";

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

export interface NoteMeta {
  readonly frontmatter: Readonly<Record<string, unknown>> | null;
  readonly tags: readonly string[];
}

export interface ExplorerItem { readonly path: string; readonly children?: readonly ExplorerItem[] }
export interface PaneShows { readonly folder: string | null; readonly order: SortOrder | null }
export interface PaneList {
  readonly head: HTMLElement;
  readonly body: HTMLElement;
  readonly order: string;
  show(what: PaneShows): void;
  unfoldAll(open: boolean, breathe: () => Promise<boolean>): Promise<number>;
}
export interface NativeLists {
  readonly root: ExplorerItem;
  readonly follows?: { readonly on: boolean; toggle(): void };
  find(path: string): ExplorerItem | null;
  attach(ids: readonly PaneId[], primary: PaneId, includes: (id: PaneId, item: ExplorerItem) => boolean, hears: ListHears): {
    readonly panes: readonly PaneList[];
    refresh(folders: ReadonlySet<string>): void;
    close(): void;
  };
}
export interface PreviousSplit {
  readonly settings: string | null;
  readonly scope: unknown;
  readonly sections: readonly unknown[];
  readonly device: string | null;
  readonly own: unknown;
  readonly history: AsyncIterable<{ path: string; text: string }>;
  readonly pending: string | null;
}
export interface SplitHostAdapter {
  readPrevious?(files: Pick<Files, "read">): Promise<PreviousSplit>;
  readonly dots?: ((show: (path: string) => boolean, report: (error: unknown) => void) => { ready: Promise<void>; stop(): Promise<void> }) | undefined;
  explorer?(mount: (lists: NativeLists) => () => void, unavailable: (filesOff?: boolean) => void): () => void;
  readonly configDir: string;
  readonly storeRoot: string;
  readonly currentMemberFolder?: string;
  readonly desktop?: boolean;
  topFolders?(): string[];
  showExplorer?(): Promise<boolean>;
  moveActiveFile?(path: string): boolean;
  noteMeta(path: string): NoteMeta | null;
  hasLegacyRules?(): Promise<boolean>;
  watchMeta?(changed: (path: string) => void): () => void;
  createFile?(path: string, kind: "note" | "folder"): Promise<string>;
  isProtectedPath?(path: string): boolean;
}

export const splitHost = service<SplitHostAdapter>("split.host", {
  zh: "分栏视图需要宿主文件接口。",
  en: "Split view requires the host file adapter.",
});

export const deviceRules = collection({
  id: "split.device-rules", feature: "split.section-rules",
  place: "device",
  name: { zh: "这台设备的分区规则", en: "This device file section rules" },
  key: { device: text(80) },
  fields: {
    places: named(placeEntryShape, 10_000, pathText),
    patterns: list(globRuleShape, 500),
    hiddenExceptions: list(pathText, 500),
    paneFolders: named(list(folderEntryShape, 64), 16),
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
  id: "split.device-state", feature: "split.keyboard-resize",
  place: "device",
  name: { zh: "这台设备的分栏状态", en: "This device pane state" },
  key: { device: text(80) },
  fields: {
    ...layoutFields,
    legacySource: maybe(text(100)),
    legacyLines: maybe(list(globRuleShape, 10_000)),
    teamMigrated: maybe(flag()),
    takenOver: maybe(taken),
    oldHistory: maybe(list(shape({ id: text(120), at: number(0, 9_999_999_999_999), summary: nameShape }), 100)),
    pending: maybe(shape({ snapshot: key("split-snapshot"), token: key("restore") })),
  },
});

export const panes = collection({
  id: "split.panes", feature: "split.manage-panes",
  name: { zh: "分栏配置", en: "Split view panes" },
  key: { key: one(["default"]) },
  fields: { panes: each(paneConfigShape, 8, p => p.id), alternatives: maybe(list(paneConfigShape, 256)) },
});

export const places = collection({
  id: "split.places", feature: "split.move-section",
  name: { zh: "路径分区归属", en: "Per-path file section assignments" },
  key: { path: pathText },
  fields: {
    ...placeEntryShape.fields,
    file: maybe(pathText),
    alternatives: maybe(list(placeEntryShape, 256)),
    prior: maybe(shape({ choice: key("choice"), before: placeEntryShape, origin: maybe(pathText) })),
  },
});

export const snapshots = collection({
  id: "split.snapshots", feature: "split.section-history",
  place: "device",
  most: 50,
  name: { zh: "本机分区快照", en: "Device file section snapshots" },
  key: { key: key("split-snapshot") },
  shownAs: "name",
  fields: {
    name: text(120),
    savedAt: maybe(number(0, 9_999_999_999_999)),
    panes: list(paneConfigShape, 8),
    vaultPlaces: named(placeEntryShape, 10_000, pathText),
    vaultPatterns: list(globRuleShape, 500),
    devicePlaces: named(placeEntryShape, 10_000, pathText),
    devicePatterns: list(globRuleShape, 500),
    vaultHidden: maybe(list(pathText, 500)), deviceHidden: maybe(list(pathText, 500)),
    layout: maybe(shape(layoutFields)),
  },
});

export const legacyShape = shape({ source: text(100), patterns: list(shape({ ...globRuleShape.fields, original: maybe(pathText) }), 10_000) });

export const vaultRules = collection({
  id: "split.vault-rules", feature: "split.section-rules",
  name: { zh: "仓库分区规则", en: "Vault file section rules" },
  key: { key: one(["default"]) },
  fields: {
    patterns: list(globRuleShape, 500), hiddenExceptions: each(pathText, 500, line => digest(line)),
    alternatives: maybe(list(list(globRuleShape, 500), 256)),
    legacy: maybe(legacyShape),
  },
  replaces: ["team/orbit-split-explorer/record/.split-explorer", "personal/orbit-split-explorer/record/.split-explorer"],
});


export const workspaceProperty = property({
  id: "workspace", feature: "split.sections",
  replaces: ["team/orbit-identity/property/workspace", "personal/orbit-personal/property/workspace"],
  name: { zh: "分区属性", en: "File section property" },
  type: sectionType,
  what: {
    zh: "兼容读取旧笔记中的分区属性；已使用该属性的仓库继续写入，新仓库默认写入内核存储。",
    en: "Legacy file section property; vaults already carrying it keep writing it while new vaults write to the kernel store.",
  },
});

export const panesChanged = event({
  id: "split.panes-changed", feature: "split.manage-panes",
  name: { zh: "分栏配置已更新", en: "Split view panes updated" },
  of: panes,
  is: "changed",
});

export const placeChanged = event({
  id: "split.place-changed", feature: "split.move-section",
  name: { zh: "路径分区归属已修改", en: "Path file section changed" },
  of: places,
  is: "changed",
  replaces: ["personal/orbit-split-explorer/event/orbit-split-view:changed"],
});

export const rulesChanged = event({
  id: "split.rules-changed", feature: "split.section-rules",
  name: { zh: "仓库分区规则已更新", en: "Vault file section rules updated" },
  of: vaultRules,
  is: "changed",
});

export const splitChangedSignal = signal<{ readonly reason: "panes" | "rules" | "place" | "kind" | "unified" | "scope"; readonly paths: readonly string[] | "all" }>({
  id: "split.changed", feature: "split.api",
  name: { zh: "分栏视图已变化", en: "Split view changed" },
});

const emptyInput = shape({});
const writePanes = writes(panes, { create: true, restore: true, fields: ["panes", "alternatives"] });
const writeRules = writes(vaultRules, { create: true, restore: true, fields: ["patterns", "hiddenExceptions", "legacy", "alternatives"] });
const writePlaces = writes(places, { create: true, restore: true, fields: ["file", "section", "kind", "prior", "alternatives"] });

export const restoreStep = operation({
  id: "split.restore-step", feature: "split.section-history", does: "write", agent: "may",
  name: { zh: "继续恢复分区快照", en: "Resume restoring a split snapshot" },
  what: { zh: "每次恢复一个存储位置，最后清除本机恢复标记。", en: "Restore one store at a time and clear the device marker last." },
  input: shape({ snapshot: key("split-snapshot"), stage: one(["begin", "vault", "rules", "finish"]) }),
  output: shape({ token: key("restore") }),
  writes: [
    writePanes,
    writePlaces,
    writeRules,
    writes(deviceRules, { create: true, fields: ["patterns", "places", "hiddenExceptions", "paneFolders"] }),
    writes(deviceState, { create: true, fields: ["pending", ...Object.keys(layoutFields) as (keyof typeof layoutFields)[]] }),
  ],
  says: ({ snapshot }, lang, nameOf) => lang === "zh" ? `恢复快照“${nameOf(snapshot)}”` : `Restore "${nameOf(snapshot)}"`,
});

export const createInPane = operation({
  id: "split.create-in-pane", feature: "split.new-item-routing", does: "reach", stays: "here", agent: "may",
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
  saysField: "folder",
});

export const createSnapshot = operation({
  id: "split.create-snapshot", feature: "split.section-history", does: "write", agent: "may", silent: true,
  name: { zh: "保存本机分区快照", en: "Save device split snapshot" },
  what: { zh: "在本机保存当前分栏配置与分区规则的命名快照，便于日后回退。", en: "Saves a named device-local snapshot of current panes and rules." },
  input: shape({ name: maybe(text(120, { zh: "快照名称", en: "Snapshot name" })) }),
  output: shape({ snapshot: key("split-snapshot") }),
  writes: [writes(snapshots, { create: true })],
});

export const whySection = { en: "Why this file section?", zh: "为什么在这个分区？" };
export const inspectPath = operation({
  id: "split.inspect-path", feature: "split.inspect-path", does: "read", agent: "may",
  name: { zh: "检查路径分区归属", en: "Inspect path file section" },
  what: {
    en: "Reports a file or folder’s section, kind, pane and visibility. Explains which assignment, rule, property, folder or default determines the section.",
    zh: "查看文件或文件夹的分区、类别、分栏和可见性，了解分区是由直接指定、匹配规则、属性、文件夹还是默认设置决定的。",
  },
  input: shape({ path: pathText }),
  output: shape({
    path: pathText,
    exists: flag(),
    section: sectionType,
    kind: orNull(kindType),
    pane: paneIdText,
    visible: flag(),
    hiddenBy: one(["shown", "extension", "dot-protected", "dot-off", "dot-rule", "records-off", "collapsed-kind"]),
    summary: text(1_200),
  }),
});

export const openReason = operation({
  id: "split.open-reason", feature: "split.inspect-path", does: "read", agent: "may", opens: "page",
  name: whySection,
  what: {
    en: "Opens a window that explains which assignment, rule, property, folder or default puts a file or folder in its section.",
    zh: "打开一个窗口，说明文件或文件夹所在的分区由直接指定、匹配规则、属性、文件夹还是默认设置决定。",
  },
  input: shape({ path: pathText }),
  output: shape({ opened: flag() }),
});

export const listHistory = operation({
  id: "split.list-history", feature: "split.section-history", does: "read", agent: "may",
  name: { zh: "列出分区操作历史", en: "List file section history" },
  what: {
    zh: "按时间合并列出本机规则修改记录与本机快照；仓库记录撤销会保留他人同时修改的项并予以说明。",
    en: "Lists device rule changes and device snapshots in one timeline; vault undo leaves a place alone where somebody else set it too and names it.",
  },
  input: shape({ before: maybe(text(120)), limit: maybe(whole(1, 200)) }),
  output: shape({
    entries: list(shape({ id: text(120), source: one(["device-rule", "snapshot", "move"]), at: number(0, 9_999_999_999_999), summary: text(400), undoable: flag() }), 200),
    hasMore: flag(),
  }),
});

export const listPanes = operation({
  id: "split.list-panes", feature: "split.api", does: "read", agent: "may",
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
  id: "split.mark-kind", feature: "split.mark-logs-and-agent-notes", does: "write", agent: "may",
  name: { zh: "设为或取消 Agent 日志与笔记", en: "Mark or unmark Agent log or Agent note" },
  what: {
    zh: "标记或取消标记 Agent 日志或 Agent 笔记。确认可共享的路径写入共享记录，其余路径保存在本机规则。",
    en: "Marks or clears Agent logs and Agent notes. Confirmed shared paths go to shared records; all others stay in this-device rules.",
  },
  input: shape({ paths: list(pathText, 10_000), kind: one(["record", "audit", "ordinary", "inherit"]), marked: maybe(flag()), scope: maybe(ruleScopeType) }),
  output: shape({ updated: list(pathText, 10_000) }),
  writes: [writePlaces, writes(deviceRules, { create: true, fields: ["places", "history"] })],
  refuses: {
    "no-agent-pane": { zh: "当前没有可见的 Agent 栏，无法标记为 Agent 日志或笔记。", en: "No Agent pane is visible; cannot mark items as Agent logs or Agent notes." },
  },
  says: ({ paths }, lang) => lang === "zh" ? `修改 ${paths.length} 项的标记` : `Change marks on ${paths.length} items`,
});

export const moveDeviceRulesToVault = operation({
  id: "split.move-device-rules-to-vault", feature: "split.section-rules", does: "reach", stays: "here", agent: "may",
  name: { zh: "将本机分区规则移入仓库规则", en: "Move device section rules to vault" },
  what: {
    zh: "将这台设备中已确认可共享的分区、通配符、隐藏例外和栏文件夹移入仓库共享规则，其余规则保留在本机。",
    en: "Moves confirmed shared places, patterns, hidden exceptions, and pane folders from this device to shared vault rules while keeping private entries on this device.",
  },
  input: emptyInput,
  output: shape({ patterns: whole(0, 500), places: whole(0, 10_000) }),
  says: (_input, lang) => lang === "zh" ? "将本机分区规则移入仓库规则" : "Move this-device section rules to vault",
});

export const openFolderPicker = operation({
  id: "split.open-folder-picker", feature: "split.move-to-folder", does: "read", agent: "may", opens: "page",
  name: { zh: "移动到文件夹…", en: "Move to a folder…" },
  what: { zh: "打开文件夹选择器，将所选文件或文件夹移到目标文件夹。", en: "Opens the folder picker to move the chosen files or folders into a destination folder." },
  input: shape({ path: maybe(pathText), paths: maybe(list(pathText, 10_000)) }), output: shape({ opened: flag() }),
});

export const undoLastChange = operation({
  id: "split.undo-last-change", feature: "split.section-history", does: "write", agent: "may",
  name: { zh: "撤销上次分区修改", en: "Undo the last file section change" },
  what: { zh: "撤销这台设备上最近一次分区修改。", en: "Undo the latest section change on this device." },
  input: emptyInput, output: shape({ undone: flag() }),
  writes: [writePlaces, writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "history"] })],
  says: (_, lang) => lang === "zh" ? "撤销上次分区修改" : "Undo the last file section change",
});

export const openFiles = operation({
  id: "split.open-files", feature: "split.three-panes", does: "reach", stays: "here", agent: "may",
  name: { zh: "打开文件列表", en: "Open Files" },
  what: { zh: "从旧分栏标签页打开 Obsidian 的文件列表。", en: "Show Obsidian’s Files list from a saved pane tab." },
  input: shape({ pane: one(["agent", "middle"]) }), output: shape({ shown: flag() }),
  says: (_, lang) => lang === "zh" ? "打开文件列表" : "Open Files",
});

export const openAgent = operation({
  id: "split.open-agent", feature: "split.sections",
  does: "reach", stays: "here",
  says: (_, lang) => lang === "zh" ? "打开 Agent 栏" : "Open the Agent pane",
  agent: "may",
  name: { zh: "打开 Agent 栏", en: "Open the Agent pane" },
  what: { zh: "打开、展开并聚焦 Agent 栏，无需指定文件路径。", en: "Opens, expands, and focuses the Agent pane without requiring a file path." },
  input: emptyInput,
  output: shape({ shown: flag() }),
});

export const openHistory = operation({
  id: "split.open-history", feature: "split.section-history", does: "read", agent: "may", opens: "page",
  name: { zh: "打开分区操作历史", en: "Open file section history" },
  what: { zh: "打开分区操作历史与本机快照弹窗。", en: "Opens the Section History and snapshots dialog." },
  input: emptyInput,
  output: shape({ opened: flag() }),
});

export const restoreSnapshot = operation({
  id: "split.restore-snapshot", feature: "split.section-history", does: "reach", stays: "here", agent: "may",
  name: { zh: "恢复本机分区快照", en: "Restore device split snapshot" },
  what: {
    zh: "恢复指定的本机分区快照中的仓库配置与本机规则；与其他设备同时发布的分栏配置并列显示为冲突，不会静默覆盖。",
    en: "Restores vault configuration and device rules from a saved device-local split snapshot; concurrent pane layouts remain rival values for conflict resolution.",
  },
  input: shape({ snapshot: key("split-snapshot") }),
  output: shape({ restored: flag(), notRestored: list(text(80), 10) }),
  says: ({ snapshot }, lang, nameOf) => lang === "zh" ? `恢复分区快照“${nameOf(snapshot)}”` : `Restore split snapshot "${nameOf(snapshot)}"`,
});

export const scopePane = operation({
  id: "split.scope-pane", feature: "split.folder-switcher", does: "write", agent: "may", silent: true,
  name: { zh: "切换栏的根文件夹", en: "Scope pane to folder" },
  what: { zh: "在本机将指定栏限定到某个一级文件夹，或显示该栏全部文件夹。", en: "Scopes a pane to one top-level folder on this device, or clears scope." },
  input: shape({ pane: paneIdText, folder: orNull(pathText) }),
  output: shape({ pane: paneIdText, folder: orNull(pathText) }),
  writes: [writes(deviceState, { create: true, fields: ["scope"] })],
});

export const status = operation({
  id: "split.status", feature: "split.api", does: "read", agent: "may",
  name: { zh: "查看分栏视图状态", en: "Get split view status" },
  what: { zh: "返回分栏设置与文件统计。", en: "Returns the pane settings and file counts." },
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
  }),
});

export const switchSection = operation({
  id: "split.switch-section", feature: "split.move-section", does: "write", agent: "may",
  name: { zh: "切换文件所属分区", en: "Switch file section" },
  what: {
    zh: "切换文件所属分区而不移动文件。确认可共享的路径写入共享记录，其余路径保存在本机规则。",
    en: "Switches file sections without moving files. Confirmed shared paths go to shared records; all others stay in this-device rules.",
  },
  input: shape({ paths: list(pathText, 10_000), section: sectionType, scope: maybe(ruleScopeType) }),
  output: shape({ updated: list(pathText, 10_000) }),
  writes: [writePlaces, writes(deviceRules, { create: true, fields: ["places", "history"] })],
  refuses: {
    "no-agent-pane": { zh: "当前没有可见的 Agent 栏，不能将文件切入不可见分区。", en: "No Agent pane is visible; cannot switch items out of view." },
  },
  says: ({ paths, section }, lang) => lang === "zh" ? `将 ${paths.length} 项切换到${section === "agent" ? " Agent 分区" : "人工分区"}` : `Switch ${paths.length} item(s) to ${section === "agent" ? "Agent" : "Human"} file section`,
});

export const toggleKindVisibility = operation({
  id: "split.toggle-kind-visibility", feature: "split.logs-and-agent-notes", does: "write", agent: "may", silent: true,
  name: { zh: "切换 Agent 日志与笔记显示", en: "Toggle Agent logs or Agent notes visibility" },
  what: { zh: "在本机展开或收起指定栏或文件夹中的 Agent 日志或 Agent 笔记。", en: "Shows or collapses Agent logs or Agent notes in a pane or folder on this device." },
  input: shape({ kind: kindType, pane: maybe(paneIdText), folder: maybe(pathText), visible: maybe(flag()) }),
  output: shape({ visible: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["reveals"] })],
});

export const togglePane = operation({
  id: "split.toggle-pane", feature: "split.collapse-panes", does: "write", agent: "may", silent: true,
  name: { zh: "收起或展开分栏", en: "Collapse or expand pane" },
  what: { zh: "在本机收起、展开或调整指定分栏的高度占比。", en: "Collapses, expands, or resizes a pane's height weight on this device." },
  input: shape({ pane: paneIdText, collapsed: maybe(flag()), weight: maybe(number(0, 100)), weights: maybe(layoutFields.weights) }),
  output: shape({ pane: paneIdText, collapsed: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["collapsed", "weights"] })],
});

export const toggleUnified = operation({
  id: "split.toggle-unified", feature: "split.unified-view", does: "write", agent: "may", silent: true,
  name: { zh: "切换分栏和单个列表", en: "Switch between panes and one list" },
  what: { zh: "在本机切换分栏视图与单树统一视图，保留已记忆的栏高。", en: "Switches between split view and one unified file tree while keeping saved pane heights." },
  input: shape({ unified: maybe(flag()) }),
  output: shape({ unified: flag() }),
  writes: [writes(deviceState, { create: true, fields: ["unified"] })],
});

export const undoDeviceChange = operation({
  id: "split.undo-device-change", feature: "split.section-history", does: "write", agent: "may", silent: true,
  name: { zh: "撤销本机分区规则修改", en: "Undo device section rule change" },
  what: { zh: "撤销这台设备上最近一次或指定的本机分区规则修改。", en: "Undoes the latest or specified device-local section rule change on this device." },
  input: shape({ entryId: maybe(text(80)) }),
  output: shape({ undone: flag(), entryId: orNull(text(80)) }),
  writes: [writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "history"] })],
});

export const updatePane = operation({
  id: "split.update-pane", feature: "split.manage-panes", does: "write", agent: "may",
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
  writes: [
    writePanes,
    writes(deviceState, { create: true, fields: ["localHidden"] }),
    writes(deviceRules, { create: true, fields: ["paneFolders", "history"] }),
  ],
  refuses: { "last-catch-all": { zh: "至少保留一个可见人工栏接收未分配的文件夹与文件。", en: "One visible Human pane must remain the catch-all pane." } },
  says: ({ action, pane }, lang) => lang === "zh" ? `更新分栏配置（${action}${pane ? `：${pane}` : ""}）` : `Update split panes (${action}${pane ? `: ${pane}` : ""})`,
});

export const followPaths = operation({
  id: "split.follow-paths", feature: "split.section-rules", does: "write", agent: "may",
  name: { zh: "跟随文件改名", en: "Follow renamed files" },
  what: { zh: "改名或共享范围变化时保留分区、标记和分栏文件夹。", en: "Keep sections, marks and pane folders when files move or sharing rules change." },
  input: shape({ scope: one(["vault", "device", "state", "snapshots"]), moves: list(shape({ from: pathText, to: pathText }), 10_000) }),
  output: shape({}),
  writes: [
    writePanes,
    writePlaces,
    writeRules,
    writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "paneFolders", "history"] }),
    writes(deviceState, { create: true, fields: ["scope", "reveals", "teamMigrated"] }),
    writes(snapshots, { fields: ["layout", "panes", "vaultPlaces", "devicePlaces", "vaultPatterns", "devicePatterns", "vaultHidden", "deviceHidden"] }),
  ],
  says: ({ moves }, lang) => moves.length
    ? (lang === "zh" ? `跟随 ${moves.length} 项改名` : `Follow ${moves.length} renames`)
    : (lang === "zh" ? "更新分区共享范围" : "Update shared split rules"),
});

export const importRules = operation({
  id: "split.import-rules", feature: "split.section-rules", does: "write", agent: "may",
  name: { zh: "读取旧版分区规则", en: "Read legacy section rules" },
  what: { zh: "在接管时读取一次旧版文件中的规则。", en: "Read rules from .split-explorer once at takeover." },
  input: shape({ scope: ruleScopeType, patterns: list(globRuleShape, 10_000) }), output: shape({}),
  writes: [
    writeRules,
    writes(deviceState, { create: true, fields: ["legacySource", "legacyLines"] }),
    writes(deviceRules, { create: true, fields: ["patterns", "history"] }),
  ],
  says: (_, lang) => lang === "zh" ? "读取 .split-explorer" : "Read .split-explorer",
});

export const keepPrevious = operation({
  id: "split.keep-previous", feature: "split.section-history", does: "write", agent: "may", silent: true,
  name: { zh: "保存接管的分栏记录", en: "Keep previous pane records" },
  what: { zh: "将旧设备上的一组记录保存在本机。", en: "Stores one part of this device's previous Split View data locally." },
  input: shape({ part: one(["folders", "snapshots", "moves", "state"]) }),
  output: shape({ imported: whole(0, 50), omitted: whole(0, 1_000_000) }),
  writes: [
    writes(deviceRules, { create: true, fields: ["paneFolders"] }),
    writes(deviceState, { create: true, fields: ["weights", "collapsed", "scope", "takenOver", "oldHistory"] }),
    writes(moves, { create: true }), writes(snapshots, { create: true }),
  ],
});

export const applyLocalRules = operation({
  id: "split.apply-local-rules", feature: "split.section-rules", does: "write", agent: "may", silent: true,
  name: { zh: "保存本机私有分区规则", en: "Save device-local split rules" },
  what: { zh: "将未确认可共享的分区、通配符、隐藏例外和栏文件夹保存到这台设备的规则中。", en: "Saves unconfirmed or private places, patterns, hidden exceptions, and pane folders to this device's rules." },
  input: emptyInput,
  output: shape({}),
  writes: [writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "paneFolders", "history"] })],
});

export const updateRules = operation({
  id: "split.update-rules", feature: "split.section-rules", does: "write", agent: "may",
  name: { zh: "保存分区通配符规则", en: "Save file section glob rules" },
  what: { zh: "保存仓库或本机的通配符规则与精确路径归属（不支持正则表达式）。", en: "Saves vault or device glob rules and optional exact path places (regular expressions rejected)." },
  input: shape({
    scope: ruleScopeType,
    patterns: list(globRuleShape, 500),
    hiddenExceptions: maybe(list(pathText, 500)),
    places: maybe(named(placeEntryShape, 10_000, pathText)),
    paneFolders: maybe(named(list(folderEntryShape, 64), 16)),
    clearPlaces: maybe(flag()),
  }),
  output: shape({ count: whole(0, 500) }),
  writes: [
    writeRules,
    writes(deviceRules, { create: true, fields: ["places", "patterns", "hiddenExceptions", "paneFolders", "history"] }),
    writePlaces,
  ],
  refuses: {
    "regex-unsupported": { zh: "分区规则仅支持通配符，不支持正则表达式。", en: "Section rules support globs only, not regular expressions." },
  },
  says: ({ scope }, lang) => lang === "zh"
    ? `保存${scope === "vault" ? "仓库" : "本机"}分区规则`
    : `Save ${scope} file section rules`,
});

const oldLines = (old: Json) => Array.isArray(old)
  ? old.filter((v): v is string => typeof v === "string").map(v => v.trim()).filter(Boolean)
  : undefined;
const oldFlag = (old: Json) => typeof old === "boolean" ? old : true;
const fromBoth = <const T>(name: string, read: (old: Json) => T | undefined) =>
  ["team", "personal"].map(line => ({ key: `${line}/orbit-split-explorer/setting/${name}`, read }));

export const settingDefaultMoveScope = setting({
  id: "split.default-move-scope", feature: "split.section-rules", agent: "may",
  type: ruleScopeType, normal: "vault", for: "device", level: "advanced",
  at: "files/file-list-more", order: 50,
  name: { zh: "分区移动保存位置", en: "Where file section moves save" },
  what: { zh: "更改分区不会移动文件，未确认可共享的路径只保存在本机。", en: "Changing file sections never moves files, and paths not confirmed as shareable stay on this device." },
  says: {
    vault: { zh: "在这台设备上给可以共享的文件换分区，{所有设备都跟着换}。", en: "When a shareable file changes section on this device, {all devices follow}." },
    device: { zh: "在这台设备上给文件换分区，{其他设备不变}。", en: "When a file changes its section on this device, {the others stay as they are}." },
  },
  words: [
    { zh: "保存位置 规则 共享 本机 移动", en: "save moves vault device rules scope" },
    { zh: "移动分区不想影响其他设备", en: "moving section should not affect other devices" },
  ],
  replaces: fromBoth("moves", old => old === "vault" || old === "device" ? old : "vault"),
});

export const settingDeviceRules = setting({
  id: "split.device-rules", feature: "split.section-rules", agent: "may",
  type: list(text(200), 100), normal: ["AGENTS.md"], for: "device", level: "advanced",
  at: "files/file-list-more", order: 60,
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
  replaces: fromBoth("rules", oldLines),
});

export const settingHiddenExceptions = setting({
  id: "split.hidden-exceptions", feature: "split.hidden-items", agent: "may",
  type: list(text(200), 100), normal: [], for: "device", level: "advanced",
  when: { device: "computer" },
  at: "files/file-list-more", order: 35,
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
  replaces: fromBoth("hidden", oldLines),
});

export const settingHiddenExtensions = setting({
  id: "split.hidden-extensions", feature: "split.hidden-extensions-and-sort", agent: "may",
  type: list(text(40), 50), normal: [], for: "person", level: "advanced",
  at: "files/file-list-more", order: 10,
  name: { zh: "隐藏的文件后缀", en: "Hidden file extensions" },
  what: { zh: "在文件列表中隐藏这些后缀的文件。文件本身保留，仍可通过搜索和链接打开。", en: "Hides files with these extensions from the file list. The files stay, and search and links still open them." },
  says: {
    none: { zh: "文件列表{显示所有类型的文件}。", en: "The file list {shows files of every type}." },
    one: { zh: "文件列表{不显示 <first> 文件}。", en: "The file list {leaves out <first> files}." },
    some: { zh: "文件列表{不显示 <first> 等 <n> 种文件}。", en: "The file list {leaves out <first> and <more|other type|other types>}." },
  },
  words: [
    { zh: "后缀 扩展名 隐藏文件 JSON 白板", en: "extension file type hide json canvas clutter" },
    { zh: "文件列表里杂文件太多", en: "too many non-markdown files in explorer" },
  ],
  replaces: fromBoth("hiddenExtensions", old => {
    const lines = oldLines(old);
    if (!lines) return undefined;
    const valid = lines.map(v => v.replace(/^\.+/, "").toLowerCase()).filter(v => /^[a-z0-9][a-z0-9._+-]*$/.test(v));
    return [...new Set(valid.map(v => `.${v}`))];
  }),
});

export const settingHiddenSection = setting({
  id: "split.hidden-section", feature: "split.hidden-items", agent: "may",
  type: one({ agent: { zh: "Agent 分区", en: "Agent section" }, human: { zh: "人工分区", en: "Human section" } }), normal: "agent",
  for: "device", level: "advanced",
  when: { device: "computer" },
  at: "files/file-list-more", order: 30,
  name: { zh: "隐藏项归属分区", en: "File section for hidden items" },
  what: { zh: "设置以点开头的文件归入哪个分区。这类文件通常由程序写入，默认归入 Agent 分区。", en: "Sets the section for files whose name begins with a dot. Programs write most of them, so they belong to the Agent section by default." },
  says: {
    agent: { zh: "在这台设备上，以点开头的文件归入 {Agent 分区}。", en: "On this device, files that start with a dot go to the {Agent section}." },
    human: { zh: "在这台设备上，以点开头的文件归入{人工分区}。", en: "On this device, files that start with a dot go to the {Human section}." },
  },
  words: [
    { zh: "隐藏项 分区 归属 Agent 人工", en: "hidden section dot files agent human placement" },
    { zh: "隐藏文件跑到人工区了", en: "hidden files appear in human section" },
  ],
  replaces: fromBoth("hiddenSection", old => old === "agent" || old === "human" ? old : "agent"),
});

export const settingKeepHistory = setting({
  id: "split.keep-history", feature: "split.section-history", agent: "may",
  type: flag(), normal: true, for: "device", level: "advanced",
  at: "files/file-list-more", order: 70,
  name: { zh: "分区修改记录", en: "Keep file section edit history" },
  what: { zh: "记录对文件分区的每次修改，以便撤销。记录只保存在这台设备上。", en: "Records each change to file sections so that it can be undone. The record stays on this device." },
  says: {
    on: { zh: "文件换分区时，这台设备{留下记录}，可以撤销。", en: "When a file changes its section, this device {keeps a record}, so it can be undone." },
    off: { zh: "文件换分区时，这台设备{不留记录}，不能撤销。", en: "When a file changes its section, this device {keeps no record}, so it can't be undone." },
  },
  words: [
    { zh: "历史 撤销 移动记录 分区记录", en: "history undo section moves restore log" },
    { zh: "刚才把文件移错区了怎么撤销", en: "undo moving a file to another section" },
  ],
  replaces: fromBoth("history", oldFlag),
});

export const settingLayout = setting({
  id: "split.layout", feature: "split.three-panes", agent: "may",
  type: layoutType, normal: "panes", for: "device", level: "main",
  at: "files/file-list", order: 10,
  name: { zh: "文件列表的样式", en: "How files are listed" },
  what: { zh: "分栏把常用文件夹、自己的文件和 Agent 的文件分开列出，文件本身不移动。", en: "Panes list pinned folders, your files and the agents' files separately, without moving any file." },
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
    ...fromBoth("layout", old => old === "lists" ? "lists" : old === "panes" || old === "switch" ? "panes" : undefined),
    ...fromBoth("splitActive", old => typeof old === "boolean" ? old ? "panes" : "single" : undefined),
  ],
});

export const settingSectionProperty = setting({
  id: "split.section-property", feature: "split.section-rules", agent: "may",
  type: text(60), normal: "workspace", for: "team", level: "advanced",
  at: "files/file-list-more", order: 40,
  name: { zh: "分区识别属性名", en: "File section property name" },
  what: { zh: "Orbit 从笔记的这个属性读取它所在的分区。改用其他名称后，不再读取原来的属性。", en: "Orbit reads the section of a note from this property. After a change of the name, the former property is no longer read." },
  says: {
    none: { zh: "分区{不看笔记的属性}。", en: "File sections {don't follow any note property}." },
    some: { zh: "笔记放在哪个分区，也看它的属性 {<text>}。", en: "The section of a note also follows its property {<text>}." },
  },
  words: [
    { zh: "属性 字段 工作空间 分区标记", en: "property field workspace section tag metadata" },
    { zh: "改了属性没分到对应区", en: "note property does not move file to section" },
  ],
  replaces: fromBoth("property", old => typeof old === "string" && old.trim() && !["__proto__", "constructor", "prototype"].includes(old.trim().toLowerCase()) ? old.trim() : "workspace"),
});

export const settingShowHidden = setting({
  id: "split.show-hidden", feature: "split.hidden-items", agent: "may",
  type: flag(), normal: false, for: "device", level: "advanced",
  when: { device: "computer" },
  at: "files/file-list-more", order: 20,
  name: { zh: "显示点开头隐藏项", en: "Show dot-prefixed items" },
  what: { zh: "在文件列表中显示以点开头的文件和文件夹，例如 .claude 文件夹中的说明和记录。", en: "Shows files and folders whose name begins with a dot, such as the instructions and records in the folder .claude." },
  says: {
    on: { zh: "这台设备的文件列表{显示}以点开头的文件和文件夹。", en: "On this device, the file list {shows} files and folders that start with a dot." },
    off: { zh: "这台设备的文件列表{不显示}以点开头的文件和文件夹。", en: "On this device, the file list {hides} files and folders that start with a dot." },
  },
  words: [
    { zh: "隐藏文件 点文件 看不见", en: "hidden files dotfiles dot folders invisible" },
    { zh: "看不到点开头的文件夹", en: "cannot see hidden dot folders" },
  ],
  replaces: fromBoth("showHidden", oldFlag),
});

export const settingShowRecords = setting({
  id: "split.show-records", feature: "split.hidden-items", agent: "may",
  type: flag(), normal: false, for: "device", level: "advanced",
  at: "files/file-list-more", order: 25,
  name: { zh: "显示 Orbit 记录文件夹", en: "Show Orbit's folder of records" },
  what: { zh: "任务、评论、决策和设置保存在 Orbit-Ob 文件夹中，由 Orbit 读写，请勿手动修改。", en: "Tasks, comments, decisions and settings are kept in the folder Orbit-Ob. Orbit reads and writes them; please don't change them by hand." },
  says: {
    on: { zh: "这台设备的文件列表{显示} Orbit 的记录文件夹。", en: "On this device, the file list {shows} Orbit's folder of records." },
    off: { zh: "这台设备的文件列表{不显示} Orbit 的记录文件夹。", en: "On this device, the file list {hides} Orbit's folder of records." },
  },
  words: [
    { zh: "记录文件夹 Orbit 隐藏 显示 文件列表", en: "records folder Orbit-Ob hide show file list" },
    { zh: "文件列表里出现 Orbit 记录文件夹", en: "Orbit-Ob folder shows in file list" },
  ],
});

export const dialogHistory = dialog({
  id: "split.history-dialog", feature: "split.section-history",
  name: { zh: "分区操作历史", en: "File section history" },
  icon: "history", size: "large",
});

export const KIND_ICONS: Readonly<Record<AgentItemKind, string>> = { record: "scroll-text", audit: "bot-message-square" };
const kindMenu = (id: string, kind: string, order: number, icon: string, zh: string, en: string) => way("menu", markKind, {
  id, at: ["file", "folder", "files-multi"], group: "change", menuGroup: 4, order, icon, name: { zh, en },
  input: { kind, marked: true },
});

export const menuNewFolder = way("menu", createInPane, {
  id: "split.menu-new-folder",
  at: "folder", group: "change", order: 31, icon: "folder-plus",
  name: { zh: "在此新建文件夹", en: "New folder here" },
  input: { kind: "folder" },
});

export const menuNewNote = way("menu", createInPane, {
  id: "split.menu-new-note",
  at: "folder", group: "change", order: 30, icon: "square-pen",
  name: { zh: "在此新建笔记", en: "New note here" },
  input: { kind: "note" },
});

const visibilityMenu = (kind: AgentItemKind, visible: boolean) => {
  const logs = kind === "record";
  return way("menu", toggleKindVisibility, {
    id: `split.menu-${visible ? "show" : "hide"}-${logs ? "logs" : "agent-notes"}`,
    at: "folder", group: "open", menuGroup: 1, order: logs ? 22 : 23, icon: KIND_ICONS[kind],
    name: {
      zh: `在此${visible ? "显示" : "收起"} Agent ${logs ? "日志" : "笔记"}`,
      en: `${visible ? "Show" : "Hide"} Agent ${logs ? "logs" : "notes"} here`,
    },
    input: { kind, visible },
  });
};

export const menuSwitchAgent = way("menu", switchSection, {
  id: "split.menu-switch-agent",
  at: ["file", "folder", "files-multi"], group: "change", menuGroup: 4, order: 42, icon: "bot",
  name: { zh: "切换到 Agent 分区", en: "Switch to Agent file section" },
  input: { section: "agent" },
});

export const menuSwitchHuman = way("menu", switchSection, {
  id: "split.menu-switch-human",
  at: ["file", "folder", "files-multi"], group: "change", menuGroup: 4, order: 43, icon: "user",
  name: { zh: "切换到人工分区", en: "Switch to Human file section" },
  input: { section: "human" },
});

const replaces = (name: string) => ["team", "personal"].map(line => `${line}/orbit-split-explorer/command/${name}`);

export interface ListPlace { readonly folder: string | null; readonly at: "row" | "room" | "icon" }
export type Dragged =
  | { readonly from: "here"; readonly paths: readonly string[] }
  | { readonly from: "outside"; readonly names: readonly string[] };
export interface DropAnswer { readonly takes: boolean; readonly says: Words }
export interface ListRow { readonly path: string; readonly folder: boolean; readonly name: string }
export interface ListHears {
  over?(pane: PaneId, place: ListPlace, what: Dragged): DropAnswer | null;
  drop?(pane: PaneId, place: ListPlace, what: Dragged): void;
  paste?(pane: PaneId, place: ListPlace, what: { readonly paths: readonly string[]; readonly cut: boolean }): Promise<readonly string[]>;
  order?(rows: readonly ListRow[]): readonly ListRow[];
  sorted?(): void;
}
export interface ListHost {
  watchReveal(route: (path: string) => Promise<boolean>): () => void;
  watchMount?(ready: () => void): () => void;
  select(pane: PaneId, paths: readonly string[]): void;
  unfold(pane: PaneId, folder: string, open: boolean): void;
}
export const listHost = service<ListHost>("split.list-host", {
  zh: "Obsidian 的文件列表现在不可用。",
  en: "Obsidian's file list isn't available now.",
});

export const revealFile = operation({
  id: "split.reveal", feature: "split.reveal-in-pane", does: "reach", stays: "here", agent: "may",
  name: { zh: "在文件列表中显示", en: "Show in the file list" },
  what: {
    zh: "在文件所属的栏中找到它：展开这一栏，切换到它的文件夹，必要时显示收起的 Agent 日志或笔记。",
    en: "Finds a file in the pane that holds it: unfolds the pane, switches to its folder and, if need be, shows Agent logs or Agent notes that were folded away.",
  },
  input: shape({ path: pathText }),
  output: shape({ pane: orNull(paneIdText), why: orNull(one({
    hidden: { zh: "它是隐藏文件，列表现在不显示这类文件。", en: "It is a hidden file, and the list doesn't show those now." },
    records: { zh: "记录文件夹已隐藏，列表现在不显示它。", en: "The records folder is hidden, so the list doesn't show it now." },
    extension: { zh: "列表设为不显示这种文件。", en: "The list is set to leave out files of this type." },
    missing: { zh: "找不到这个文件。", en: "There is no such file." },
  })) }),
  says: (_, lang) => lang === "zh" ? "在文件列表中显示" : "Show in the file list",
  example: { input: { path: "Notes/Plan.md" } },
});

export const settingNewestFirst = setting({
  id: "split.newest-first", feature: "split.hidden-extensions-and-sort", agent: "may",
  type: flag(), normal: true, for: "person", level: "main",
  at: "files/file-list", order: 30,
  name: { zh: "日期倒序", en: "Newest dates first" },
  what: { zh: "名称以日期开头的文件和文件夹（例如 2026-12-29）按最新的在前排列，其他条目的顺序不变。", en: "Files and folders whose name begins with a date, such as 2026-12-29, are listed newest first. All others keep their order." },
  says: {
    on: { zh: "名称以日期开头的文件，{最新的排在前面}。", en: "Files whose name begins with a date are listed {newest first}." },
    off: { zh: "名称以日期开头的文件，{和其他文件一样排序}。", en: "Files whose name begins with a date are {sorted like all others}." },
  },
  words: [
    { zh: "日期 排序 倒序 最新 日记 周报", en: "date order newest first sort daily weekly notes" },
    { zh: "最新的日记总在列表最下面", en: "latest daily note is at the bottom of the list" },
  ],
  replaces: fromBoth("newestFirst", oldFlag),
});

export const settingMemberFolders = setting({
  id: "split.member-folders", feature: "split.member-folders", agent: "may",
  type: flag(), normal: true, for: "person", level: "advanced", when: { workspace: "team" },
  at: "files/file-list-more", order: 5,
  name: { zh: "展开自己的成员文件夹", en: "Expand your own member folder" },
  what: { zh: "打开文件列表时展开你自己的成员文件夹，并收起其他成员的。文件夹属于谁，在“成员”设置中指定。", en: "When the file list opens, your own member folder is expanded and those of the others are collapsed. Which folder belongs to whom is set under Members." },
  says: {
    on: { zh: "文件列表打开时，{展开你的成员文件夹，收起其他成员的}。", en: "When the file list opens, {your member folder is expanded and those of the others are collapsed}." },
    off: { zh: "文件列表打开时，{成员文件夹保持原样}。", en: "When the file list opens, {member folders stay as they were}." },
  },
  words: [
    { zh: "成员 文件夹 自动展开 我的文件夹", en: "member folder expand mine automatically" },
    { zh: "每次都要自己找到我的文件夹", en: "have to look for my own folder every time" },
  ],
});

export const dialogMoveTo = dialog({
  id: "split.move-to", feature: "split.move-to-folder",
  name: { zh: "移动到文件夹", en: "Move to a folder" }, icon: "folder-input", size: "small",
  main: moveFiles, input: shape({ paths: list(pathText, 10_000) }),
});

export const setSort = operation({
  id: "split.set-sort", feature: "split.pane-options", does: "write", agent: "may", silent: true,
  name: { zh: "更改一栏的排序", en: "Sort a pane" },
  what: {
    zh: "更改一栏在这台设备上的排序方式，其他栏不变。不写排序方式时，跟随 Obsidian 文件列表的排序；不写栏时，对所有栏生效。",
    en: "Changes how one pane is sorted on this device; the others stay as they are. Without an order it is sorted like Obsidian's file list; without a pane this holds for all panes.",
  },
  input: shape({ pane: maybe(paneIdText), order: maybe(sortOrderType) }),
  output: shape({ sorted: list(paneIdText, 32) }),
  writes: [writes(deviceState, { create: true, fields: ["sortOrder"] })],
});

export const expandAll = operation({
  id: "split.expand-all", feature: "split.pane-options", does: "reach", stays: "here", agent: "may",
  name: { zh: "展开或收起一栏的所有文件夹", en: "Expand or collapse all folders of a pane" },
  what: { zh: "展开或收起一栏里的所有文件夹。文件很多时分批展开，期间仍可滚动和点击。", en: "Expands or collapses all folders in a pane. A large vault is expanded in parts, so that the list goes on answering." },
  input: shape({ pane: paneIdText, open: flag({ zh: "展开还是收起", en: "Whether to expand them" }) }),
  output: shape({ folders: whole(0, 500_000) }),
  says: ({ open }, lang) => lang === "zh" ? `${open ? "展开" : "收起"}一栏的所有文件夹` : `${open ? "Expand" : "Collapse"} all folders of a pane`,
});

export function newItemPath(folder: string, kind: "note" | "folder", name?: string, number?: number) {
  const label = name?.trim() || "Untitled";
  return (folder ? folder + "/" : "") + label + (number ? " " + number : "") + (kind === "note" && !label.includes(".") ? ".md" : "");
}

export interface FileTouch { readonly does: "move" | "copy" | "create"; readonly path: string; readonly into: string }
export function touchesOf(asked: { readonly operation: Operation; readonly input: unknown }): readonly FileTouch[] {
  if (!asked.input) return [];
  if (asked.operation === createInPane) {
    const { folder, kind, name } = asked.input as Of<typeof createInPane.input>;
    return folder === undefined ? [] : [{ does: "create", path: newItemPath(folder, kind, name), into: folder }];
  }
  const does = asked.operation === moveFiles ? "move" : asked.operation === copyFiles ? "copy" : null;
  if (!does) return [];
  const { paths, into } = asked.input as Of<typeof moveFiles.input>;
  return paths.map(path => ({ does, path, into }));
}

const fileChanges = <I>(operation: Operation<I>) => touching(operation, input =>
  touchesOf({ operation, input }).flatMap<Touch>(({ does, path, into }) => {
    if (does === "create") return [{ does, path }];
    if (does === "copy") return [{ does, path, into }];
    return [{ does: "edit", path }, { does, path, into }];
  }));

export const dialogPaneManager = dialog({
  id: "split.pane-manager", feature: "split.manage-panes",
  name: { zh: "管理分栏", en: "Manage panes" },
  icon: "layout-panel-top", size: "medium",
});

export const splitStatusPart = settingsPart({
  id: "split.status-summary", feature: "split.sections",
  name: { zh: "分栏视图状态", en: "Split view status" },
  icon: "folder-tree",
  at: "files/file-list", order: 20,
});

export const splitHistoryPart = settingsPart({
  id: "split.history", feature: "split.section-history",
  name: dialogHistory.name, icon: dialogHistory.icon,
  at: "files/file-list-more", order: 75,
});

const legacyTab = (pane: "agent" | "middle") => view({
  id: `split.previous-${pane}`, type: `split-explorer-${pane}`, feature: "split.three-panes", keepLayout: true,
  name: pane === "agent" ? { zh: "Agent 栏", en: "Agent pane" } : { zh: "中栏", en: "Middle pane" },
  icon: pane === "agent" ? "bot" : "folder-tree", place: "side",
  replaces: ["personal", "team"].map(line => `${line}/orbit-split-explorer/view/split-explorer-${pane}`),
});

export const splitModule = contract({
  id: "split",
  alarms: true,
  name: { zh: "分栏视图", en: "Split view" },
  what: { zh: "把文件分栏列出，人和 Agent 的分开。", en: "Lists vault files in collapsible panes separated into Human and Agent sections without moving files on disk." },
  collections: [deviceRules, deviceState, moves, panes, places, snapshots, vaultRules],
  operations: {
    applyLocalRules, continueMove, copyFiles, createInPane, createSnapshot, expandAll, followPaths, importRules, inspectPath,
    keepMove, keepPrevious, listHistory, listPanes, markKind, moveFiles,
    moveDeviceRulesToVault, openAgent, openFiles, openFolderPicker, openHistory, openReason, restoreSnapshot, restoreStep, revealFile, scopePane,
    setSort, status, switchSection, takeOver, toggleKindVisibility, togglePane, toggleUnified, undoDeviceChange, undoLast, undoLastChange, undoMove,
    updatePane, updateRules,
  },
  events: [panesChanged, placeChanged, rulesChanged],
  signals: [splitChangedSignal],
  settings: [
    settingDefaultMoveScope, settingDeviceRules, settingHiddenExceptions, settingHiddenExtensions, settingHiddenSection,
    settingKeepHistory, settingLayout, settingMemberFolders, settingNewestFirst, settingSectionProperty, settingShowHidden, settingShowRecords,
  ],
  properties: [workspaceProperty],
  gives: [
    fileChanges(copyFiles),
    fileChanges(createInPane),
    command(createSnapshot, { replaces: replaces("save-split") }),
    splitHistoryPart,
    dialogHistory,
    visibilityMenu("audit", false), visibilityMenu("record", false),
    kindMenu("split.menu-inherit", "inherit", 48, "list-restart", "恢复按规则标记", "Use inherited kind"),
    way("menu", openReason, {
      id: "split.menu-inspect", at: ["file", "folder"], group: "open", menuGroup: 1, order: 24,
      icon: "circle-help", name: whySection,
    }),
    kindMenu("split.menu-mark-agent-note", "audit", 46, KIND_ICONS.audit, "设为 Agent 笔记", "Mark as Agent note"),
    kindMenu("split.menu-mark-log", "record", 45, KIND_ICONS.record, "设为 Agent 日志", "Mark as Agent log"),
    way("menu", openFolderPicker, {
      id: "split.menu-move-to", at: ["file", "folder", "files-multi"], group: "change", order: 40, icon: "folder-input", direct: true, menuOrder: 50,
      name: { zh: "移动到文件夹…", en: "Move to a folder…" },
    }),
    menuNewFolder,
    menuNewNote,
    kindMenu("split.menu-ordinary", "ordinary", 47, "file", "取消标记，设为普通项目", "Clear mark and make ordinary"),
    visibilityMenu("audit", true), visibilityMenu("record", true),
    menuSwitchAgent,
    menuSwitchHuman,
    fileChanges(moveFiles),
    dialogMoveTo,
    command(switchSection, {
      id: "split.move-to-agent", name: { zh: "把这个文件换到 Agent 分区", en: "Put this file into the Agent file section" },
      input: { section: "agent" }, needs: "note", replaces: replaces("move-to-agent"),
    }),
    command(switchSection, {
      id: "split.move-to-human", name: { zh: "把这个文件换到人工分区", en: "Put this file into the Human file section" },
      input: { section: "human" }, needs: "note", replaces: replaces("move-to-human"),
    }),
    command(openAgent, { replaces: replaces("show-agent-section") }),
    command(openFolderPicker, { needs: "note", replaces: replaces("move-to-folder") }),
    command(openHistory, { replaces: replaces("show-history") }),
    dialogPaneManager,
    legacyTab("agent"), legacyTab("middle"),
    splitStatusPart,
    give(deviceTakers, { id: takeOver.id, feature: takeOver.feature, data: { name: takeOver.name, take: takeOver } }),
    command(togglePane, {
      id: "split.toggle-agent", name: { zh: "收起或展开 Agent 栏", en: "Collapse or expand the Agent pane" },
      input: { pane: "agent" }, replaces: replaces("toggle-section-agent"),
    }),
    command(toggleKindVisibility, {
      id: "split.toggle-agent-notes", name: { zh: "显示或收起 Agent 笔记", en: "Show or hide Agent notes" },
      input: { kind: "audit" }, replaces: replaces("show-audits"),
    }),
    command(toggleKindVisibility, {
      id: "split.toggle-logs", name: { zh: "显示或收起 Agent 日志", en: "Show or hide Agent logs" },
      input: { kind: "record" }, replaces: replaces("show-records"),
    }),
    command(togglePane, {
      id: "split.toggle-middle", name: { zh: "收起或展开中栏", en: "Collapse or expand the middle pane" },
      input: { pane: "middle" }, replaces: replaces("toggle-section-middle"),
    }),
    command(toggleUnified, { replaces: replaces("toggle-unified-view") }),
    command(togglePane, {
      id: "split.toggle-upper", name: { zh: "收起或展开上栏", en: "Collapse or expand the upper pane" },
      input: { pane: "upper" }, replaces: replaces("toggle-section-upper"),
    }),
    command(undoLast, { id: "split.undo-last-change", input: {}, name: { zh: "撤销文件列表中的上次操作", en: "Undo the last action in Files" }, replaces: replaces("undo-last-change") }),
  ],
});
