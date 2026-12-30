import {
  isPrivateVaultPath,
  checked, contract, deviceSettings, dialog, flag, give, list, maybe, moment, one, operation, orNull, point, service, setting, settings, settingsPart, shape, signal, text,
  Refusal, updateSettings, whole, type By, type May, type Name, type Of,
} from "../kernel/index.ts";
import { recordRule } from "./access-records.ts";
import { placeRules } from "./access-touches.ts";
import { maintainers } from "./maintainers.ts";
import { oldKinds } from "./old-records.ts";
import {
  approvedBuilds, approvePluginBuild, beginTeam, beginTeamDialog, copyInvite, forgetHeldConfig, foundTeam, foundTeamStatus, guardOldOperations, guardTeamReasons as guardReasons, handOverMaintainers, heldConfig, heldConfigChanged, keepErases, maintainerRoster, maintainersChanged,
  protectedRules, signerPin, teamGuardStatus, teamSigners, updateProtectedPaths, type GuardTeamReason as GuardReason,
  founderDevice, foundTeamDialog, handOverDialog, pluginBuildDialog, protectedPathsDialog, signersDialog, teamProtectionPart,
  privateMoves, rememberGit, runInstallPreflight, signersChanged, signerStatusOp, pinSignersOp, autoSortPrivate, sortPrivateNow,
} from "./guard-team.ts";

export { guardReasons, type GuardReason };

/** What a commit says about the rules of its time. Not whole: some of it is missing or can't be read, so what it doesn't forbid isn't allowed yet. */
export interface RuleRecord { readonly files: ReadonlyMap<string, string>; readonly isWhole: boolean }
export interface IncomingProof {
  readonly commit: string;
  readonly parent: string | null;
  readonly at: number;
  readonly logTree: string | null;
  readonly commitBefore: string | null;
  readonly commitAfter: string | null;
  readonly sshAuthor: string | null;
  readonly readLogs: () => Promise<RuleRecord>;
}
export interface IncomingHoldInfo {
  readonly path: string;
  readonly because: string | null;
  readonly author: string | null;
  readonly commit: string;
  readonly at: string;
  readonly rule: string | null;
  readonly from: string | null;
  readonly kind: "edit" | "create" | "delete" | "move";
  readonly after: string | null;
  readonly group: readonly string[];
}
export interface OutgoingBatch {
  readonly base: string;
  readonly files: readonly { readonly path: string; readonly before: string | null; readonly after: string | null }[];
}
export type Moving = Readonly<{
  path: string; gone: boolean; ignored: boolean | null; tracked: boolean;
  version?: string; device?: string | null; byOrbit?: true; created?: true; earlier?: true; topLevelChange?: true; tip?: string;
  previous?: string; from?: string;
  before?: () => Promise<string | null>; after?: () => Promise<string | null>;
  /** Null: it arrives, but no commit explains it. */
  incoming?: IncomingProof | null; takingBack?: true; revertsToBase?: true;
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
  if (ignored || isPrivateVaultPath(path) || parts.slice(0, -1).some(part => {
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
  words: [{ zh: "私有文件夹 不共享 暂停发送", en: "private folder keep files private pause uploads" }],
  id: "guard.private-folder", feature: "guard.private-folder", for: "person", normal: "",
  type: checked(orNull(text(201)).json, raw => {
    if (raw === null) return null;
    const name = oldFolder(raw);
    if (name === undefined) throw new Refusal("invalid", invalid);
    return name;
  }, invalid),
  replaces: [{ key: "team/orbit-sync/setting/protection.privateFolder", read: oldFolder }],
  level: "advanced", agent: "asks", at: "sync/protection", order: 20, when: { workspace: "team", role: "maintainer" },
  name: { zh: "额外的私有文件夹", en: "Additional private folder" },
  what: { zh: "输入一个文件夹名，任何层级下的同名文件夹都不共享，内置私有文件夹和 Git 忽略文件仍保持私密。在维护者确认额外的私有文件夹（或选择没有额外的私有文件夹）之前，或选择存在冲突、旧保护清单无法读取时，发送会暂缓。", en: "Enter one folder name. Matching folders at any depth stay private, along with the built-in English and Chinese private folder names and Git-ignored files. Sending pauses until a maintainer confirms the additional private folder or selects none, or while team choices conflict or a legacy protection file cannot be read." },
  says: {
    some: { zh: "名为 {<text>} 的文件夹也不共享。", en: "Folders named {<text>} also stay private." },
    none: { zh: "{没有额外的私有文件夹}。", en: "{No additional private folders}." },
    undecided: { zh: "额外的私有文件夹{尚未确认}，确认前暂缓发送。", en: "The additional private folder is {not confirmed}, so sending is paused until it is confirmed." },
  },
});

export const policyChanged = signal<null>({
  id: "guard.policy-changed", feature: "guard.private-folder", name: { zh: "同步保护规则已变化", en: "Sync protection changed" },
});
export const deletionDecided = signal<null>({
  id: "guard.deletion-decided", feature: "guard.mass-deletion",
  name: { zh: "已选择如何处理删除", en: "A person decided which files to keep" },
});



export type LogPieces = Readonly<{ removed: ReadonlyMap<string, string>; kept: ReadonlyMap<string, string> }>;
type Inspect = (files: readonly Moving[], signal: AbortSignal, logs?: LogPieces, scope?: "history") => Promise<ReadonlyMap<string, GuardReason>>;
export interface SentChange {
  readonly commit: string;
  readonly person: string | null;
  readonly at: number;
  readonly files: readonly Moving[];
}
export interface Guard {
  readonly privacyReady?: boolean;
  readonly audit?: ((commit: SentChange) => Promise<void>) | undefined;
  readonly generation: number;
  readonly limit: number;
  mayCreate?(path: string, by: By): May | undefined;
  excluded(path: string): boolean;
  beforeWrite(path: string, previous: Uint8Array, reason: "carrier" | "takeover" | "merge"): Promise<void>;
  privacy(path: string, ignored?: boolean | null): ReturnType<typeof pathPrivacy>;
  privacyLive?(path: string, signal?: AbortSignal): Promise<ReturnType<typeof pathPrivacy>>;
  ignoresChanged(lookup?: (path: string) => boolean | null): void;
  delivered(direction: "going" | "coming"): void;
  attestOutgoing?(batch: OutgoingBatch, signal: AbortSignal): Promise<{ readonly device: string } | null>;
  incomingInfo?(path: string): IncomingHoldInfo | null;
  going: Inspect;
  coming: Inspect;
}

const retryLater: Name = { en: "Try again in a moment.", zh: "请稍后再试。" };

export const askingAgain = (words: Name): Name => ({ en: `${words.en} ${retryLater.en}`, zh: `${words.zh}${retryLater.zh}` });

export async function livePrivacy(guard: Guard | undefined, path: string, signal?: AbortSignal): Promise<ReturnType<typeof pathPrivacy>> {
  const scope = guard?.privacy(path) ?? "unknown";
  if (scope !== "unknown" || !guard?.privacyLive) return scope;
  return await guard.privacyLive(path, signal);
}

export const transferGuard = point<null, Guard>({
  id: "guard.transfer", feature: "guard.private-folder", eager: true,
  name: { zh: "同步前检查文件", en: "Check files before transfer" },
});

export const copyBrowser = dialog({
  id: "guard.copy-browser", feature: "guard.kept-versions", size: "medium", icon: "history",
  name: { zh: "本机文件副本", en: "Local file copies" },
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
  id: "guard.deletion-limit", feature: "guard.mass-deletion", type: whole(0, 100), normal: 100, for: "person",
  at: "sync/protection", order: 30, level: "advanced", agent: "asks",
  name: { zh: "批量删除限额", en: "Mass-deletion limit" },
  what: { zh: "10 分钟内删除或回退的文件超过此数量时，同步会暂停并等待确认，范围为 0 至 100 个。多处规则同时存在时，以最低的限额为准。", en: "Pauses sync and asks for confirmation when more than this many files are deleted or reverted within 10 minutes, from 0 to 100. Where several rules apply, the lowest limit counts." },
  words: [{ zh: "批量 删除 误删 确认 保护 上限", en: "delete many files by mistake ask confirm protect" }],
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
    founderDevice: maybe(founderDevice),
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
    zh: "额外的私有文件夹尚未确认，暂不发送文件。请维护者在团队设置中确认额外的私有文件夹，或选择没有额外的私有文件夹。",
    en: "The additional private folder is not confirmed, so sending is paused until a maintainer confirms the additional private folder or selects none.",
  },
  operation: updateSettings.id, input: { for: "team", set: { "guard.private-folder": "" } }, role: "maintainer",
} as const;

export const guardModule = contract({
  id: "guard", fixed: true, name: { zh: "保护", en: "Protection" },
  what: { zh: "保护私有文件，检查意外删除。", en: "Keep files private and check unexpected deletions." },
  collections: [approvedBuilds, heldConfig, maintainerRoster, privateMoves, protectedRules, signerPin, teamSigners],
  operations: {
    approvePluginBuild,
    beginTeam,
    copyInvite,
    decideDeletions,
    forgetHeldConfig,
    foundTeam,
    foundTeamStatus,
    handOverMaintainers,
    ...guardOldOperations,
    runInstallPreflight,
    keepErases,
    listKept,
    pinSignersOp,
    rememberGit,
    restoreKept,
    showKept,
    signerStatusOp,
    sortPrivateNow,
    guardStatus,
    teamGuardStatus,
    updateProtectedPaths,
  },
  reads: [settings, deviceSettings, maintainerRoster, protectedRules],
  settings: [deletionLimit, privateFolder, autoSortPrivate],
  signals: [deletionDecided, filesHeld, heldConfigChanged, maintainersChanged, policyChanged, signersChanged],
  points: [maintainers, transferGuard],
  gives: [
    { ...recordRule(approvedBuilds, "owner"), id: "guard.approved-builds" },
    beginTeamDialog,
    give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null }),
    copyBrowser,
    foundTeamDialog,
    handOverDialog,
    settingsPart({ id: "guard.kept-files", feature: "guard.kept-versions", name: copyBrowser.name, icon: copyBrowser.icon }),
    { ...recordRule(maintainerRoster, "owner"), id: "guard.maintainers" },
    give(oldKinds, { id: "guard.old", feature: "guard.hand-over-maintainers", data: { feature: "guard.hand-over-maintainers" } }),
    give(oldKinds, { id: "guard.old-approved-builds", feature: "guard.unapproved-plugins", data: { feature: "guard.unapproved-plugins" } }),
    give(oldKinds, { id: "guard.old-protected", feature: "guard.protected-paths", data: { feature: "guard.protected-paths" } }),
    give(oldKinds, { id: "guard.old-signers", feature: "guard.maintainer-signatures", data: { feature: "guard.maintainer-signatures" } }),
    protectedPathsDialog,
    give(placeRules, { id: "guard.places", feature: "guard.protected-paths", data: {} }),
    pluginBuildDialog,
    { ...recordRule(protectedRules, "owner"), id: "guard.protected" },
    give(maintainers, { id: "guard.roster", feature: "guard.maintainer-chain", data: {} }),
    { ...recordRule(teamSigners, "owner"), id: "guard.signers" },
    signersDialog,
    teamProtectionPart,
  ],
});
