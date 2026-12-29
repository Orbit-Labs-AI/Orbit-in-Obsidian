import {
  checked, contract, deviceSettings, flag, give, list, maybe, moment, one, operation, orNull, point, setting, settings, shape, signal, text,
  Refusal, updateSettings, whole, type Name,
} from "../kernel/index.ts";

export interface Moving {
  readonly path: string;
  readonly gone: boolean;
  readonly ignored: boolean | null;
  readonly tracked: boolean;
  readonly version?: string;
  readonly device?: string | null;
  readonly byOrbit?: true;
}

export interface PrivacyRules {
  readonly folder: string | null;
  readonly additional?: readonly string[];
  readonly ignored: boolean | null;
}

export const validFolder = (name: unknown): name is string => typeof name === "string" && name.length <= 200
  && name.trim() === name && !name.startsWith(".") && !name.endsWith(".") && !/[\\/:*?"<>|\u0000-\u001f]/.test(name);
const folded = (name: string) => name.normalize("NFC").toLowerCase();

export function pathPrivacy(path: string, { folder, additional = [], ignored }: PrivacyRules): "private" | "unknown" | "shared" {
  const parts = path.replaceAll("\\", "/").split("/");
  if (ignored || parts.slice(0, -1).some(part => {
    const name = folded(part);
    return name === "私有" || name === "私人" || name === "private" ||
      (folder && name === folded(folder)) || additional.some(other => other && name === folded(other));
  })) return "private";
  if (!validFolder(folder) || !additional.every(validFolder) || ignored !== false || parts.some(part => !part || part.startsWith(".") || part.includes("\0"))) return "unknown";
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
  id: "guard.private-folder", feature: "guard.private-folder", for: "team", normal: "",
  type: checked(orNull(text(201)).json, raw => {
    if (raw === null) return null;
    const name = oldFolder(raw);
    if (name === undefined) throw new Refusal("invalid", invalid);
    return name;
  }, invalid),
  replaces: [{ key: "team/orbit-sync/setting/protection.privateFolder", read: oldFolder }],
  level: "advanced", at: "sync/method", order: 20, when: { workspace: "team", role: "maintainer" },
  name: { zh: "额外的私有文件夹", en: "Additional private folder" },
  what: { zh: "输入一个文件夹名，任何层级下的同名文件夹都不共享；默认没有额外的私有文件夹，私有、私人、private 和 Git 忽略文件仍保持私密。只有旧保护清单无法读取时才暂缓发送。", en: "Enter one folder name. Matching folders at any depth stay private. Defaults to none while 私有, 私人, private and Git-ignored files stay private; sending pauses only if an existing legacy protection file cannot be read." },
  says: {
    some: { zh: "名为 {<text>} 的文件夹也不共享。", en: "Folders named {<text>} also stay private." },
    none: { zh: "{没有额外的私有文件夹}。", en: "{No additional private folders}." },
    undecided: { zh: "旧保护清单无法读取，额外的私有文件夹{尚未确认}。", en: "The legacy protection file could not be read, so the additional private folder is {not confirmed}." },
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
  private: { zh: "在私有文件夹里，只留在这台设备上。", en: "This file is in a private folder and stays on this device." },
  excluded: { zh: "Git 的忽略规则排除了它。", en: "Git’s ignore rules exclude this file." },
  "shared-before": { zh: "这个文件以前共享过。已停止同步，请移除远端副本并检查历史记录。", en: "This file was shared before. Sync has stopped for it. Remove the remote copy and check the history." },
  unknown: { zh: "还不清楚能否共享这个文件，暂不同步。", en: "This file waits until Orbit knows it can be shared." },
  many: { zh: "这批删除触发了数量限额，请确认删除或恢复文件。", en: "This batch triggered the deletion limit. Review it and confirm or restore the files." },
  unexpected: { zh: "共享记录在 Orbit 之外被删除，请检查后确认或恢复。", en: "A shared record disappeared outside Orbit. Review the deletions and confirm or restore the files." },
  restore: { zh: "保留现有版本，等待恢复缺失的副本。", en: "The surviving version stays in place until the missing copy is restored." },
} as const satisfies Record<string, Name>;

export type GuardReason = keyof typeof guardReasons;
export interface LogPieces {
  readonly removed: ReadonlyMap<string, string>;
  readonly kept: ReadonlyMap<string, string>;
}
type Inspect = (files: readonly Moving[], signal: AbortSignal, logs?: LogPieces) => Promise<ReadonlyMap<string, GuardReason>>;
export interface Guard {
  readonly generation: number;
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
export const deletionLimit = setting({
  id: "guard.deletion-limit", feature: "guard.mass-deletion", type: whole(0, 100), normal: 100, for: "team",
  at: "sync/method", order: 30, level: "advanced",
  name: { zh: "删除限额", en: "Deletion limit" },
  what: { zh: "十分钟内删除超过这个数量的文件需要确认。各项设置中以最低的限额为准。", en: "Ask before deleting more files than this in ten minutes. The lowest limit applies." },
  says: { some: { zh: "十分钟内删除超过 {<n>} 个文件需要确认。", en: "Ask before deleting more than {<n|file|files>} in ten minutes." } },
});

const batch = text(160, { zh: "刚核对过的删除批次", en: "ID of the deletion batch just reviewed" });
const words = shape({ zh: text(500), en: text(500) });
const direction = one("going", "coming");
const action = one({ confirm: { zh: "确认删除", en: "Confirm deletion" }, restore: { zh: "恢复文件", en: "Restore files" } });

export const guardStatus = operation({
  id: "guard.status", feature: "guard.private-folder", does: "read", agent: "may",
  name: { zh: "查看同步保护和待确认的删除", en: "Check sync protection and pending deletions" },
  what: { zh: "查看每种同步方式能拦截什么，以及待确认的文件、时间和来源。", en: "See which transfers Orbit can stop, which files are waiting, since when and where the change began." },
  input: shape({ offset: maybe(whole(0, Number.MAX_SAFE_INTEGER, { zh: "每个方向跳过的文件数", en: "Number of files to skip in each direction" })) }),
  output: shape({
    limit: count, git: words, obsidianSync: words, none: words,
    setup: orNull(shape({ says: words, operation: text(80), input: shape({ for: one("team"), set: shape({ "guard.private-folder": text(200) }) }), role: one("maintainer") })),
    waiting: list(shape({
      batch, direction, since: moment(), count, says: words, decided: orNull(action),
      files: list(shape({ path: text(4096), device: orNull(text(256)), record: flag() }), 100),
    }), 2),
  }),
  example: { input: {} },
});

export const decideDeletions = operation({
  id: "guard.deletions", feature: "guard.mass-deletion", does: "reach", agent: "never",
  name: { zh: "确认删除或恢复文件", en: "Confirm deletions or restore files" },
  what: { zh: "只对刚核对过的文件版本生效。文件变化后要重新确认。", en: "Applies only to the versions you reviewed. If the files change, review them again." },
  input: shape({ batch, action }), output: shape({ requested: count }),
  says: ({ action: choice }, language) => action.options[choice][language],
  refuses: { stale: { zh: "待确认的删除已变化，请重新核对。", en: "The waiting deletions changed. Review them again." } },
  replaces: ["team/orbit-sync/operation/sync.deletions"],
  example: { input: { batch: "reviewed", action: "restore" } },
});

export const setupFolder = {
  says: {
    zh: "旧保护清单无法读取，暂不发送文件。请维护者在团队设置中确认额外的私有文件夹，或选择没有额外的私有文件夹。",
    en: "The legacy protection file could not be read, so sending is paused until a maintainer confirms the additional private folder or selects none.",
  },
  operation: updateSettings.id, input: { for: "team", set: { "guard.private-folder": "" } }, role: "maintainer",
} as const;

export const guardModule = contract({
  id: "guard", name: { zh: "保护", en: "Protection" },
  what: { zh: "保护私有文件，检查意外删除。", en: "Keep files private and check unexpected deletions." },
  operations: { decideDeletions, guardStatus },
  reads: [settings, deviceSettings], settings: [deletionLimit, privateFolder], signals: [deletionDecided, policyChanged], points: [transferGuard],
  gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })],
});
