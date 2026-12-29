import {
  collection, command, event, flag, give, key, list, maybe, moment, one, operation, orNull, Refusal, service, setting, settingsPart, shape, signal,
  text, view, whole, writes, type Contract, type Json, type Name, type Of, type Type, type Values,
} from "../kernel/index.ts";
import { startsWithOrbit } from "./config.ts";
import type { Guard } from "./guard.ts";
import { surroundings } from "./services.ts";
import { heldPage, heldReasons, phases, stopCauses } from "./sync.ts";

const computer = { device: "computer" } as const;
const gitSync = { ...computer, carrier: "git" } as const;
const onComputer = { mobile: "no: Use Git on a computer. Phones and tablets cannot start Git." } as const;
const fromComputer = {
  mobile: "another way: Use Obsidian Sync or a shared folder to send changes to your computer. Check for its backup receipt here.",
} as const;

export const gitPlatforms = {
  "git.ask-github": onComputer,
  "git.auto-cycle": fromComputer,
  "git.busy-files": onComputer,
  "git.check-interval": onComputer,
  "git.commit-message": fromComputer,
  "git.fast-records": onComputer,
  "git.first-push": onComputer,
  "git.fixed-branch": onComputer,
  "git.gitignore-block": onComputer,
  "git.half-moves": onComputer,
  "git.idle-cost": onComputer,
  "git.interrupted-pull": onComputer,
  "git.letter-case-rename": onComputer,
  "git.linked-folder": onComputer,
  "git.live-backup": fromComputer,
  "git.name-clash": onComputer,
  "git.obsidian-git-handover": onComputer,
  "git.own-repository": onComputer,
  "git.program": onComputer,
  "git.quiet-state": onComputer,
  "git.renames-known": onComputer,
  "git.repository-forms": onComputer,
  "git.safe-stops": onComputer,
  "git.saved-states": { mobile: "another way: Open Note history for versions kept on this device. Git versions are on your computer." },
  "git.set-aside-copies": onComputer,
  "git.stale-lock": onComputer,
  "git.worktrees": onComputer,
} as const;

export const gitBackup = setting({
  id: "git.backup", agent: "asks", feature: "git.live-backup", type: flag(), normal: false, for: "device", level: "main", when: { ...computer, workspace: "solo" },
  at: "sync/method", order: 30,
  name: { en: "Live backup with Git", zh: "使用 Git 实时备份" },
  what: {
    en: "Automatically backs up changes from this device to a Git repository without pulling remote changes. Available on computers only; suitable alongside Obsidian Sync or for keeping version history.",
    zh: "将这台设备上的修改自动备份至 Git 仓库，不从远端拉取或覆盖本地文件。仅支持电脑端，适合与 Obsidian Sync 配合使用或保留完整版本历史。",
  },
  words: [{ en: "live backup GitHub history worktrees", zh: "实时备份 GitHub 历史 工作树" }],
  says: {
    on: { en: "This computer uses Git {for backup only}.", zh: "这台电脑上的 Git {只做备份}。" },
    off: { en: "Separate Git backup is {off} on this computer.", zh: "这台电脑{未单独开启} Git 备份。" },
  },
});

const advanced = { level: "advanced", at: "sync/git" } as const;
export const askGitHubFirst = setting({
  ...advanced, id: "git.ask-github-first", agent: "asks", feature: "git.ask-github", type: flag(), normal: false, for: "team", order: 20,
  when: { ...gitSync, workspace: "team" },
  name: { en: "Check GitHub before fetching", zh: "拉取前先检查 GitHub" },
  what: { en: "When connected to GitHub, checks whether the remote branch has new commits before fetching, reducing unnecessary transfers on large team repositories. Adds one GitHub API request per check.", zh: "已连接 GitHub 时，在执行 Git 拉取前先查询远端分支是否有新提交，以减少大型团队仓库的无效拉取与流量消耗。每次检查会增加一次 GitHub API 请求。" },
  short: { zh: "拉取前先问 GitHub", en: "Ask GitHub before pulling" },
  words: [
    { zh: "GitHub 省流量 轻量检查 拉取慢", en: "github head probe lightweight fetch bandwidth slow pull" },
    { zh: "大仓库拉取太耗流量", en: "git fetch uses too much traffic" },
  ],
  says: {
    on: { en: "Before fetching, Orbit {asks GitHub about changes}.", zh: "拉取前，Orbit {先问 GitHub 有没有更新}。" },
    off: { en: "Orbit {fetches without asking GitHub first}.", zh: "Orbit {直接拉取，不先问 GitHub}。" },
  },
  replaces: [{ key: "team/orbit-sync/setting/remoteHeadProbe" }],
});

export const gitTeamDestination = setting({
  ...advanced, id: "git.team-destination", agent: "asks", feature: "git.live-backup", type: text(64), normal: "", for: "team", order: 25,
  when: { ...computer, workspace: "team", role: "maintainer" },
  name: { en: "Approved Git destination", zh: "已批准的 Git 备份位置" },
  short: { zh: "备份仓库指纹", en: "Backup repository fingerprint" },
  words: [
    { zh: "团队备份 仓库 远端地址 安全", en: "team backup repository remote address protection" },
    { zh: "备份仓库不对", en: "wrong backup repository" },
  ],
  says: {
    none: { en: "This workspace has not yet {approved a backup repository}.", zh: "此工作空间尚未{批准备份仓库}。" },
    some: { en: "The approved backup repository fingerprint is {<text>}.", zh: "已批准备份仓库的指纹是 {<text>}。" },
  },
  what: {
    en: "After approving a team backup repository in Git setup, only its fingerprint is shared here. Clearing the fingerprint pauses team backups until a maintainer approves a repository again.",
    zh: "在 Git 设置中批准团队备份仓库后，此处只共享仓库指纹，不暴露密钥或私密路径。清空指纹将暂停团队备份，直至维护者重新批准。",
  },
});

export const gitBranch = setting({
  ...advanced, id: "git.branch", agent: "asks", feature: "git.fixed-branch", type: text(120), normal: "", for: "device", when: gitSync, order: 30,
  name: { en: "Synced Git branch", zh: "指定同步分支" },
  what: { en: "Automatically commits and syncs only while this branch is checked out; leave blank to pin the branch used on the first sync. Sync pauses automatically on other branches so temporary work is not committed by mistake.", zh: "仅在检出指定分支时自动提交并同步；留空则固定跟随首次同步时所在的分支。切换到其他分支时同步自动暂停，避免误提交临时分支上的内容。" },
  short: { zh: "同步的分支", en: "Synced branch" },
  words: [
    { zh: "分支 切换分支 停止同步", en: "branch main master checkout paused wrong branch" },
    { zh: "同步暂停了 提示不在指定分支", en: "sync stopped because of branch mismatch" },
  ],
  says: {
    none: { en: "This computer syncs {the branch in use at first sync}.", zh: "这台电脑同步{首次同步时的分支}。" },
    some: { en: "This computer syncs only {<text>}.", zh: "这台电脑只同步分支 {<text>}。" },
  },
  replaces: [{ key: "team/orbit-sync/setting/branch", read: (old: Json) => typeof old === "string" ? old.trim() : undefined }],
});

export const gitInterval = setting({
  ...advanced, id: "git.check-interval", agent: "may", feature: "git.check-interval", type: whole(5, 120), normal: 10, for: "device", when: gitSync, order: 10,
  name: { en: "Remote check interval", zh: "远程检查间隔" },
  what: { en: "Sets how often this device checks the Git remote for updates, from 5 to 120 seconds. Shorter intervals deliver changes from other devices sooner at the cost of more frequent network requests.", zh: "设置这台设备检查 Git 远端更新的时间间隔，范围为 5 至 120 秒。间隔越短，其他设备的修改送达越快，但会增加网络请求频率。" },
  short: { zh: "每隔多久检查", en: "Checks every" },
  words: [
    { zh: "频率 拉取 间隔 轮询 延迟 耗电", en: "interval fetch poll seconds delay frequency battery" },
    { zh: "同步太慢 同步太频繁", en: "sync is too slow or checks too often" },
  ],
  says: { some: { en: "While you work, this computer checks for updates every {<n> seconds}.", zh: "工作时，这台电脑每 {<n> 秒}检查一次更新。" } },
  replaces: [{ key: "team/orbit-sync/setting/fetchSeconds", read: (old: Json) =>
    typeof old === "number" && Number.isSafeInteger(old) ? Math.max(5, Math.min(old, 120)) : undefined }],
});

export const gitProgram = setting({
  ...advanced, id: "git.program", agent: "asks", feature: "git.program", type: text(300), normal: "", for: "device", when: computer, order: 40, restarts: true,
  name: { en: "Git executable path", zh: "Git 程序路径" },
  what: { en: "Full path to the Git executable on this device; leave blank to let Orbit detect Git automatically. Set this only if Git cannot be found or you need a specific version; takes effect after restarting.", zh: "指定这台设备上 Git 可执行文件的完整路径；留空时由 Orbit 自动检测系统中的 Git。仅在无法自动找到 Git 或需要使用特定版本时填写，修改后需重启生效。" },
  short: { zh: "Git 程序", en: "Git program" },
  words: [
    { zh: "路径 找不到 Git 安装 命令行", en: "git binary path executable not found unavailable" },
    { zh: "提示 Git 不可用 找不到 Git", en: "git unavailable cannot find git" },
  ],
  says: {
    none: { en: "This computer {finds Git automatically}.", zh: "这台电脑{自动查找 Git}。" },
    some: { en: "This computer uses Git at {<text>}.", zh: "这台电脑使用 {<text>} 这个 Git。" },
  },
  replaces: [{ key: "team/orbit-sync/setting/gitBinary" }],
});

const runners = { orbit: { en: "Orbit", zh: "Orbit" }, "obsidian-git": { en: "Obsidian Git", zh: "Obsidian Git" } };
export const gitRunner = setting({
  ...advanced, id: "git.runner", agent: "asks", feature: "git.obsidian-git-handover", type: one(runners), normal: "orbit", for: "device", when: computer, order: 50,
  name: { en: "Git sync runner", zh: "Git 同步执行方" },
  what: { en: "Choose which plugin runs automatic Git sync on this device (Orbit or Obsidian Git). Only one runner can operate at a time to prevent lock conflicts; switching back restores the previous plugin's timers.", zh: "选择在这台设备上负责自动执行 Git 同步的插件（Orbit 或 Obsidian Git）。同一时间只能由一个插件执行自动同步，以避免锁冲突；切回原插件时会恢复其原有定时设置。" },
  short: { zh: "由谁运行", en: "Run by" },
  words: [
    { zh: "Obsidian Git 运行 冲突 交回 第三方插件", en: "obsidian git plugin handover conflict runner" },
    { zh: "想继续用 Obsidian Git", en: "keep using obsidian git plugin" },
  ],
  says: {
    orbit: { en: "{Orbit} runs Git on this computer.", zh: "这台电脑由 {Orbit} 运行 Git。" },
    "obsidian-git": { en: "{Obsidian Git} runs Git on this computer.", zh: "这台电脑由 {Obsidian Git} 运行 Git。" },
  },
  replaces: [{ key: "team/orbit-sync/setting/letObsidianGit", read: (old: Json) =>
    typeof old === "boolean" ? old ? "obsidian-git" as const : "orbit" as const : undefined }],
});

export const backupReceipts = collection({
  id: "git.receipts", feature: "git.live-backup", name: { en: "Git backup receipts", zh: "Git 备份回执" },
  key: { receipt: key("receipt") }, fields: { line: text(512), key: text(100), signature: text(100) },
});

export const receiptRecorded = event({
  id: "git.receipt-recorded", feature: "git.live-backup", name: { en: "A Git backup receipt arrived", zh: "收到 Git 备份回执" },
  of: backupReceipts, is: "created",
});

export const backupChanged = signal<null>({
  id: "git.backup-changed", feature: "git.live-backup", name: { en: "The state of Git backup changed", zh: "Git 备份状态已变化" },
});

const count = whole(0, Number.MAX_SAFE_INTEGER);
const words = shape({ en: text(500), zh: text(500) });
const oid = text(64);
const receipt = shape({ at: moment(), partial: flag() });
export const receiptLine = shape({ vault: text(64), commit: oid, at: moment(), partial: flag() });
export type SignedReceipt = Values<typeof backupReceipts>;

export function readReceipt(line: string): Of<typeof receiptLine> | null {
  try {
    const { vault, commit, at, partial } = receiptLine.check(JSON.parse(line), "receipt");
    if (!/^[a-f0-9]{64}$/.test(vault) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return null;
    const receipt = { vault, commit, at, partial };
    return line === JSON.stringify(receipt) ? receipt : null;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof Refusal) return null;
    throw error;
  }
}

const recording = {
  phase: one(phases), cause: orNull(one(...stopCauses)), says: orNull(words), waiting: count, held: count,
  branch: orNull(text(300)), separate: flag(), last: orNull(shape({ commit: oid, at: moment() })),
};
const state = shape(recording);
export type Recording = Of<typeof state>;
const next = orNull(text(300));
const cursor = maybe(text(300, { en: "The cursor returned with the previous page", zh: "上一页返回的游标" }));
const version = text(200, { en: "The review code shown on this computer", zh: "这台电脑刚刚显示的核对码" });
const confirmation = shape({ version });
const accepted = shape({ accepted: flag() });
const review = shape({ version, says: words });
const checks = shape({ backup: orNull(review), lock: orNull(review), restore: orNull(review), ignore: orNull(review) });
const worktrees = shape({
  entries: list(shape({
    folder: text(4_000), branch: orNull(text(1_024)), head: orNull(oid), here: flag(), bare: flag(), locked: flag(), prunable: flag(),
  }), heldPage), next,
});
const saves = shape({
  entries: list(shape({ commit: oid, branch: text(300), at: moment(), title: text(500), confirmed: flag() }), heldPage), next,
});
const excluded = shape({
  entries: list(shape({ path: text(4_000), why: one(heldReasons) }), heldPage), next,
});

export interface BackupCheckpoint {
  readonly binding: string;
  readonly branch: string;
  readonly confirmed: Recording["last"];
  readonly pending: { readonly commit: string; readonly expected: string | null } | null;
  readonly receipt: SignedReceipt | null;
}

export const receiptScope = service<{ current(): Promise<string | null> }>("host.backup-scope", {
  en: "This device cannot verify which vault the backup belongs to.",
  zh: "这台设备无法核实备份属于哪个仓库。",
}, ["git"]);

export interface GitChoice {
  readonly backup: boolean;
  readonly sync: boolean;
  readonly branch: string;
  readonly program: string;
  readonly interval: number;
  readonly probe: ((repository: string, branch: string, signal: AbortSignal) => Promise<string | null>) | null;
  readonly runner: keyof typeof runners;
  readonly team?: string;
}

export interface GitDesk {
  use(choice: GitChoice, guard: Guard | null, changed: () => void, signal: AbortSignal): void;
  status(): Recording;
  now(signal: AbortSignal): Promise<Recording>;
  latest(): SignedReceipt | null;
  review(signal: AbortSignal, maintainer?: boolean): Promise<Of<typeof checks>>;
  confirm(action: keyof Of<typeof checks>, version: string, signal: AbortSignal,
    authorize?: (team: string) => Promise<void>, handback?: () => Promise<void>): Promise<boolean>;
  worktrees(cursor: string | undefined, signal: AbortSignal): Promise<Of<typeof worktrees>>;
  saves(cursor: string | undefined, signal: AbortSignal): Promise<Of<typeof saves>>;
  excluded(cursor: string | undefined, signal: AbortSignal): Promise<Of<typeof excluded>>;
}

export const gitDesk = service<GitDesk>("host.git-backup", {
  en: "Phones and tablets cannot run Git. Use Git on a computer that receives this vault.",
  zh: "手机和平板无法运行 Git。请在接收这个仓库的电脑上使用 Git。",
}, ["git"]);

export const backupStatus = operation({
  id: "git.backup-status", feature: "git.live-backup", does: "read", agent: "may",
  name: { en: "Check Git backup", zh: "查看 Git 备份状态" },
  what: { en: "Shows this computer’s progress and the last verified receipt for this vault, not whether other devices are in step.", zh: "显示本机备份进度和这个仓库最近核实的回执，不代表其他设备已同步。" },
  input: shape({}), output: shape({ local: orNull(state), receipt: orNull(receipt) }), example: { input: {} },
});

const nowName = { en: "Back up now", zh: "立即备份" };
export const backUpNow = operation({
  id: "git.backup-now", feature: "git.live-backup", does: "reach", agent: "asks", when: computer, uses: [gitDesk],
  name: nowName, what: { en: "Saves eligible changes to the approved repository without fetching edits into the vault.", zh: "将允许备份的修改保存到已确认的仓库，不把别处的修改写回本机。" },
  input: shape({}), output: state, says: (_, language) => nowName[language], example: { input: {} },
});

export const reviewGit = operation({
  id: "git.review", feature: "git.safe-stops", does: "read", agent: "may", when: computer, uses: [gitDesk],
  name: { en: "Review Git setup", zh: "核对 Git 设置" },
  what: { en: "Shows the destination and any decisions needed on this computer. Nothing is sent.", zh: "显示保存位置和本机待确认的操作，不发送内容。" },
  input: shape({}), output: checks, example: { input: {} },
});

function approval(name: Name) {
  return {
    name, does: "reach" as const, when: computer, uses: [gitDesk],
    input: confirmation, output: accepted, says: (_: unknown, language: keyof Name) => name[language],
  };
}

export const confirmBackup = operation({
  id: "git.confirm-backup", feature: "git.live-backup", agent: "never",
  ...approval({ en: "Use this destination for backup", zh: "在这里保存备份" }),
  what: { en: "Approves only the reviewed repository and branch policy on this computer.", zh: "只授权这台电脑使用刚核对的仓库和分支规则。" },
});

export const clearGitLock = operation({
  id: "git.clear-lock", feature: "git.stale-lock", agent: "never",
  ...approval({ en: "Remove stale Git lock", zh: "移除残留的 Git 锁" }),
  what: { en: "Removes the same lock only after ten minutes with no Git process running.", zh: "锁已存在十分钟且没有 Git 进程运行时，复核后移除同一个锁。" },
});

export const restoreGitTimers = operation({
  id: "git.restore-timers", feature: "git.obsidian-git-handover", agent: "never",
  ...approval({ en: "Restore Obsidian Git timers", zh: "恢复 Obsidian Git 定时设置" }),
  what: { en: "Hands Git back to Obsidian Git using the settings kept on this computer.", zh: "按这台电脑保留的原设置交回 Obsidian Git。" },
});

export const updateIgnoreBlock = operation({
  id: "git.update-ignore", feature: "git.gitignore-block", agent: "never",
  ...approval({ en: "Update the Orbit rules in .gitignore", zh: "更新 .gitignore 中的 Orbit 规则" }),
  when: { ...computer, role: "maintainer" },
  what: { en: "After review, update only the rules that Orbit manages.", zh: "核对文件后，只更新 Orbit 管理的规则。" },
});

export const recordReceipt = operation({
  id: "git.record-receipt", feature: "git.live-backup", does: "write", agent: "may", when: computer, uses: [gitDesk],
  name: { en: "Record the confirmed backup", zh: "记录已确认的备份" },
  what: { en: "Records the last signed confirmation from this computer, without a file name or repository address.", zh: "记录这台电脑最近签发的备份回执，不含文件名或仓库地址。" },
  input: shape({}), output: shape({ recorded: flag() }), writes: [writes(backupReceipts, { create: true })],
  says: (_, language) => language === "zh" ? "记录这台电脑确认的备份" : "Record this computer’s confirmed backup",
});

function page<const ID extends string, const F extends `git.${string}`, T>(id: ID, feature: F, name: Name, what: Name, output: Type<T>) {
  return operation({
    id, feature, name, what, does: "read", agent: "may", when: computer, uses: [gitDesk], input: shape({ cursor }), output, example: { input: {} },
  });
}

export const listWorktrees = page("git.list-worktrees", "git.worktrees",
  { en: "List worktrees", zh: "列出工作树" },
  { en: "Shows the local copies of this repository, their branches and whether they are locked.", zh: "显示这个仓库的本地副本、分支和锁定状态。" }, worktrees);
export const listSavedStates = page("git.list-saved-states", "git.saved-states",
  { en: "List saved states", zh: "列出已保存的版本" },
  { en: "Shows local Git backup commits and which ones the remote confirmed.", zh: "列出本机的 Git 备份提交，标明远端已确认的版本。" }, saves);
export const listBackupHolds = page("git.list-backup-holds", "git.live-backup",
  { en: "List files not backed up", zh: "列出未备份的文件" },
  { en: "Shows the files waiting here and what prevents their backup.", zh: "列出仍留在本机的文件和无法备份的原因。" }, excluded);

export const openBackups = operation({
  id: "git.open-backups", feature: "git.live-backup", does: "read", agent: "may", uses: [surroundings],
  name: { en: "Show Git backups", zh: "查看 Git 备份" },
  what: { en: "Opens the backup page, or offers to open it if an agent asks.", zh: "打开备份页。若由助手发起，则提示你打开。" },
  input: shape({}), output: shape({ shown: one("here", "offered") }),
});

export const backupsPage = view({
  id: "git.backups", feature: "git.live-backup", name: { en: "Git backups", zh: "Git 备份" }, icon: "git-branch", place: "main",
});
export const backupSummary = settingsPart({
  id: "git.summary", feature: "git.live-backup", name: { en: "Git backup status", zh: "Git 备份状态" },
  icon: "git-branch", at: "sync/method", order: 40,
});

export const gitParts = {
  name: { en: "Git", zh: "Git" },
  what: { en: "Uses Git to sync or to keep a separate backup and shows saved states and worktrees.", zh: "用 Git 同步或单独备份，查看保存的版本与工作树。" },
  collections: [backupReceipts],
  settings: [askGitHubFirst, gitBackup, gitBranch, gitInterval, gitProgram, gitRunner, gitTeamDestination],
  operations: {
    backUpNow, backupStatus, clearGitLock, confirmBackup, listBackupHolds, listSavedStates, listWorktrees, openBackups,
    recordReceipt, restoreGitTimers, reviewGit, updateIgnoreBlock,
  },
  events: [receiptRecorded], signals: [backupChanged],
  gives: [
    command(backUpNow, { when: computer }),
    backupsPage,
    give(startsWithOrbit, { id: "git.boot", feature: "git.live-backup", data: null, when: computer }),
    command(openBackups),
    backupSummary,
  ],
  skill: {
    en: "Read git.backup-status before git.backup-now. A backup receipt is not proof of sync. Only the person confirms a destination or changes local Git setup.",
    zh: "先用 git.backup-status 查看状态，再调用 git.backup-now。回执不代表同步完成。备份位置和本机 Git 设置只能由本人确认。",
  },
} as const satisfies Omit<Contract, "id">;
