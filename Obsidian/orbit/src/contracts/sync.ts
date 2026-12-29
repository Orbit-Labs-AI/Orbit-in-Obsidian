import {
  command, contract, flag, give, list, maybe, moment, one, operation, orNull, service, setting, settingsPart, shape, signal, statusItems, text, view, whole,
  type AnyOperation, type Name, type Of, type Service,
} from "../kernel/index.ts";
import {
  conflictAuthority, conflictCollections, conflictDialog, conflictEvents, conflictHistory, conflictNotes, conflictWaiting,
  conflictWays, keepConflictReceipt, listConflicts, oldConflictWriter, readConflict, recordConflict, resolveFileConflict,
  showConflicts, type JoinConflicts,
} from "./conflict.ts";
import { docmodelModule } from "./docmodel.ts";
import { registeredFiles } from "./document.ts";
import { guardReasons, type Guard } from "./guard.ts";
import { guardTeamReasons } from "./guard-team.ts";
import { surroundings } from "./services.ts";

export interface Piece { readonly path: string; readonly bytes: number; readonly sum: string }
export type Arrived = "yes" | "not-yet" | "never";
export type LeftOut = "type-off" | "other-types-off" | "too-large" | "hidden" | "excluded" | "private" | "full" | "name";

export const phases = ["not-set-up", "settled", "working", "offline", "paused", "stopped", "failed"] as const;
export const stopCauses = [
  "off", "no-git", "too-old", "not-repository", "subfolder", "shallow", "no-remote", "no-branch", "no-author", "detached", "moved", "checked-out", "separate-history", "rewritten",
  "unfinished", "conversion", "signs", "hooks", "addresses", "ownership", "damaged", "no-space",
  "authentication", "forbidden", "hook-refused", "rejected", "offline", "timeout",
  "old-sync", "second", "plugins", "unguarded", "policy", "name-clash", "unread-log", "volume", "locked", "owner", "held", "unknown",
] as const;
export type StopCause = (typeof stopCauses)[number];
export interface CarrierState {
  readonly phase: (typeof phases)[number];
  readonly waiting: number;
  readonly since: string | null;
  readonly says: Name | null;
  /** Why it doesn't go on. Each has a way out in modules/sync/ways-out.ts. */
  readonly cause?: StopCause | null;
  readonly ownCommits?: OwnCommits;
  readonly way?: AnyOperation;
}

export interface Carrier {
  readonly kind: "git" | "obsidian-sync" | "folder" | "none";
  readonly most: number;
  start(port: CarrierPort, signal: AbortSignal): Promise<void>;
  carries(path: string, bytes: number): { readonly yes: true } | { readonly yes: false; readonly why: LeftOut; readonly says: Name };
  arrived(piece: Piece): Arrived;
  nudge(): void;
  hold(why: Name, signal: AbortSignal): Promise<void>;
  readonly state: CarrierState;
}

export interface CarrierPort {
  brought(files: readonly { readonly path: string; readonly gone?: true; readonly author?: string }[], whole: boolean): void;
  readonly join?: JoinConflicts;
  proven?(): void;
  state?(now: CarrierState): void;
}

export const heldReasons = {
  ...guardReasons,
  unsigned: guardTeamReasons.unsigned,
  "move-blocked": { zh: "新名称暂时不能同步，旧名称和相关修改都保留在原处。请检查改名涉及的文件。", en: "A new name cannot travel yet. The old name and related edits stay in place. Check the files in this move." },
  "kept-copy": { zh: "本机原文件保存在此副本中。请打开并核对，内容不会发出。", en: "Open this copy to review the original local file. It stays on this device." },
  "too-large": { zh: "超过 50 MB，无法随仓库同步", en: "It is larger than 50 MB, more than this carrier takes" },
  hidden: { zh: "隐藏文件不同步", en: "Hidden files stay on this device" },
  name: { zh: "磁盘上已有仅大小写或写法不同的同名文件，或系统不支持这个名称", en: "The disk already has this name spelled differently, or can't use the name" },
  emptied: { zh: "文件内容被清空或替换为零，远端仍保留原文", en: "This file is empty or filled with zeros. The server still has the previous contents" },
  checkout: { zh: "此文件恢复到了本地分支的旧版本。请选择发出此版本或采用远端版本", en: "This matches the older local branch. Choose whether to send it or use the server version" },
  uncertain: { zh: "写入期间文件又有改动，已保留两个版本，请选择要使用的版本", en: "The file changed during installation. Both versions are safe. Choose which one to use" },
  "type-off": { zh: "它由 Git LFS 等工具转换，Orbit 暂不同步", en: "A tool such as Git LFS converts it, which Orbit can't do yet" },
  "other-types-off": { zh: "Obsidian Sync 没有开启“同步所有其他文件类型”", en: "“Sync all other types” is off in Obsidian Sync" },
  full: { zh: "空间不足", en: "There is no room for it" },
  later: { zh: "笔记编辑器尚未就绪，其他设备上的版本先保留着", en: "The note editor is not ready. The other version is waiting." },
  open: { zh: "为保留本地修改，暂缓接收。请完成输入并保存，或关闭页面后重试。", en: "Waiting to protect your work. Finish typing and save, or close the page and try again." },
  clash: { zh: "两边都改了这个文件，两个版本都已保留，这里的没有动", en: "Both sides changed it; both versions are kept, and the one here is untouched" },
  busy: { zh: "文件正被占用，稍后重试", en: "Another program uses the file; Orbit tries again" },
} as const satisfies Record<string, Name>;
export type HeldWhy = keyof typeof heldReasons;

export const places = ["here", "on-its-way", "elsewhere", "held-back"] as const;
export interface FilePlace { readonly at: (typeof places)[number]; readonly why: HeldWhy | null }

export const heldActions = {
  send: { zh: "发出这里的版本", en: "Send this version" },
  take: { zh: "采用另一个版本", en: "Use the other version" },
} as const satisfies Record<string, Name>;
export type HeldAction = keyof typeof heldActions;

export interface Transport {
  readonly state: CarrierState;
  /** Told after the state, or what is held, has changed. */
  watch(told: () => void): () => void;
  held(): Iterable<readonly [path: string, why: HeldWhy]>;
  /** What a person can choose for a held file. The version names both contents, so that a choice never reaches others. */
  choices(path: string): { readonly version: string; readonly actions: readonly HeldAction[] } | null;
  /** False if either side is another than the version that was shown. */
  choose(path: string, version: string, action: HeldAction, signal: AbortSignal): Promise<boolean>;
  keepBranch(head: string, signal: AbortSignal): Promise<boolean>;
  followAgain(head: string, signal: AbortSignal): Promise<boolean>;
  place(path: string): FilePlace | null;
  use(...choice: [on: true, guard: Guard, receive?: (paths: readonly string[]) => Promise<void>] | [on: false, guard: null]): void;
  nudge(): void;
  now(signal: AbortSignal): Promise<void>;
}
export const transport: Service<Transport> = service<Transport>("transport", {
  zh: "手机和平板没有 Git，请用 Obsidian Sync 同步", en: "Phones and tablets have no Git; use Obsidian Sync there",
}, ["sync"]);

export const gitCarries = setting({
  id: "sync.git", feature: "sync.method-choice", type: flag(), normal: false, for: "device", level: "main", agent: "asks", when: { device: "computer" },
  at: "sync/method", order: 10,
  name: { zh: "同步方式", en: "Sync method" },
  what: { zh: "选择这台设备与其他设备同步笔记和 Orbit 记录的方式。此项只对这台设备生效，其他设备需要分别设置。", en: "Choose how this device keeps notes and Orbit records in sync with your other devices. The choice applies to this device only; set the others up separately." },
  optionName: { off: { zh: "Obsidian Sync", en: "Obsidian Sync" }, on: { zh: "Git", en: "Git" } },
  optionWhat: {
    off: { zh: "通过 Obsidian 的官方同步服务，在电脑与手机之间同步笔记和 Orbit 记录。需要在 Obsidian 的同步设置中启用“同步所有其他文件类型”。", en: "Syncs notes and Orbit records between computers and phones through Obsidian's own service. Requires “Sync all other types” in Obsidian's Sync settings." },
    on: { zh: "通过 Git 仓库自动提交、推送并拉取修改，同时保留完整的版本历史。仅支持电脑端，不能与 Obsidian Sync 同时用作同步通道。", en: "Commits, pushes, and pulls changes through a Git repository and keeps the full version history. Available on computers only; it cannot run alongside Obsidian Sync as a second channel." },
  },
  words: [
    { zh: "Git 同步 自动提交 推送 拉取 GitHub", en: "git sync commit push pull github" },
    { zh: "另一台电脑看不到我的修改", en: "my other computer doesn't show my changes" },
  ],
  says: {
    on: { zh: "这台设备{通过 Git} 收发修改。", en: "This computer sends and receives changes {through Git}." },
    off: { zh: "这台设备{不用 Git} 收发修改。", en: "This computer {doesn't use Git} to send or receive changes." },
  },
});

export const syncChanged = signal<null>({
  id: "sync.changed", feature: "sync.events-and-api", name: { zh: "同步情况有变化", en: "The state of sync changed" },
  replaces: ["team/orbit-sync/event/orbit-sync:changed"],
});

const words = shape({ zh: text(500), en: text(500) }), says = orNull(words);
const path = text(4_000, { zh: "仓库内的文件路径", en: "Path of the file in the vault" });

const nowName = { zh: "立即收发修改", en: "Send and fetch changes now" } as const satisfies Name;
export const syncNow = operation({
  id: "sync.now", feature: "sync.control-commands", does: "reach", agent: "may", uses: [transport], when: { device: "computer" },
  name: nowName,
  what: { zh: "收取别处的修改，发出这里等待的修改，完成后说明结果。", en: "Brings in what others changed, sends what waits here, and says how it ended." },
  input: shape({}),
  output: shape({ phase: one(phases), waiting: whole(0, Number.MAX_SAFE_INTEGER), held: whole(0, Number.MAX_SAFE_INTEGER), says }),
  says: (_, language) => nowName[language],
  replaces: ["team/orbit-sync/operation/sync.now"],
  example: { input: {} },
});

const head = text(64, { zh: "刚才查看的本地分支提交编号", en: "The local commit just shown" });
const ownCommits = shape({ head, reason: one(heldReasons), kept: flag() });
export type OwnCommits = Of<typeof ownCommits>;

const keepName = { zh: "保留我的分支", en: "Keep my branch" };
export const keepBranch = operation({
  id: "sync.keep-branch", feature: "sync.exact-commit", does: "reach", agent: "asks", uses: [transport], when: { device: "computer" },
  name: keepName,
  what: { zh: "让此分支保留本地提交，不再为这次提交询问。仍可在同步页选择重新跟随。", en: "Keep these commits on this branch without asking again. You can still choose Follow again on the sync page." },
  input: shape({ head }), output: shape({ accepted: flag() }),
  says: (_, language) => keepName[language],
  example: { input: { head: "a".repeat(40) } },
});

const followName = { zh: "重新跟随", en: "Follow again" };
export const followAgain = operation({
  id: "sync.follow-again", feature: "sync.exact-commit", does: "reach", agent: "asks", uses: [transport], when: { device: "computer" },
  name: followName,
  what: { zh: "把本地提交另存为 orbit-kept- 开头的分支，让当前分支和暂存区跟随共享版本。不改动任何文件。", en: "Save your commits on a branch named orbit-kept-… and move the current branch and index to the shared version. No files change." },
  input: shape({ head }), output: shape({ accepted: flag() }),
  says: (_, language) => followName[language],
  example: { input: { head: "a".repeat(40) } },
});

export const syncStatus = operation({
  id: "sync.status", feature: "sync.delivery-status", does: "read", agent: "may",
  name: { zh: "了解同步进度", en: "See what is in step" },
  what: { zh: "说明这台设备用什么同步、修改是否已发出、为什么停下、有几项等人决定；也可以只问一个文件到了哪里。", en: "Says what keeps this device in step, whether its changes are out, why it stopped and how many things wait for a person; or where one file has arrived." },
  input: shape({ file: maybe(path) }),
  output: shape({
    by: list(one("git", "obsidian-sync"), 2),
    phase: one(phases), waiting: whole(0, Number.MAX_SAFE_INTEGER), since: orNull(moment()), says, cause: orNull(one(...stopCauses)),
    file: orNull(shape({ at: one(places), says })), ownCommits: orNull(ownCommits),
    held: whole(0, Number.MAX_SAFE_INTEGER), asks: whole(0, Number.MAX_SAFE_INTEGER), conflicts: maybe(whole(0, Number.MAX_SAFE_INTEGER)),
  }),
  refuses: { missing: { zh: "找不到这个文件", en: "There is no such file." } },
  replaces: ["team/orbit-sync/operation/sync.status"],
  example: { input: { file: "Plan.md" } },
});

const heldFile = shape({
  path, why: one(heldReasons), says: words,
  version: text(200, { zh: "两边内容的编号，选择时原样交回", en: "Names both contents; hand it back with the choice" }), actions: list(one(heldActions), 2),
});
export type HeldBack = Of<typeof heldFile>;
export const heldPage = 100;
export const syncHeld = operation({
  id: "sync.held", feature: "sync.skipped-files", does: "read", agent: "may", uses: [transport], when: { device: "computer" },
  name: { zh: "列出没有同步的文件", en: "List the files that aren't in step" },
  what: { zh: "列出留在这台设备上的文件、各自的原因和可以做的选择，每次最多 100 个。", en: "Lists the files that stay on this device, why, and what can be chosen for each, 100 at a time." },
  input: shape({ offset: maybe(whole(0, Number.MAX_SAFE_INTEGER, { zh: "跳过前面多少个文件", en: "How many files to skip" })) }),
  output: shape({ total: whole(0, Number.MAX_SAFE_INTEGER), files: list(heldFile, heldPage) }),
  example: { input: {} },
});

export const syncChoose = operation({
  id: "sync.choose", feature: "sync.skipped-files", does: "reach", agent: "asks", uses: [transport], when: { device: "computer" },
  name: { zh: "选择保留哪个版本", en: "Choose which version stays" },
  what: { zh: "对一个没有同步的文件，发出这里的版本，或采用另一个版本。只对刚看过的版本生效。", en: "For a file that isn't in step, sends the version here or uses the other one. It applies only to the versions just shown." },
  input: shape({ path, version: text(200, { zh: "刚看过的版本", en: "The version just shown" }), action: one(heldActions) }),
  output: shape({ accepted: flag() }),
  says: ({ path, action }, language) => heldActions[action][language] + (language === "zh" ? "：" : ": ") + path,
  example: { input: { path: "Plan.md", version: "reviewed", action: "send" } },
});

export const syncPage = view({
  id: "sync.page", feature: "sync.panel", name: { zh: "同步", en: "Sync" }, icon: "refresh-cw", place: "main", rank: 80,
});
export const openSync = operation({
  id: "sync.open", feature: "sync.panel", does: "read", agent: "may", uses: [surroundings],
  name: { zh: "查看同步状态", en: "Show the state of sync" },
  what: { zh: "打开同步页，查看修改是否已发出、哪些文件没有同步，以及现在可以做什么。", en: "Opens the page that shows whether changes are out, which files aren't in step and what can be done." },
  input: shape({}), output: shape({ shown: one("here", "offered") }),
});
export const syncItem = give(statusItems, {
  id: "sync.status-item", feature: "sync.status-bar",
  data: { id: "sync.status-item", feature: "sync.status-bar", name: { zh: "同步状态", en: "State of sync" }, icon: "refresh-cw", opens: syncPage },
});
export const syncState = settingsPart({
  id: "sync.state", feature: "sync.delivery-status",
  name: { zh: "Git 同步状态", en: "Git sync status" },
  icon: "refresh-cw", at: "sync/method", order: 20, when: { device: "computer" },
});

export const syncModule = contract({
  id: "sync",
  name: { zh: "同步与备份", en: "Sync and backup" },
  what: { zh: "让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。", en: "Keeps the devices of one vault in step and says truthfully where each file has arrived." },
  settings: [gitCarries],
  signals: [syncChanged],
  needs: [docmodelModule], reads: [registeredFiles], collections: conflictCollections, events: conflictEvents,
  operations: {
    syncChoose, followAgain, syncHeld, importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo,
    keepBranch, keepConflictReceipt, listConflicts, syncNow, openSync, readConflict, recordConflict, resolveFileConflict,
    showConflicts, syncStatus,
  },
  gives: [
    conflictNotes, conflictWaiting, conflictAuthority, conflictDialog, ...conflictWays, conflictHistory,
    command(openSync, { replaces: ["team/orbit-sync/command/open-status"] }), syncPage,
    command(syncNow, { id: "sync.run", name: { zh: "立即同步", en: "Sync now" }, input: {}, replaces: ["team/orbit-sync/command/sync-now"] }),
    command(showConflicts, { input: {} }), syncState, syncItem,
  ],
});
