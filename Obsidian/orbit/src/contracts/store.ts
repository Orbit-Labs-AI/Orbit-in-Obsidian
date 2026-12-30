import {
  orbitFolder, orbitRoot,
  contract,
  dialog,
  flag,
  give,
  kernelErase,
  list,
  maybe,
  one,
  operation,
  orNull,
  service,
  settingsPart,
  shape,
  signal,
  text,
  whole,
  type Health,
  type Name,
  type Of,
  type Words,
} from "../kernel/index.ts";
import {
  cancelErase,
  eraseCopies,
  eraseDependents,
  eraseMenu,
  eraseNow,
  eraseStatus,
  eraseStatusChanged,
  erased,
  openErase,
  pendingErases,
  previewErase,
  scheduleErase,
} from "./erase.ts";
import { stateSources } from "./logs.ts";

export interface StoreLogStats {
  readonly files: number;
  readonly totalBytes: number;
  readonly largestBytes: number;
  readonly limitBytes: number;
  readonly carrierKind: "git" | "obsidian-sync" | "folder" | "none";
  readonly tooMany?: number;
}

export interface StoreCollectionInfo {
  readonly id: string;
  readonly name: Words;
  readonly feature: string;
  readonly owner: string;
  readonly place: "space" | "device";
  readonly most: number | null;
  readonly ownerState: string;
  readonly ownerFailure?: string;
}

export interface StoreInspection {
  health(): Promise<Health>;
  logStats(): StoreLogStats;
  collections(): readonly StoreCollectionInfo[];
  legacyFolders(): Promise<readonly string[]>;
  readReadme(): Promise<string | undefined>;
  writeReadme(text: string): Promise<void>;
}

const wordsType = shape({
  zh: text(1000),
  en: text(1000),
});

const asideWhy = one({
  cut: { zh: "记录被截断", en: "Truncated record" },
  altered: { zh: "记录已损坏", en: "Altered record" },
  "not-ours": { zh: "非 Orbit 文件", en: "Unrecognized file" },
  newer: { zh: "新版格式", en: "Newer format" },
  malformed: { zh: "格式无效", en: "Malformed record" },
  "not-allowed": { zh: "无法确认归属", en: "Ownership unconfirmed" },
}, { zh: "原因", en: "Reason" });

const asideEntry = shape({
  path: text(500),
  line: maybe(whole(1, 10_000_000)),
  why: asideWhy,
  summary: wordsType,
  action: wordsType,
});

const missingEntry = shape({
  act: text(200),
  device: orNull(text(200)),
  waiting: whole(0, 10_000_000),
  since: text(100),
  summary: wordsType,
  action: wordsType,
});

const heldEntry = shape({
  path: text(500),
  why: text(200),
  summary: wordsType,
  action: wordsType,
});

const capacityLevel = one({
  ok: { zh: "正常", en: "Normal" },
  warning: { zh: "接近上限", en: "Approaching limit" },
  limit: { zh: "达到上限", en: "Limit reached" },
}, { zh: "容量状态", en: "Capacity level" });

const carrierKind = one({
  git: { zh: "Git", en: "Git" },
  "obsidian-sync": { zh: "Obsidian Sync", en: "Obsidian Sync" },
  folder: { zh: "同步文件夹", en: "Sync folder" },
  none: { zh: "仅这台设备", en: "This device only" },
}, { zh: "同步方式", en: "Sync carrier" });

const capacityReport = shape({
  files: whole(0, 10_000_000),
  totalBytes: whole(0, Number.MAX_SAFE_INTEGER),
  largestBytes: whole(0, Number.MAX_SAFE_INTEGER),
  limitBytes: whole(1, Number.MAX_SAFE_INTEGER),
  utilizationPercent: whole(0, 100),
  level: capacityLevel,
  carrierKind,
  summary: wordsType,
  closingAllowed: flag(),
});

const collectionEntry = shape({
  id: text(200),
  name: wordsType,
  feature: text(200),
  owner: text(100),
  place: one(["space", "device"]),
  most: orNull(whole(1, 10_000_000)),
  ownerState: text(60),
  ownerFailure: maybe(text(500)),
});

const readinessSummary = shape({
  total: whole(0, 10_000),
  ready: whole(0, 10_000),
  unopened: whole(0, 10_000),
  items: list(collectionEntry, 500),
});

export const storeStatusOutput = shape({
  aside: list(asideEntry, 500),
  missing: list(missingEntry, 500),
  held: list(heldEntry, 500),
  unwritten: whole(0, 10_000_000),
  tooMany: whole(0, 10_000_000),
  capacity: capacityReport,
  unopenedCollections: list(collectionEntry, 500),
  healthy: flag(),
  summary: wordsType,
});

export type StoreStatusReport = Of<typeof storeStatusOutput>;

export const storeCatalogOutput = shape({
  collections: list(collectionEntry, 500),
});

export type StoreCatalogReport = Of<typeof storeCatalogOutput>;

export const storeLayoutOutput = shape({
  folder: text(100),
  layout: text(100),
  workspace: one(["solo", "team"]),
  legacyFolders: list(text(200), 50),
  readiness: readinessSummary,
  catalog: list(collectionEntry, 500),
});

export type StoreLayoutReport = Of<typeof storeLayoutOutput>;

export const storeReadmeOutput = shape({
  path: text(200),
  created: flag(),
});

export type StoreReadmeResult = Of<typeof storeReadmeOutput>;

export const storeInspection = service<StoreInspection>(
  "store.inspection",
  {
    zh: "这台设备无法读取存储诊断信息。",
    en: "This device cannot inspect the store right now.",
  },
  ["store"],
);

export const storeStatus = operation({
  id: "store.status",
  feature: "store.held-records",
  does: "read",
  agent: "may",
  uses: [storeInspection],
  name: { zh: "查看存储状态", en: "Inspect store status" },
  what: {
    zh: "查看暂不可读记录、等待中的修改、暂无法同步的文件、容量预警与未就绪记录集。",
    en: "Inspect held records, waiting causal gaps, carrier-blocked files, capacity warnings and collection readiness.",
  },
  input: shape({}),
  output: storeStatusOutput,
  example: { input: {} },
  replaces: [
    "team/orbit-identity/operation/store.status",
    "team/orbit-identity/operation/journal.held",
    "team/orbit-identity/operation/journal.capacity",
  ],
});

export const storeCatalog = operation({
  id: "store.catalog",
  feature: "store.catalog",
  does: "read",
  agent: "may",
  uses: [storeInspection],
  name: { zh: "查看存储记录集目录", en: "List store collection catalog" },
  what: {
    zh: "列出所有已声明的存储记录集、所属功能、存放位置与保留规则。",
    en: "List every declared record collection, its owning module, storage location and retention rules.",
  },
  input: shape({}),
  output: storeCatalogOutput,
  example: { input: {} },
  replaces: ["team/orbit-identity/operation/store.catalog"],
});

export const storeLayout = operation({
  id: "store.layout",
  feature: "store.layout-status",
  does: "read",
  agent: "may",
  uses: [storeInspection],
  name: { zh: "查看存储布局状态", en: "Inspect store layout status" },
  what: {
    zh: "报告当前存储文件夹、统一布局版本、旧版遗留目录与记录集就绪状态。",
    en: "Report the active store folder, unified layout version, detected legacy folders and collection readiness.",
  },
  input: shape({}),
  output: storeLayoutOutput,
  example: { input: {} },
});

export const ensureStoreReadme = operation({
  id: "store.ensure-readme",
  feature: "store.readme",
  does: "reach", stays: "here",
  agent: "may",
  uses: [storeInspection],
  name: { zh: "生成存储文件夹说明", en: "Create store folder guide" },
  what: {
    zh: `在 ${orbitRoot} 文件夹中创建说明笔记，避免手动误改原始记录文件。`,
    en: `Create an explanatory guide note in ${orbitFolder} without overwriting an existing README.`,
  },
  says: (_, language) => language === "zh" ? `生成 ${orbitRoot} 文件夹说明` : `Create the ${orbitRoot} folder guide`,
  input: shape({}),
  output: storeReadmeOutput,
  example: { input: {} },
});

const storeTitle: Name = { zh: "存储与记录", en: "Store and records" };

export const storeDiagnostics = dialog({
  id: "store.diagnostics",
  name: storeTitle,
  icon: "hard-drive",
  feature: "store.held-records",
  size: "medium",
});

export const storeStatePart = settingsPart({
  id: "store.state",
  feature: "store.held-records",
  name: storeTitle,
  icon: "hard-drive",
});

export const storeHealthChanged = signal<null>({
  id: "store.health-changed",
  feature: "store.held-records",
  name: { zh: "存储状态有变化", en: "The store's health changed" },
});

export const storeModule = contract({
  id: "store",
  alarms: true,
  uses: [kernelErase],
  collections: [pendingErases],
  signals: [eraseStatusChanged, erased, storeHealthChanged],
  points: [eraseCopies, eraseDependents],
  name: storeTitle,
  what: {
    zh: "查看存储健康、容量、布局与记录集目录，维护存储说明笔记，并支持彻底抹除私密记录和获准抹除的共享任务与评论。",
    en: "Inspect store health, capacity, layout and collection catalog, maintain the store guide note, and permanently erase private records and authorized shared tasks and comments.",
  },
  operations: {
    cancelErase,
    catalog: storeCatalog,
    ensureReadme: ensureStoreReadme,
    eraseNow,
    previewErase,
    eraseStatus,
    layout: storeLayout,
    openErase,
    scheduleErase,
    status: storeStatus,
  },
  gives: [
    storeDiagnostics,
    eraseMenu,
    storeStatePart,
    give(stateSources, { id: "store.state-source", feature: "store.held-records", data: { changes: [storeHealthChanged] } }),
  ],
});
