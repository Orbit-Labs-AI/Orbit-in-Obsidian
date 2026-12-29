import {
  checked, contract, deviceSettings, flag, give, list, maybe, moment, one, operation, orNull, point, service, setting, settings, shape, signal, text,
  Refusal, updateSettings, whole, type Name, type Of,
} from "../kernel/index.ts";

export type Moving = Readonly<{
  path: string; gone: boolean; ignored: boolean | null; tracked: boolean;
  version?: string; device?: string | null; byOrbit?: true; created?: true; earlier?: true;
  previous?: string; from?: string;
  before?: () => Promise<string | null>; after?: () => Promise<string | null>;
}>;
export type PrivacyRules = Readonly<{ folder: string | null; additional?: readonly string[]; ignored: boolean | null }>;

export const portable = (part: string) => !!part && !/[\\/:*?"<>|\u0000-\u001f]|[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part);
export const validFolder = (name: unknown): name is string => typeof name === "string" && name.length <= 200
  && (!name || name.trim() === name && !name.startsWith(".") && portable(name));
export const ambiguousPart = (part: string) => !part || /^\.|[:\p{Cc}]|[.\s]$/u.test(part);
const folded = (name: string) => name.trim().replace(/[. ]+$/, "").normalize("NFC").toLowerCase();

export const vaultParts = (path: string) => path.split(/[\\/]/);

export function pathPrivacy(path: string, { folder, additional = [], ignored }: PrivacyRules): "private" | "unknown" | "shared" {
  const parts = vaultParts(path);
  if (ignored || parts.slice(0, -1).some(part => {
    const name = folded(part);
    return name === "私有" || name === "私人" || name === "private" ||
      (folder && name === folded(folder)) || additional.some(other => other && name === folded(other));
  })) return "private";
  if (!validFolder(folder) || !additional.every(validFolder) || ignored !== false || parts.some(ambiguousPart)) return "unknown";
  return "shared";
}

export function oldFolder(value: unknown) {
  if (typeof value !== "string") return;
  const name = value.replace(/\/$/, "");
  return (name || !value) && validFolder(name) ? name : undefined;
}

export function privateFolderFromProtection(source: string): string | null {
  let rules: Record<string, unknown>;
  try { rules = JSON.parse(source); } catch { return null; }
  if (rules?.schema !== 1) return null;
  for (const field of ["paths", "allow"]) {
    const paths = rules[field];
    if (paths !== undefined && (!Array.isArray(paths) || paths.length > 200 || paths.some(p =>
      typeof p !== "string" || p.length > 200 || /[\\\u0000-\u001f]/.test(p) ||
      p.replace(/\/$/, "").split("/").some(part => !part || part === "." || part === "..")))) return null;
  }
  for (const key of ["topLevel", "gitHook"]) if (key in rules && typeof rules[key] !== "boolean") return null;
  return oldFolder("privateFolder" in rules ? rules.privateFolder : "") ?? null;
}

const invalid = { zh: "请只填一个文件夹名，不要填路径或隐藏文件夹。", en: "Enter a single folder name, not a path or a hidden folder." };
export const privateFolder = setting({
  id: "guard.private-folder", feature: "guard.private-folder", for: "team", normal: null,
  type: checked(orNull(text(201)).json, raw => {
    if (raw === null) return null;
    const name = oldFolder(raw);
    if (name === undefined) throw new Refusal("invalid", invalid);
    return name;
  }, invalid),
  replaces: [{ key: "team/orbit-sync/setting/protection.privateFolder", read: oldFolder }],
  level: "advanced", agent: "asks", at: "sync/method", order: 20, when: { workspace: "team", role: "maintainer" },
  name: { zh: "额外的私有文件夹", en: "Additional private folder" },
  what: { zh: "输入一个文件夹名，任何层级下的同名文件夹都不共享。重置会暂停团队发送。如无其他私有文件夹，请选择“没有额外的私有文件夹”。", en: "Enter one folder name. Matching folders at any depth stay private. Reset pauses team uploads. Choose “No additional private folders” if there are none." },
  says: {
    some: { zh: "名为 {<text>} 的文件夹也不共享。", en: "Folders named {<text>} also stay private." },
    none: { zh: "{没有额外的私有文件夹}。", en: "{No additional private folders}." },
    undecided: { zh: "额外的私有文件夹：{尚未决定}。", en: "Additional private folder: {not decided}." },
  },
});

export const policyChanged = signal<null>({
  id: "guard.policy-changed", feature: "guard.private-folder", name: { zh: "同步保护规则已变化", en: "Sync protection changed" },
});
export const deletionDecided = signal<null>({
  id: "guard.deletion-decided", feature: "guard.mass-deletion",
  name: { zh: "已选择如何处理删除", en: "A person decided which files to keep" },
});

export const guardReasons = {
  rights: { zh: "当前无权修改，内容已留在本机。获权后会自动同步，也可采用另一版本。", en: "You cannot edit this yet. Your work stays here and syncs when you have access. You can also take the other version." },
  private: { zh: "此文件在私有文件夹里。要共享它，请先移出该文件夹。", en: "This file is private. Move it out of the private folder to share it." },
  excluded: { zh: "Git 已忽略此文件。要共享它，请先修改忽略规则。", en: "Git ignores this file. Change the ignore rules to share it." },
  "shared-before": { zh: "这个文件以前共享过。已停止同步，请移除远端副本并检查历史记录。", en: "This file was shared before. Sync has stopped for it. Remove the remote copy and check the history." },
  unknown: { zh: "无法确定此文件是否可共享。请检查私有文件夹设置和 Git 忽略规则，再重试。", en: "Sharing is uncertain. Check the private folder and Git ignore rules, then retry." },
  many: { zh: "这批删除或回退超过限额，请核对后确认或恢复。", en: "This batch exceeds the limit for deletions or reversions. Check the files and confirm or restore." },
  unexpected: { zh: "无法确认共享记录已保留，请检查后确认删除或恢复。", en: "A shared record may be lost. Check the deletions and confirm or restore the files." },
  restore: { zh: "已保留现有版本。请完成同步以恢复缺失的副本。", en: "The surviving version is safe. Finish syncing to restore the missing copy." },
} as const satisfies Record<string, Name>;

export type GuardReason = keyof typeof guardReasons;
export type LogPieces = Readonly<{ removed: ReadonlyMap<string, string>; kept: ReadonlyMap<string, string> }>;
type Inspect = (files: readonly Moving[], signal: AbortSignal, logs?: LogPieces, scope?: "history") => Promise<ReadonlyMap<string, GuardReason>>;
export interface SentChange {
  readonly commit: string;
  readonly person: string;
  readonly at: number;
  readonly files: readonly Moving[];
}
export interface Guard {
  readonly audit?: ((commit: SentChange) => Promise<void>) | undefined;
  readonly generation: number;
  readonly limit: number;
  excluded(path: string): boolean;
  beforeWrite(path: string, previous: Uint8Array, reason: "carrier" | "takeover" | "merge"): Promise<void>;
  privacy(path: string, ignored?: boolean | null): ReturnType<typeof pathPrivacy>;
  ignoresChanged(lookup?: (path: string) => boolean | null): void;
  delivered(direction: "going" | "coming"): void;
  going: Inspect;
  coming: Inspect;
}

export const transferGuard = point<null, Guard>({
  id: "guard.transfer", feature: "guard.private-folder", eager: true,
  name: { zh: "同步前检查文件", en: "Check files before transfer" },
});

const count = whole(0, Number.MAX_SAFE_INTEGER);
const versionId = text(100, { zh: "保留版本的编号", en: "ID of the kept version" });
const version = shape({
  id: versionId, path: text(4096), bytes: count, at: moment(),
  reason: one({
    carrier: { zh: "同步", en: "Sync" }, takeover: { zh: "接管", en: "Takeover" },
    module: { zh: "编辑", en: "Edit" }, merge: { zh: "合并", en: "Merge" }, restore: { zh: "恢复", en: "Restore" },
    deletion: { zh: "删除", en: "Deletion" },
  }),
});
export type Version = Of<typeof version>;
const keptList = shape({ versions: list(version, 100), count, used: count, limit: count });
const keptCopy = shape({ info: version, offset: count, base64: text(65536), text: orNull(text(49152)) });
export interface KeptVersions {
  keep(path: string, previous: Uint8Array, reason: Version["reason"]): Promise<string | void>;
  list(offset: number): Promise<Of<typeof keptList>>;
  show(id: string, offset: number): Promise<Of<typeof keptCopy>>;
  restore(id: string, signal: AbortSignal): Promise<Version>;
}
export const keptVersions = service<KeptVersions>("host.versions", {
  zh: "这台设备的版本存储不可用，请先检查本地存储。", en: "Kept versions are unavailable. Check storage on this device.",
}, ["guard"]);
const kept = { feature: "guard.kept-versions", agent: "never", uses: [keptVersions] } as const;
export const listKept = operation({
  ...kept, id: "guard.list-versions", does: "read",
  name: { zh: "列出保留版本", en: "List kept versions" },
  what: { zh: "查看这台设备近 30 天保留的文件和已用空间，每次最多 100 个版本。", en: "List up to 100 versions kept on this device for 30 days and see how much space they use." },
  input: shape({ offset: maybe(count) }), output: keptList, example: { input: {} },
});
export const showKept = operation({
  ...kept, id: "guard.show-version", does: "read",
  name: { zh: "查看保留版本", en: "Show a kept version" },
  what: { zh: "从指定字节开始，最多读取 49152 个字节，返回原文预览和 Base64。", en: "Read up to 49152 bytes from the given offset as Base64, with a text preview when available." },
  input: shape({ id: versionId, offset: maybe(count) }), output: keptCopy,
});
export const restoreKept = operation({
  ...kept, id: "guard.restore-version", does: "reach",
  name: { zh: "恢复保留版本", en: "Restore a kept version" },
  what: { zh: "先保留当前文件，再把所选版本放回原处。", en: "Keep the current file first, then put the chosen version back at its original path." },
  input: shape({ id: versionId }), output: version,
  says: (_, language) => language === "zh" ? "恢复保留版本" : "Restore a kept version",
});

export const deletionLimit = setting({
  id: "guard.deletion-limit", feature: "guard.mass-deletion", type: whole(0, 100), normal: 100, for: "team",
  at: "sync/method", order: 30, level: "advanced", agent: "asks",
  name: { zh: "删除限额", en: "Deletion limit" },
  what: { zh: "十分钟内删除超过这个数量的文件需要确认。各项设置中以最低的限额为准。", en: "Ask before deleting more files than this in ten minutes. The lowest limit applies." },
  says: { some: { zh: "十分钟内删除超过 {<n>} 个文件需要确认。", en: "Ask before deleting more than {<n|file|files>} in ten minutes." } },
});

export const rollback = { zh: "这批更改包含回退。确认将发送更改；恢复将采用服务器现状，包括已删除的文件。", en: "This batch includes earlier versions. Confirm to send the changes, or restore the server’s current state, including deletions." };
const batch = text(160, { zh: "刚核对过的删除批次", en: "ID of the deletion batch just reviewed" });
const words = shape({ zh: text(500), en: text(500) });
const direction = one("going", "coming");
const action = one({ confirm: { zh: "确认删除", en: "Confirm deletion" }, restore: { zh: "恢复文件", en: "Restore files" } });

const heldFile = shape({
  path: text(4096), device: orNull(text(256)), direction, since: moment(), why: one(guardReasons), says: words, role: one("person", "maintainer"),
});
export type HeldFile = Of<typeof heldFile>;
export const filesHeld = signal<readonly HeldFile[]>({
  id: "guard.files-held", feature: "guard.private-folder", name: { zh: "有文件暂不同步", en: "Files held back" },
});

export const guardStatus = operation({
  id: "guard.status", feature: "guard.private-folder", does: "read", agent: "may",
  name: { zh: "查看同步保护和待确认的删除", en: "Check sync protection and pending deletions" },
  what: { zh: "查看每种同步方式能拦截什么，以及待确认的文件、时间和来源。Agent 只能按原因查看数量。", en: "See which transfers Orbit can stop, which files are waiting, since when and where the change began. Agents see counts by reason instead of file details." },
  input: shape({ offset: maybe(whole(0, Number.MAX_SAFE_INTEGER, { zh: "每个方向跳过的文件数", en: "Number of files to skip in each direction" })) }),
  output: shape({
    limit: count, git: words, obsidianSync: words, none: words, held: list(heldFile, 200),
    counts: list(shape({ why: one(guardReasons), count }), Object.keys(guardReasons).length),
    setup: orNull(shape({ says: words, operation: text(80), input: shape({ for: one("team"), set: shape({ "guard.private-folder": text(200) }) }), role: one("maintainer") })),
    waiting: list(shape({
      batch, direction, since: moment(), count, earlier: maybe(count), says: words, decided: orNull(action),
      files: list(shape({ path: text(4096), device: orNull(text(256)), record: flag(), earlier: maybe(flag()) }), 100),
    }), 2),
  }),
  example: { input: {} },
});

export const decideDeletions = operation({
  id: "guard.deletions", feature: "guard.mass-deletion", does: "reach", agent: "never",
  name: { zh: "确认删除或恢复文件", en: "Confirm deletions or restore files" },
  what: { zh: "只对刚核对过的文件版本生效。文件变化后要重新确认。", en: "Applies only to the versions you checked. If the files change, check them again." },
  input: shape({ batch, action }), output: shape({ requested: count }),
  says: ({ action: choice }, language) => action.options[choice][language],
  refuses: { stale: { zh: "待确认的删除已变化，请重新核对。", en: "The waiting deletions changed. Check them again." } },
  replaces: ["team/orbit-sync/operation/sync.deletions"],
  example: { input: { batch: "reviewed", action: "restore" } },
});

export const setupFolder = {
  says: {
    zh: "暂不发送文件，请维护者在团队设置中填写额外的私有文件夹名，或选择“没有额外的私有文件夹”。",
    en: "Sending is paused until a maintainer sets the additional private folder in team settings or chooses “No additional private folders”.",
  },
  operation: updateSettings.id, input: { for: "team", set: { "guard.private-folder": "" } }, role: "maintainer",
} as const;

export const guardModule = contract({
  id: "guard", fixed: true, name: { zh: "保护", en: "Protection" },
  what: { zh: "保护私有文件，检查意外删除。", en: "Keep files private and check unexpected deletions." },
  operations: { decideDeletions, listKept, restoreKept, showKept, guardStatus },
  reads: [settings, deviceSettings], settings: [deletionLimit, privateFolder], signals: [deletionDecided, filesHeld, policyChanged], points: [transferGuard],
  gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })],
});
