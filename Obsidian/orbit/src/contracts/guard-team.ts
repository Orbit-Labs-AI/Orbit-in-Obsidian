import {
  collection, dialog, each, flag, give, key, list, maybe, moment, named, one, operation, orNull, service, setting, settingsPart, shape, signal, text, whole, writes,
  updateSettings, type Of, type Rec, type Words,
} from "../kernel/index.ts";
import {
  guardTeamOldRights, heldConfigReasons, pinMethods, protectionLimits, signerStates,
  type HeldConfigReason, type PinMethod, type SignerState,
} from "./guard-team-policy.ts";
import { maintainers, type Maintainers } from "./maintainers.ts";
import { clipboard } from "./services.ts";
import { oldWriter } from "./old-records.ts";

export * from "./guard-team-policy.ts";
export { maintainers, type Maintainers };

/* ---- Collections ---- */

const MOST_MAINTAINERS = 100;
const personId = text(120, { zh: "成员编号或已确认的 GitHub 登录名", en: "Person ID or confirmed GitHub login" });
const loginName = text(80, { zh: "旧版登录名", en: "Legacy login" });
const assetName = text(120, { zh: "构建文件名", en: "Build file name" });
const pathEntry = text(protectionLimits.maxLength, { zh: "受保护路径或例外规则", en: "Protected path or exception pattern" });
const vaultPath = text(1_000, { zh: "仓库内路径", en: "Path in the vault" });
const oidText = text(80, { zh: "Git 对象编号", en: "Git object ID" });
const fingerprintText = text(120, { zh: "SSH 密钥指纹（SHA256:...）", en: "SSH key fingerprint (SHA256:...)" });
const wordsShape = shape({ zh: text(600), en: text(600) });
const count = whole(0, Number.MAX_SAFE_INTEGER);
const termId = text(120, { zh: "维护者变更记录编号", en: "Maintainer transition ID" });
const eraseActId = text(80, { zh: "已接受抹除操作编号", en: "Accepted erase act ID" });
const eraseDigest = text(64, { zh: "已接受抹除操作摘要", en: "Accepted erase act digest" });
const acceptedErase = shape({ act: eraseActId, sum: eraseDigest });
const termEntry = shape({
  at: moment(),
  before: list(personId, MOST_MAINTAINERS),
  after: list(personId, MOST_MAINTAINERS),
  pinned: maybe(list(text(32, { zh: "交接时已接受的团队记录摘要", en: "Digest of a team record accepted before the handover" }), 5_000)),
  erased: maybe(list(acceptedErase, 10_000)),
});

/**
 * The team's maintainer roster. One record ("team") holds the active maintainers and confirmed dev.23 login bindings.
 * Authority and handover resolution live in one file (authority.ts) so the user's choice in identity/team.md #1 stays isolated.
 */
export const maintainerRoster = collection({
  id: "guard.maintainers", teamRight: "roster", signed: ["administrator", "founding", "written"], feature: "guard.hand-over-maintainers",
  name: { zh: "团队维护者名单", en: "Team maintainer list" },
  oldRights: guardTeamOldRights["guard.maintainers"],
  key: { roster: key("roster") },
  fields: {
    administrator: maybe(personId),
    founding: maybe(shape({ person: personId, folder: text(201) })),
    members: each(personId, MOST_MAINTAINERS, { zh: "当前维护者", en: "Current maintainers" }),
    written: list(personId, MOST_MAINTAINERS, { zh: "最近一次保存的维护者名单快照（用于发现并发分歧与防止双方互删后变空）", en: "Last saved maintainer list snapshot (detects concurrent divergence and prevents empty mutual removals)" }),
    terms: named(termEntry, 200, termId, { zh: "维护者名单历史变更记录（用于确认离任维护者在任时写下的规则）", en: "Historical maintainer list transitions (verifies rules written by former maintainers while in charge)" }),
    logins: named(personId, MOST_MAINTAINERS, loginName, { zh: "旧版 GitHub 登录名与成员编号的对应", en: "Mapping from legacy GitHub login to person ID" }),
    genesis: maybe(oidText),
    source: one({
      store: { zh: "Orbit 记录", en: "Orbit store" },
      git: { zh: "Git 历史验证", en: "Verified from Git history" },
      old: { zh: "旧版接管", en: "Imported from legacy sync.json" },
    }),
  },
  replaces: ["team/orbit-sync/record/Tools/obsidian/sync.json"],
});
export type MaintainerRoster = Rec<typeof maintainerRoster>;

/** Protected paths, exceptions, top-level folder restriction and optional Git hook (replaces Tools/obsidian/protection.json). */
export const protectedRules = collection({
  id: "guard.protected", teamRight: "maintainer", feature: "guard.protected-paths",
  name: { zh: "受保护路径规则", en: "Protected path rules" },
  oldRights: guardTeamOldRights["guard.protected"],
  key: { rule: key("rule") },
  fields: {
    privateFolder: maybe(text(200, { zh: "从旧保护清单导入的额外私有文件夹", en: "Additional private folder from the old protection list" })),
    paths: each(pathEntry, protectionLimits.maxEntries, { zh: "仅维护者可改的路径", en: "Paths only maintainers can change" }),
    allow: each(pathEntry, protectionLimits.maxEntries, { zh: "例外路径（支持 {login} 与 {person}）", en: "Exception patterns (supports {login} and {person})" }),
    topLevel: flag({ zh: "一级文件夹与根目录仅维护者可改", en: "Restrict top-level folders and vault-root items to maintainers" }),
    gitHook: flag({ zh: "在成员电脑安装受保护路径的 Git 提交前钩子", en: "Install managed pre-commit Git hook on member computers" }),
    unproven: flag({ zh: "来自尚未由维护者确认的旧规则，目前仅增加保护", en: "Imported from an unconfirmed legacy file; currently additive only" }),
  },
  replaces: ["team/orbit-sync/record/Tools/obsidian/protection.json"],
});
export type ProtectedRules = Rec<typeof protectedRules>;

/** Maintainer SSH public keys (replaces Tools/obsidian/allowed_signers for inspection and takeover). */
export const teamSigners = collection({
  id: "guard.signers", teamRight: "maintainer", feature: "guard.maintainer-signatures",
  name: { zh: "维护者签名密钥", en: "Maintainer signing keys" },
  oldRights: guardTeamOldRights["guard.signers"],
  key: { signer: key("signer") },
  shownAs: "principal",
  fields: {
    principal: text(200, { zh: "密钥绑定的邮箱或登录名", en: "Email or login bound to this key" }),
    keyType: text(60, { zh: "SSH 密钥类型", en: "SSH key type" }),
    publicKey: text(4_096, { zh: "SSH 公钥内容", en: "SSH public key material" }),
    fingerprint: fingerprintText,
    active: flag({ zh: "正在生效", en: "Active" }),
  },
});
export type TeamSigner = Rec<typeof teamSigners>;

/** Device-local trusted signer pin (replaces .git/orbit-sync/signers-pin.json). */
export const signerPin = collection({
  id: "guard.signer-pin", feature: "guard.maintainer-signatures", place: "device", most: 1,
  name: { zh: "这台设备固定的维护者密钥", en: "Pinned maintainer keys on this device" },
  oldRights: {},
  key: { pin: key("pin") },
  fields: {
    root: maybe(oidText),
    commit: maybe(oidText),
    fingerprints: list(fingerprintText, protectionLimits.maxSigners),
    how: one(pinMethods),
    at: maybe(moment()),
  },
  replaces: ["team/orbit-sync/record/.git/orbit-sync/signers-pin.json"],
});
export type SignerPin = Rec<typeof signerPin>;

/** Approved third-party or team plugin builds with SHA-256 hashes (imported once at switch from collaboration-plugins.json / team-plugins.json). */
export const approvedBuilds = collection({
  id: "guard.approved-builds", teamRight: "maintainer", feature: "guard.unapproved-plugins",
  name: { zh: "批准的团队插件构建", en: "Approved team plugin builds" },
  oldRights: guardTeamOldRights["guard.approved-builds"],
  key: { plugin: key("plugin") },
  shownAs: "pluginId",
  fields: {
    pluginId: text(100, { zh: "插件编号", en: "Plugin ID" }),
    assets: named(text(128), 32, assetName, { zh: "各构建文件的校验值", en: "Digests of approved build files" }),
    source: one({
      "team-plugins": { zh: "team-plugins.json", en: "team-plugins.json" },
      "collaboration-plugins": { zh: "collaboration-plugins.json", en: "collaboration-plugins.json" },
      orbit: { zh: "Orbit 团队记录", en: "Orbit team record" },
    }),
  },
});
export type ApprovedBuild = Rec<typeof approvedBuilds>;

/** Device-local held team config & plugin builds (replaces .git/orbit-sync/held-config.json). */
export const heldConfig = collection({
  id: "guard.held-config", feature: "guard.hold-unverified-config", place: "device", most: 500,
  name: { zh: "这台设备暂缓采用的团队设置与构建", en: "Held team settings and builds on this device" },
  key: { entry: key("held-config") },
  shownAs: "path",
  fields: {
    path: vaultPath,
    reason: one(heldConfigReasons),
    head: oidText,
    disk: oidText,
    ran: maybe(oidText),
    app: maybe(text(40)),
    found: flag(),
    at: maybe(moment()),
  },
});
export type HeldConfigEntry = Rec<typeof heldConfig>;

/** Device-local history of Git-ignored files moved into the private folder (replaces .git/orbit-sync/private-moves.jsonl). */
export const privateMoves = collection({
  id: "guard.private-moves", feature: "guard.private-sort", place: "device", most: 200,
  name: { zh: "自动移入私有文件夹的记录", en: "Files moved to the private folder" },
  key: { pass: key("private-move") },
  fields: {
    at: maybe(moment()),
    folder: text(200),
    moved: list(shape({ from: vaultPath, to: vaultPath }), 200),
    removed: list(vaultPath, 200),
    secrets: count,
    waiting: count,
    failed: count,
  },
});
export type PrivateMovePass = Rec<typeof privateMoves>;

/* ---- Settings ---- */

const teamComputerGit = { workspace: "team", device: "computer", carrier: "git" } as const;

/* Trusted maintainer keys come from the team's own signed records (guard.signers + guard.signer-pin), never pasted by hand (#8496). */

export const autoSortPrivate = setting({
  id: "guard.private-sort", feature: "guard.private-sort", for: "device", level: "advanced", agent: "may",
  at: "sync/git", order: 60, when: teamComputerGit,
  type: flag(), normal: true,
  name: { zh: "整理 Git 忽略文件", en: "Sort Git-ignored files" },
  short: { zh: "整理私有文件", en: "Sort private files" },
  words: [{ zh: "忽略文件 私有文件夹 自动整理", en: "Git ignored files private folder automatic sorting" }],
  what: {
    zh: "同步时把留在外面的 Git 忽略文件按原路径移入私有文件夹，跳过打开中的文件、密钥文件和环境目录。",
    en: "During sync, move stray Git-ignored files into the private folder under the same relative path, skipping open files, keys and environment folders.",
  },
  says: {
    on: { zh: "这台设备同步时{自动整理}外部的 Git 忽略文件到私有文件夹。", en: "Sync on this device {automatically moves} stray Git-ignored files into the private folder." },
    off: { zh: "这台设备同步时{不自动移动}外部的 Git 忽略文件。", en: "Sync on this device {leaves} stray Git-ignored files where they are." },
  },
});

/* ---- Signals ---- */

export const maintainersChanged = signal<null>({
  id: "guard.maintainers-changed", feature: "guard.hand-over-maintainers",
  name: { zh: "团队维护者名单已变化", en: "Team maintainers changed" },
});
export const signersChanged = signal<null>({
  id: "guard.signers-changed", feature: "guard.maintainer-signatures",
  name: { zh: "维护者签名密钥状态已变化", en: "Maintainer signing key status changed" },
});
export const heldConfigChanged = signal<null>({
  id: "guard.held-config-changed", feature: "guard.hold-unverified-config",
  name: { zh: "暂缓的团队设置或插件构建已变化", en: "Held team settings or plugin builds changed" },
});

/* ---- Desktop Platform Services (no Node imports in modules; mobile gets clear bilingual refusals) ---- */

const signerCandidate = shape({
  commit: oidText,
  author: text(200),
  at: moment(),
  fingerprints: list(fingerprintText, protectionLimits.maxSigners),
});
export type SignerCandidate = Of<typeof signerCandidate>;

export interface GitSignerStatus {
  readonly state: SignerState;
  readonly required: boolean | null;
  readonly pinned: {
    readonly root: string | null;
    readonly commit: string | null;
    readonly fingerprints: readonly string[];
    readonly how: PinMethod;
  } | null;
  readonly candidates: readonly SignerCandidate[];
  readonly untrustedKeys: readonly { readonly fingerprint: string; readonly principal: string; readonly author: string }[];
  readonly signing: {
    readonly key: string;
    readonly unavailable: boolean;
    readonly retryAt: string | null;
  };
}

export interface GitMaintainerSnapshot {
  readonly orbit?: "founded" | "appointed" | "mixed";
  readonly earlierMaintainers?: readonly string[];
  readonly verified: boolean | null;
  readonly genesis: string | null;
  readonly maintainers: readonly string[];
  readonly diverged: boolean;
  readonly terms: readonly { readonly commit: string; readonly roles: Readonly<Record<string, boolean | null>> }[];
  readonly reason?: Words;
}

export interface GitTeamFileVerdict {
  readonly path: string;
  readonly trusted: boolean;
  readonly unverifiable: boolean;
  readonly reason: HeldConfigReason | "ok" | "untracked";
  readonly author: string;
  readonly headBlob: string;
  readonly sha256?: string;
}

export interface SigningCommit {
  readonly id: string;
  readonly parents: readonly string[];
  readonly email: string;
  readonly at: string;
}

export interface SignerLedger {
  readonly head: string;
  readonly order: readonly SigningCommit[];
  readonly signers: ReadonlyMap<string, string | null>;
  readonly rosters: ReadonlyMap<string, string | null>;
  readonly foundings?: readonly string[];
  readonly takeovers?: readonly string[];
  readonly earlierRecords?: readonly string[];
  verify(ids: readonly string[], keys: string): Promise<ReadonlyMap<string, { principal: string; fingerprint: string }>>;
}

export interface TrustedTeam {
  readonly status: Omit<GitSignerStatus, "signing">;
  readonly roster: GitMaintainerSnapshot;
  readonly keys: string;
  keysAt(id: string): string | null;
  allows(id: string): boolean | null;
}

export interface TeamChecks {
  inspect(ledger: SignerLedger): Promise<TrustedTeam>;
  covers(path: string): boolean;
  readonly revision: number;
  readonly active?: boolean;
  readonly readRoster?: boolean;
}

export function gitLogin(mail: string): string {
  return /^(?:[0-9]+\+)?([a-z0-9][a-z0-9-]{0,38})@users\.noreply\.github\.com$/i.exec(mail.trim())?.[1]?.toLowerCase() ?? "";
}

export interface GuardGit {
  bind?(checks: TeamChecks, signal: AbortSignal): void;
  onPass?(run: (signal: AbortSignal) => Promise<void>, signal: AbortSignal): void;
  /**
   * Replays historical maintainer authority in Git (used once at switch for legacy sync.json and for verifying Git-tracked
   * .obsidian/*, .gitattributes and allowed_signers commits; never watches legacy sync.json or protection.json after switch).
   */
  replayMaintainers(signal: AbortSignal): Promise<GitMaintainerSnapshot>;
  /** Evaluates Tools/obsidian/allowed_signers history against the device pin. */
  signerStatus(signal: AbortSignal): Promise<GitSignerStatus>;
  /** Verifies a single team file or plugin build asset against maintainer chain, signatures and approved manifests. */
  verifyTeamFile(path: string, signal: AbortSignal, tip?: string): Promise<GitTeamFileVerdict>;
  /** Installs, updates or removes the Orbit-managed pre-commit hook without touching custom hooks or core.hooksPath. */
  syncPreCommitHook(script: string | null, signal: AbortSignal): Promise<{ readonly status: "installed" | "removed" | "skipped"; readonly reason?: Words }>;
  /** Returns binary candidate paths that .gitattributes rules would rewrite. */
  checkBinaryAttributes(paths: readonly string[], signal: AbortSignal): Promise<readonly string[]>;
  /** Runs one private-sort pass over Git-ignored files outside the private folder. */
  sortPrivate(folder: string, options: { readonly dryRun: boolean; readonly openPaths: readonly string[] }, signal: AbortSignal): Promise<{
    readonly moved: readonly { readonly from: string; readonly to: string }[];
    readonly removed: readonly string[];
    readonly secrets: number;
    readonly waiting: number;
    readonly failed: number;
  }>;
}

export const guardGit = service<GuardGit>("host.guard-git", {
  zh: "Git 维护者验证、SSH 签名、提交前钩子和忽略文件整理仅在安装有 Git 的电脑上可用。",
  en: "Git maintainer history, SSH signing, pre-commit hooks and private sorting are available only on a computer with Git.",
}, ["guard"]);

/* ---- Kernel-free contracts for Transfer (#7293) and Repo Installer (install-*) ---- */

/** Returned without a kernel while Orbit sleeps, for TransferSupport.turn and TransferSupport.unread. */
export type OldMaintainerVerdict = boolean | null;
export interface OldGuardSummary {
  readonly workspace: "solo" | "team";
  /** True only when dev.23's verified maintainer list names the login confirmed at GitHub on this device. Unknown is null and never counts as yes. */
  readonly maintains: OldMaintainerVerdict;
  readonly maintainers: readonly string[];
  readonly turn: { readonly is: "now" } | { readonly is: "after"; readonly maintainers: readonly string[] };
  /** Unreadable or newer-schema team protection / maintainer / signer / approved-build files; non-empty blocks the switch. */
  readonly unread: readonly Words[];
}

export interface InstallPreflightIssue {
  readonly code:
    | "team-vault-requires-override"
    | "team-uninstall-refused"
    | "not-a-folder"
    | "symlink-refused"
    | "missing-config-dir"
    | "invalid-store-marker"
    | "newer-store-layout"
    | "mixed-edition"
    | "invalid-settings-json"
    | "invalid-scan-scope"
    | "missing-build-file";
  readonly path?: string;
  readonly says: Words;
}

export interface InstallPreflightReport {
  readonly ok: boolean;
  readonly kind: "solo" | "team";
  readonly teamMarkers: readonly string[];
  readonly issues: readonly InstallPreflightIssue[];
}

export interface InstallPreflightHost {
  check(options: { readonly mode: "install" | "uninstall"; readonly teamVaultOverride?: boolean }): Promise<InstallPreflightReport>;
}

export const installPreflightHost = service<InstallPreflightHost>("host.install-preflight", {
  zh: "安装前仓库检查仅在桌面端可用。",
  en: "Installer vault preflight checks run only on desktop.",
}, ["guard"]);

/* ---- Operations ---- */

const teamOnly = { workspace: "team" } as const;
const teamMaintainer = { workspace: "team", role: "maintainer" } as const;

export interface TeamOrigin {
  mayBegin(empty: (text: string) => boolean, signal: AbortSignal): Promise<boolean>;
}

export const teamOrigin = service<TeamOrigin>("host.team-origin", {
  zh: "请在能读取仓库和 Git 历史的电脑上开始团队设置。",
  en: "Start team setup on a computer that can read the vault and its Git history.",
}, ["guard"]);

export const founderDevice = shape({
  source: text(60, { en: "Device to check", zh: "待核对的设备" }),
  invitedBy: text(80, { en: "Name given by the device owner, not yet confirmed", zh: "设备主人自报的名字，尚未确认" }),
});
export const checkDevices: Words = { en: "Check devices", zh: "核对设备" };
export const checkFounder = ({ invitedBy }: Of<typeof founderDevice>): Words => ({
  en: `Nothing is sent yet. This team was started on another device, which gives its name as “${invitedBy}”. Confirm that device first, so Orbit can read the team’s rules.`,
  zh: `暂不发送。这个团队是在另一台设备上创建的，对方自称“${invitedBy}”。请先核对并确认那台设备，Orbit 才能读取团队的规则。`,
});

export const earlierTeamNotice = (names: readonly string[]): Words => ({
  en: `This vault’s Git history holds the maintainer list of an earlier team: ${names.join(", ")}. Start the new team in a new Git repository.`,
  zh: `仓库的 Git 历史里有旧版团队的维护者名单：${names.join("、")}。请在新的 Git 仓库里创建团队。`,
});

export const beginTeam = operation({
  id: "guard.begin-team", feature: "guard.hand-over-maintainers", does: "write", agent: "never",
  when: teamOnly, uses: [teamOrigin], with: [updateSettings],
  name: { zh: "开始团队设置", en: "Start team setup" },
  what: {
    zh: "我将成为这支团队的首位超级管理员，可以任命多位维护者，并确认下面的额外私有文件夹。",
    en: "I will become this team's first super administrator, able to appoint maintainers, and confirm the additional private folder below.",
  },
  input: shape({ folder: text(201, { zh: "额外的私有文件夹，留空表示没有", en: "Additional private folder, blank for none" }), yieldTo: maybe(personId) }),
  writes: [writes(maintainerRoster, { create: true, fields: ["administrator", "members", "written", "founding"] })],
  refuses: {
    existing: {
      zh: "已有维护者名单或无法确认名单为空。请联系团队的超级管理员或原维护者核对名单和 Git 历史。",
      en: "A maintainer list exists or could not be ruled out. Ask the team's administrator or previous maintainers to check the roster and Git history.",
    },
  },
  says: ({ folder, yieldTo }, language) => yieldTo
    ? language === "zh" ? `交由 ${yieldTo} 管理团队。` : `Leave team administration to ${yieldTo}.`
    : language === "zh"
    ? `成为首位超级管理员；额外的私有文件夹：${folder || "无"}。`
    : `Become the first super administrator. Additional private folder: ${folder || "none"}.`,
});

/* ---- A personal vault becomes a team space ---- */

export const foundTeamReasons = ["no-git", "unreachable", "shallow", "already-team", "private-in-git", "unchecked"] as const;
export type FoundTeamReason = typeof foundTeamReasons[number];
/** Why it can't be done now, each with the way out. The vault stays as it is. */
export const foundTeamStops: Readonly<Record<FoundTeamReason, Words>> = {
  "no-git": {
    zh: "团队空间需要 Git 远程仓库，这个仓库还没有。请先用 Git 建立仓库并连接远程仓库。",
    en: "A team workspace needs a Git remote, and this vault has none yet. Create a Git repository and connect a remote first.",
  },
  unreachable: {
    zh: "无法连接 Git 远程仓库。请检查网络和登录状态，然后重试。",
    en: "The Git remote could not be reached. Check your connection and sign-in, then try again.",
  },
  shallow: {
    zh: "这台电脑只有部分 Git 历史，无法核对。请先拉取完整历史。",
    en: "This computer has only part of the Git history, so it cannot be checked. Fetch all of it first.",
  },
  "already-team": {
    zh: "这个 Git 仓库已经是团队空间。请克隆它，并在打开时选择“新使用者”加入。",
    en: "This Git repository already is a team workspace. Clone it and choose “Somebody new” when you open it.",
  },
  "private-in-git": {
    zh: "Git 中已有私密文件，加入的人都会得到它们。请先将它们从 Git 及其历史中移除，或换用一个新的空仓库。",
    en: "Git already holds private files, and everybody who joins would get them. Remove them from Git and its history first, or start with a new, empty repository.",
  },
  unchecked: {
    zh: "无法核对 Git 历史，因此没有建立团队空间。请稍后重试。",
    en: "The Git history could not be checked, so no team workspace was set up. Try again later.",
  },
};

export interface FoundTeamState {
  /** Null: it can be done. */
  readonly why: FoundTeamReason | null;
  /** The remote as a person knows it, never with a name or password in it. */
  readonly remote: string | null;
  /** Off: Orbit's Git sync is switched on with the founding. */
  readonly syncOn: boolean;
  /** How many private files Git already holds. */
  readonly privateFiles: number;
}

export interface TeamFoundHost {
  /** Only looks. Nothing is written, neither here nor at the remote. */
  look(folder: string, signal: AbortSignal): Promise<FoundTeamState>;
  /** Looks once more and writes the marker as the very last step; Orbit then starts itself anew. A reason leaves the vault as it was. */
  found(wish: { readonly name: string; readonly called: string; readonly folder: string }, signal: AbortSignal): Promise<FoundTeamReason | null>;
}

export const teamFoundHost = service<TeamFoundHost>("host.team-found", {
  zh: "请在能使用 Git 的电脑上建立团队空间。",
  en: "Set up a team workspace on a computer that can use Git.",
}, ["guard"]);

const soloComputer = { workspace: "solo", device: "computer" } as const;
const extraFolder = text(201, { zh: "额外的私有文件夹，留空表示没有", en: "Additional private folder, blank for none" });

export const foundTeamStatus = operation({
  id: "guard.found-team-status", feature: "guard.found-team", does: "read", agent: "may",
  when: soloComputer, uses: [teamFoundHost],
  name: { zh: "查看能否建立团队空间", en: "Check whether a team workspace can be set up" },
  what: {
    zh: "核对 Git 远程仓库、历史和私有文件夹，不写入任何内容。",
    en: "Checks the Git remote, its history and the private folders, and writes nothing.",
  },
  input: shape({ folder: maybe(extraFolder) }),
  output: shape({ why: orNull(one(foundTeamReasons)), remote: orNull(text(1_000)), syncOn: flag(), privateFiles: count }),
});

export const foundTeam = operation({
  id: "guard.found-team", feature: "guard.found-team", does: "reach", agent: "never",
  when: soloComputer, uses: [teamFoundHost],
  name: { zh: "建立团队空间", en: "Set up a team workspace" },
  what: {
    zh: "把这个仓库变成团队空间，并以这个名字成为首位超级管理员。",
    en: "Turns this vault into a team workspace, with you under this name as its first super administrator.",
  },
  input: shape({
    name: text(80, { zh: "团队名称", en: "Team name" }),
    called: text(80, { zh: "我的名字", en: "My name" }),
    folder: extraFolder,
  }),
  output: shape({}),
  refuses: foundTeamStops,
  says: ({ name }, language) => language === "zh" ? `建立团队空间“${name}”` : `Set up the team workspace “${name}”`,
});

export const copyInvite = operation({
  id: "guard.copy-invite", feature: "guard.found-team", does: "reach", agent: "may",
  when: teamOnly, uses: [clipboard],
  name: { zh: "复制邀请链接", en: "Copy invitation link" },
  what: {
    zh: "生成团队邀请链接，本人操作时复制到剪贴板。",
    en: "Builds the team invitation link and copies it to the clipboard for a person.",
  },
  input: shape({}),
  output: shape({ address: text(4096) }),
  says: (_, language) => language === "zh" ? "复制邀请链接" : "Copy invitation link",
});

export const teamGuardStatus = operation({
  id: "guard.team-status", feature: "guard.hand-over-maintainers", does: "read", agent: "may", when: teamOnly,
  name: { zh: "查看保护规则与验证状态", en: "Check protection and verification status" },
  what: {
    zh: "查看当前维护者、这台设备的验证状态、受保护路径、签名密钥固定情况以及暂缓的团队设置或插件构建。",
    en: "Inspect active maintainers, device verification state, protected paths, signer key pin status and held team settings or builds.",
  },
  input: shape({}),
  output: shape({
    verified: orNull(flag()),
    administrator: orNull(personId),
    canBegin: maybe(flag()),
    earlierMaintainers: maybe(list(loginName, MOST_MAINTAINERS)),
    founderDevice: maybe(founderDevice),
    waitingForRoster: maybe(one({
      team: { en: "Waiting for the team's maintainer list", zh: "正在等待团队维护者名单" },
      takeover: { en: "Waiting for an earlier team’s maintainer to import the list", zh: "正在等待旧版团队的维护者接管名单" },
    })),
    founders: maybe(list(personId, MOST_MAINTAINERS)),
    maintains: orNull(flag()),
    maintainers: list(personId, MOST_MAINTAINERS),
    diverged: flag(),
    fallbackActive: flag(),
    protection: shape({
      paths: list(pathEntry, protectionLimits.maxEntries),
      allow: list(pathEntry, protectionLimits.maxEntries),
      topLevel: flag(),
      gitHook: flag(),
      unproven: flag(),
    }),
    signerState: one(signerStates),
    signingUnavailable: flag(),
    refusedWrites: maybe(list(shape({ author: text(200), target: text(300) }), 20)),
    heldConfigCount: count,
    heldConfig: list(shape({
      path: vaultPath, reason: one(heldConfigReasons), says: wordsShape, at: moment(),
    }), 100),
    hookStatus: one("installed", "removed", "skipped", "off", "unavailable"),
    lastPrivateSort: orNull(shape({
      at: moment(), moved: count, removed: count, secrets: count, waiting: count, failed: count,
    })),
    hasAcceptedErases: maybe(flag()),
  }),
  example: { input: {} },
});

export const handOverMaintainers = operation({
  id: "guard.hand-over-maintainers", feature: "guard.hand-over-maintainers", does: "write", agent: "never", when: teamMaintainer,
  name: { zh: "转交或更新维护者名单", en: "Hand over or update maintainers" },
  what: {
    zh: "只有超级管理员可以任免多位维护者，或将管理权转交给一位维护者。名单不能为空。",
    en: "Only the super administrator can appoint or remove maintainers or transfer authority to one of them. Keep at least one maintainer.",
  },
  input: shape({
    add: maybe(list(personId, MOST_MAINTAINERS)),
    remove: maybe(list(personId, MOST_MAINTAINERS)),
    successor: maybe(text(120, { zh: "接任的超级管理员", en: "Next super administrator" })),
    confirmDiverged: maybe(flag({ zh: "确认将当前有效维护者名单重新写齐", en: "Confirm saving the resolved maintainer list as canonical" })),
  }),
  output: shape({ maintainers: list(personId, MOST_MAINTAINERS), diverged: flag(), keptAdministrator: maybe(flag()) }),
  writes: [writes(maintainerRoster, { create: true, fields: ["administrator", "members", "written", "terms", "logins", "source"] })],
  refuses: {
    denied: { zh: "只有已验证的超级管理员可以任免维护者。", en: "Only the verified super administrator can appoint or remove maintainers." },
    successor: { zh: "请从保留的维护者中指定一位超级管理员。", en: "Choose one of the remaining maintainers as super administrator." },
    empty: { zh: "维护者名单不能为空，至少保留一位维护者。", en: "The maintainer list cannot be empty. Keep at least one maintainer." },
    unverified: { zh: "这台设备尚未验证当前维护者名单，请先完成验证。", en: "This device has not verified the current maintainers yet." },
    "unknown-person": { zh: "名单中包含未识别的成员，请先确认其身份。", en: "One or more people in this list are not recognized yet." },
  },
  says: ({ add = [], remove = [], successor }, language) => language === "zh"
    ? `更新维护者名单（新增 ${add.length}，移除 ${remove.length}）${successor ? `，将管理权转交给 ${successor}` : ""}`
    : `Update maintainers (add ${add.length}, remove ${remove.length})${successor ? ` and transfer authority to ${successor}` : ""}`,
});

export const keepErases = operation({
  id: "guard.keep-erases", feature: "guard.hand-over-maintainers", does: "write", agent: "may", when: teamMaintainer,
  name: { zh: "续签已接受的彻底抹除清单", en: "Keep accepted shared erases" },
  what: {
    zh: "由 Orbit 自己调用：当某个签名密钥被移除后，由当前维护者重新签名确认此前已接受的共享抹除。",
    en: "Called by Orbit itself: a present maintainer signs previously accepted shared erases when a signing key is removed.",
  },
  input: shape({}),
  output: shape({ count }),
  writes: [writes(maintainerRoster, { create: true, fields: ["administrator", "members", "written", "terms", "logins", "genesis", "source"] })],
  refuses: {
    denied: { zh: "只有已验证的维护者可以续签已接受的抹除清单。", en: "Only a verified maintainer can sign accepted erases." },
  },
  says: (_, language) => language === "zh" ? "续签已接受的彻底抹除清单" : "Keep accepted shared erases",
});

export const updateProtectedPaths = operation({
  id: "guard.update-protection", feature: "guard.protected-paths", does: "write", agent: "never", when: teamMaintainer,
  name: { zh: "更新受保护路径与一级文件夹规则", en: "Update protected paths and top-level folder rules" },
  what: {
    zh: "设置仅维护者可改的路径、例外路径、一级文件夹限制以及可选的 Git 提交前钩子。",
    en: "Configure paths reserved for maintainers, exception patterns, top-level folder restrictions and the optional Git pre-commit hook.",
  },
  input: shape({
    paths: maybe(list(pathEntry, protectionLimits.maxEntries)),
    allow: maybe(list(pathEntry, protectionLimits.maxEntries)),
    topLevel: maybe(flag()),
    gitHook: maybe(flag()),
  }),
  output: shape({ paths: list(pathEntry, protectionLimits.maxEntries), allow: list(pathEntry, protectionLimits.maxEntries), topLevel: flag(), gitHook: flag() }),
  writes: [writes(protectedRules, { create: true, fields: ["paths", "allow", "topLevel", "gitHook", "unproven"] })],
  refuses: {
    "invalid-path": { zh: "路径格式无效：请使用仓库内相对路径，不能包含反斜杠、控制字符或 ..。", en: "Invalid path entry: use vault-relative paths without backslashes, control characters or .." },
    unverified: { zh: "这台设备尚未验证维护者身份，无法修改保护规则。", en: "This device has not verified maintainer authority yet." },
  },
  says: (_, language) => language === "zh" ? "更新受保护路径规则" : "Update protected path rules",
});

export const forgetHeldConfig = operation({
  id: "guard.forget-held-config", feature: "guard.hold-unverified-config", does: "write", silent: true, agent: "never",
  name: { en: "Clear reviewed file holds", zh: "清除已核对的文件暂缓记录" },
  what: { en: "Remove local holds after verification or replacement.", zh: "核实或替换文件后移除这台设备的暂缓记录。" },
  input: shape({ entries: list(key("held-config"), 500) }),
  writes: [writes(heldConfig, { delete: true })],
});

export const rememberGit = operation({
  id: "guard.remember-git", feature: "guard.maintainer-signatures", does: "write", silent: true, agent: "never",
  name: { en: "Keep a local protection result", zh: "保存这台设备的保护结果" },
  what: { en: "Remember a verified key or a completed private move on this device.", zh: "在这台设备上记录已验证的密钥或已完成的私有文件移动。" },
  input: shape({ receipt: text(64) }),
  writes: [
    writes(signerPin, { create: true, fields: ["root", "commit", "fingerprints", "how", "at"] }),
    writes(heldConfig, { create: true, fields: ["path", "reason", "head", "disk", "ran", "app", "found", "at"] }),
    writes(privateMoves, { create: true, fields: ["at", "folder", "moved", "removed", "secrets", "waiting", "failed"] }),
  ],
});

export const signerStatusOp = operation({
  id: "guard.signer-status", feature: "guard.maintainer-signatures", does: "read", agent: "may",
  when: teamComputerGit, uses: [guardGit],
  name: { zh: "查看维护者签名密钥状态", en: "Inspect maintainer signing keys" },
  what: {
    zh: "查看这台设备固定的密钥指纹、待确认的候选版本、未受信任的新密钥以及 Git 签名是否可用。",
    en: "Inspect the pinned key fingerprints on this device, candidate versions awaiting trust, untrusted tip keys and Git signing status.",
  },
  input: shape({}),
  output: shape({
    state: one(signerStates),
    required: orNull(flag()),
    pinned: orNull(shape({
      root: orNull(oidText), commit: orNull(oidText), fingerprints: list(fingerprintText, protectionLimits.maxSigners), how: one(pinMethods),
    })),
    candidates: list(signerCandidate, 50),
    untrustedKeys: list(shape({ fingerprint: fingerprintText, principal: text(200), author: text(200) }), 50),
    signing: shape({ key: text(200), unavailable: flag(), retryAt: orNull(moment()) }),
  }),
  example: { input: {} },
});

const pinAction = one({
  trust: { zh: "信任这个版本的密钥", en: "Trust this key version" },
  pin: { zh: "固定公布的密钥指纹", en: "Pin published fingerprint" },
  clear: { zh: "清除这台设备的密钥固定", en: "Clear pinned key" },
});

export const pinSignersOp = operation({
  id: "guard.pin-signers", feature: "guard.maintainer-signatures", does: "reach", agent: "never",
  when: teamComputerGit, uses: [guardGit],
  replaces: ["team/orbit-sync/operation/sync.signers"],
  name: { zh: "信任或固定维护者签名密钥", en: "Trust or pin maintainer signing keys" },
  what: {
    zh: "按团队自己的签名记录固定维护者密钥，或在出现多个候选初始版本时确认信任哪一版。",
    en: "Trust maintainer signing keys from the team's own signed records, or choose which candidate root version to trust when ambiguous.",
  },
  input: shape({
    action: pinAction,
    commit: maybe(oidText),
    fingerprint: maybe(fingerprintText),
  }),
  output: shape({ state: one(signerStates), fingerprints: list(fingerprintText, protectionLimits.maxSigners) }),
  refuses: {
    "missing-target": { zh: "请指定要信任的候选密钥版本或团队记录中的密钥指纹。", en: "Specify the candidate commit to trust or a key fingerprint from the team's records." },
    "invalid-fingerprint": { zh: "密钥指纹格式无效，必须以 SHA256: 开头。", en: "Invalid SSH key fingerprint format; expected SHA256:..." },
    "unknown-candidate": { zh: "找不到对应的密钥候选版本，请刷新后重试。", en: "That candidate key version was not found. Refresh and try again." },
  },
  says: ({ action }, language) => pinAction.options[action][language],
});

export const sortPrivateNow = operation({
  id: "guard.sort-private", feature: "guard.private-sort", does: "reach", stays: "here", agent: "may",
  when: teamComputerGit, uses: [guardGit],
  name: { zh: "整理 Git 忽略文件到私有文件夹", en: "Move Git-ignored files into the private folder" },
  what: {
    zh: "扫描外部的 Git 忽略文件并按原相对路径移入私有文件夹；dryRun 可先预览。",
    en: "Scan stray Git-ignored files and move them into the private folder under the same relative path; use dryRun to preview.",
  },
  input: shape({ dryRun: maybe(flag({ zh: "仅预览不移动文件", en: "Preview without moving files" })) }),
  output: shape({
    dryRun: flag(),
    moved: list(shape({ from: vaultPath, to: vaultPath }), 200),
    removed: list(vaultPath, 200),
    secrets: count,
    waiting: count,
    failed: count,
  }),
  refuses: {
    "folder-unset": { zh: "尚未确定团队的私有文件夹，请先在设置中确认。", en: "The private folder is not confirmed yet. Set it in settings first." },
  },
  says: ({ dryRun }, language) => dryRun
    ? (language === "zh" ? "预览可移入私有文件夹的忽略文件" : "Preview Git-ignored files to move into the private folder")
    : (language === "zh" ? "将 Git 忽略文件移入私有文件夹" : "Move Git-ignored files into the private folder"),
});

export const approvePluginBuild = operation({
  id: "guard.approve-build", feature: "guard.unapproved-plugins", does: "write", agent: "never", when: teamMaintainer,
  name: { zh: "通过或移除团队插件构建校验值", en: "Approve or remove team plugin build digests" },
  what: {
    zh: "维护者登记或移除团队第三方插件构建文件的校验值；未匹配批准列表的拉取构建会被隔离。",
    en: "Maintainers record or remove approved build digests for team plugins; pulled builds that do not match are set aside.",
  },
  input: shape({
    pluginId: text(100),
    assets: maybe(named(text(128), 32, assetName)),
    remove: maybe(flag()),
  }),
  output: shape({ pluginId: text(100), approved: flag() }),
  writes: [writes(approvedBuilds, { create: true, fields: ["pluginId", "assets", "source"] })],
  refuses: {
    "invalid-digest": { zh: "构建校验值必须是 64 位小写十六进制摘要。", en: "Build digests must be 64-character lowercase hex digests." },
    unverified: { zh: "这台设备尚未验证维护者身份，无法批准插件构建。", en: "This device has not verified maintainer authority yet." },
  },
  says: ({ pluginId, remove }, language) => remove
    ? (language === "zh" ? `移除插件 ${pluginId} 的批准构建` : `Remove approved build for ${pluginId}`)
    : (language === "zh" ? `批准插件 ${pluginId} 的构建` : `Approve build for ${pluginId}`),
});

export const runInstallPreflight = operation({
  id: "guard.install-preflight", feature: "guard.install-personal-preflight", does: "read", agent: "may",
  when: { device: "computer" }, uses: [installPreflightHost],
  name: { zh: "运行安装前仓库结构检查", en: "Run vault install preflight check" },
  what: {
    zh: "检查当前仓库的个人版/团队版标记、目录结构、设置和构建文件是否满足安全安装或卸载条件。",
    en: "Check personal/team vault markers, folder identity, settings and build files before installing or uninstalling.",
  },
  input: shape({
    mode: maybe(one("install", "uninstall")),
    teamVaultOverride: maybe(flag()),
  }),
  output: shape({
    ok: flag(),
    kind: one("solo", "team"),
    teamMarkers: list(vaultPath, 32),
    issues: list(shape({ code: text(60), path: maybe(vaultPath), says: wordsShape }), 50),
  }),
  example: { input: { mode: "install" } },
});

/* ---- Views, Settings Parts & Dialogs (one-centre.md) ---- */

export const teamProtectionPart = settingsPart({
  id: "guard.team-protection", feature: "guard.protected-paths", at: "team",
  when: teamOnly,
  name: { zh: "保护规则与签名", en: "Protection rules and signing" },
  icon: "shield-check",
});

export const beginTeamDialog = dialog({
  id: "guard.begin-team-dialog", feature: "guard.hand-over-maintainers", when: teamOnly,
  name: beginTeam.name, icon: "user-round-plus", size: "small", input: shape({}),
});

export const foundTeamDialog = dialog({
  id: "guard.found-team-dialog", feature: "guard.found-team", when: soloComputer,
  name: foundTeam.name, icon: "users", size: "small", input: shape({}),
});

export const handOverDialog = dialog({
  id: "guard.hand-over-dialog", feature: "guard.hand-over-maintainers",
  when: teamMaintainer,
  name: { zh: "转交维护者名单", en: "Hand over maintainers" },
  icon: "user-check", size: "small",
  input: shape({}),
});

export const pluginBuildDialog = dialog({
  id: "guard.plugin-build-dialog", feature: "guard.unapproved-plugins", when: { ...teamComputerGit, ...teamMaintainer },
  name: { zh: "团队插件版本", en: "Team plugin builds" },
  icon: "package", size: "medium", input: shape({}),
});

export const protectedPathsDialog = dialog({
  id: "guard.paths-dialog", feature: "guard.protected-paths", when: teamMaintainer,
  name: { zh: "受保护路径", en: "Protected paths" },
  icon: "folder-lock", size: "medium", input: shape({}),
});

export const signersDialog = dialog({
  id: "guard.signers-dialog", feature: "guard.maintainer-signatures",
  when: teamComputerGit,
  name: { zh: "维护者签名密钥", en: "Maintainer signing keys" },
  icon: "key-round", size: "medium",
  input: shape({}),
});

/* ---- One-shot dev.23 legacy import writers (G2, wired into guardModule) ---- */

export const importApprovedBuilds = oldWriter(approvedBuilds, "guard.unapproved-plugins");
export const importMaintainers = oldWriter(maintainerRoster, "guard.hand-over-maintainers");
export const importProtected = oldWriter(protectedRules, "guard.protected-paths");
export const importSigners = oldWriter(teamSigners, "guard.maintainer-signatures");

export const guardOldOperations = {
  importApprovedBuildsTeam: importApprovedBuilds.team,
  importApprovedBuildsSolo: importApprovedBuilds.solo,
  importMaintainersTeam: importMaintainers.team,
  importMaintainersSolo: importMaintainers.solo,
  importProtectedTeam: importProtected.team,
  importProtectedSolo: importProtected.solo,
  importSignersTeam: importSigners.team,
  importSignersSolo: importSigners.solo,
} as const;
