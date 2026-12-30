import {
  collection, command, contract, flag, give, list, maybe, moment, one, operation, orNull, point, service, setting, settingsPart, shape, signal, statusItems, text, view, whole,
  writes, type AnyOperation, type Context, type Name, type Of, type Service, type Speaker,
} from "../kernel/index.ts";
import {
  conflictAuthority, conflictCollections, conflictDialog, conflictEvents, conflictHistory, conflictNotes, conflictWaiting,
  conflictWays, keepConflictReceipt, listConflicts, oldConflictWriter, readConflict, recordConflict, resolveFileConflict,
  showConflicts, type JoinConflicts,
} from "./conflict.ts";
import { docmodelModule } from "./docmodel.ts";
import { registeredFiles } from "./document.ts";
import { guardReasons, type Guard, type IncomingHoldInfo } from "./guard.ts";
import { waiting } from "./inbox.ts";
import { obsidianSync } from "./obsidian-sync.ts";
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
  readonly apart?: boolean;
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

export interface IncomingComparison {
  readonly path: string;
  readonly version: string;
  readonly local: string | null;
  readonly incoming: string | null;
  readonly base: string | null;
  readonly binary: boolean;
  readonly info: IncomingHoldInfo;
}
export interface Transport {
  readonly state: CarrierState;
  watch(told: () => void): () => void;
  held(): Iterable<readonly [path: string, why: HeldWhy]>;
  choices(path: string): { readonly version: string; readonly actions: readonly HeldAction[] } | null;
  choose(path: string, version: string, action: HeldAction, signal: AbortSignal): Promise<boolean>;
  incomingDetails?(path: string): IncomingHoldInfo | null;
  compare?(path: string, signal: AbortSignal): Promise<IncomingComparison | null>;
  keepBranch(head: string, signal: AbortSignal): Promise<boolean>;
  followAgain(head: string, signal: AbortSignal): Promise<boolean>;
  place(path: string): FilePlace | null;
  ignored?(path: string, signal?: AbortSignal): Promise<boolean | null>;
  use(...choice: [on: true, guard: Guard, receive?: (paths: readonly string[]) => Promise<void>] | [on: false, guard: null]): void;
  nudge(): void;
  now(signal: AbortSignal): Promise<void>;
  suspend(on: boolean): void;
  drained(): Promise<void>;
}
export const transport: Service<Transport> = service<Transport>("transport", {
  zh: "手机和平板没有 Git，请用 Obsidian Sync 同步", en: "Phones and tablets have no Git; use Obsidian Sync there",
}, ["sync", "guard"]);

export const gitCarries = setting({
  id: "sync.git", feature: "sync.method-choice", type: flag(), normal: false, for: "device", level: "main", agent: "asks", when: { device: "computer" },
  at: "sync/method", order: 10,
  name: { zh: "Git 同步", en: "Git sync" },
  what: { zh: "在这台设备上通过 Git 自动提交、推送和拉取修改。关闭此项不会开启 Obsidian Sync，也不会关闭单独设置的 Git 实时备份。", en: "Automatically commit, push and pull changes through Git on this device. Turning this off does not enable Obsidian Sync or turn off a separate live Git backup." },
  words: [
    { zh: "Git 同步 自动提交 推送 拉取 GitHub", en: "git sync commit push pull github" },
    { zh: "另一台电脑看不到我的修改", en: "my other computer doesn't show my changes" },
  ],
  says: {
    on: { zh: "这台设备已{开启 Git 同步}。", en: "Git sync is {on} for this device." },
    off: { zh: "这台设备已{关闭 Git 同步}。", en: "Git sync is {off} for this device." },
  },
});

export const syncChanged = signal<null>({
  id: "sync.changed", feature: "sync.events-and-api", name: { zh: "同步情况有变化", en: "The state of sync changed" },
  replaces: ["team/orbit-sync/event/orbit-sync:changed"],
});

const words = shape({ zh: text(500), en: text(500) }), says = orNull(words);
const path = text(4_000, { zh: "仓库内的文件路径", en: "Path of the file in the vault" });

const nowName = { zh: "立即收发修改", en: "Send and fetch changes now" } as const satisfies Name;
const ticket = text(120, { zh: "批次编号", en: "Batch ID" });
const batch = shape({ operation: text(200), for: words });
export const stops = collection({
  id: "sync.stops", feature: "sync.holds", place: "device",
  name: { zh: "本机暂缓同步的操作", en: "Operations holding sync on this device" },
  key: { token: ticket }, fields: { ...batch.fields, since: maybe(moment()), until: maybe(moment()), left: flag() },
  replaces: ["team/orbit-sync/record/.git/orbit-sync.pause"],
});
const setStop = writes(stops, { create: true, fields: ["operation", "for", "since", "until", "left"] });
const removeStop = writes(stops, { delete: true });
const held = shape({ token: ticket });

export const recordHold = operation({
  id: "sync.record-hold", feature: "sync.holds", does: "write", silent: true, agent: "never",
  name: { zh: "记录暂缓同步的批次", en: "Record a batch that holds sync" },
  what: { zh: "在本机保留批次信息，以便中断后继续。", en: "Keeps a local record so this batch can resume after an interruption." },
  input: batch, output: held, writes: [setStop],
});
export const syncHold = operation({
  id: "sync.hold", feature: "sync.holds", does: "reach", stays: "here", agent: "may",
  name: { zh: "暂缓同步一批修改", en: "Hold sync for a batch of changes" },
  what: { zh: "记录操作并等待当前同步结束。整批修改完成后用返回的编号继续同步。", en: "Records the operation and waits for the current sync to finish. Release the returned ID when the batch is complete." },
  input: batch, output: held, says: (input, language) => input.for[language],
});
const releaseInput = shape({ token: ticket, unfinished: maybe(flag()) });
export const endHold = operation({
  id: "sync.end-hold", feature: "sync.holds", does: "write", silent: true, agent: "never",
  name: { zh: "核对并结束暂缓的批次", en: "Verify and close the held batch" },
  what: { zh: "仅当本机的批次版本仍相同时才会结束。", en: "Closes the local batch only if its revision still matches." },
  input: releaseInput, writes: [removeStop, writes(stops, { fields: ["left"] })],
});
export const syncRelease = operation({
  id: "sync.release", feature: "sync.holds", does: "reach", agent: "may",
  name: { zh: "结束暂缓同步的批次", en: "Finish a batch of changes" },
  what: { zh: "仅结束指定批次。未完成的批次继续暂缓同步。", en: "Releases only this batch. An unfinished batch continues to hold sync." },
  input: releaseInput, says: (_, language) => language === "zh" ? "结束暂缓同步的批次" : "Finish a held sync batch",
});
export const syncPause = operation({
  id: "sync.pause", feature: "sync.control-commands", does: "write", silent: true, agent: "may", when: { device: "computer" },
  name: { zh: "暂停同步", en: "Pause sync" },
  what: { zh: "暂停本机的 Git 同步。未指定分钟数时，需要手动继续。", en: "Pauses Git sync here. Omit the number of minutes to pause until you resume." },
  input: shape({ minutes: maybe(whole(1, 10_080)) }), writes: [setStop],
  replaces: ["team/orbit-sync/operation/sync.pause"],
});
export const syncResume = operation({
  id: "sync.resume", feature: "sync.control-commands", does: "write", silent: true, agent: "may", when: { device: "computer" },
  name: { zh: "继续同步", en: "Resume sync" },
  what: { zh: "继续本机暂停的同步，不影响尚未完成的批次。", en: "Resumes Git sync here without releasing unfinished batches." },
  input: shape({}), writes: [writes(stops, { fields: ["since", "until"] })],
  replaces: ["team/orbit-sync/operation/sync.resume"],
});
export const syncSettle = operation({
  id: "sync.settle", feature: "sync.settled-check", does: "reach", agent: "may",
  name: { zh: "检查同步是否完成", en: "Check that sync has finished" },
  what: { zh: "在归档、移动或删除前同步，并说明还有哪些修改在等待。", en: "Syncs before an archive, move or deletion and explains what is still waiting." },
  input: shape({}), output: shape({ settled: flag(), says }),
  says: (_, language) => language === "zh" ? "检查同步是否完成" : "Check that sync has finished",
});
const paused = shape({ since: moment(), until: orNull(moment()), long: flag() });
const holds = list(shape({ ...batch.fields, token: ticket, interrupted: flag() }), 128);

export const settingsUnavailable = "unavailable";
export interface SyncDevice {
  inspect(): Promise<string | null>;
  preserve(version: string): Promise<void>;
}
export const syncDevice = service<SyncDevice>("sync.device", {
  zh: "暂时无法读取本机同步设置。", en: "Cannot read sync settings on this device.",
}, ["sync"]);
export const decisions = collection({
  id: "sync.decisions", feature: "sync.damaged-device-choice", place: "device",
  name: { zh: "本机同步设置的恢复选择", en: "Local sync recovery choices" },
  key: { id: text(16) }, fields: { version: text(128) },
  replaces: ["team/orbit-sync/record/<config>/plugins/orbit-sync/device.json"],
});
export const recordChoice = operation({
  id: "sync.record-choice", feature: "sync.damaged-device-choice", does: "write", silent: true, agent: "never",
  name: { zh: "保存本机同步选择", en: "Remember the sync choice here" },
  what: { zh: "记录已检查的旧设置版本，不修改旧文件。", en: "Records the version of the settings you reviewed without changing the old file." },
  input: shape(decisions.fields), writes: [writes(decisions, { create: true, fields: ["version"] })],
});
export const chooseDevice = operation({
  id: "sync.choose-device", feature: "sync.damaged-device-choice", does: "reach", stays: "here", agent: "asks", when: { device: "computer" },
  name: { zh: "重新选择本机同步方式", en: "Choose sync again on this device" },
  what: { zh: "保留损坏的设置副本，然后保持关闭或启用 Git 同步。", en: "Keeps a copy of damaged settings, then leaves sync off or enables Git sync." },
  input: shape({ enabled: flag() }), output: shape({ enabled: flag() }),
  says: ({ enabled }, language) => language === "zh" ? enabled ? "开启 Git 同步" : "保持关闭" : enabled ? "Enable Git sync" : "Keep sync off",
});

export const syncNow = operation({
  id: "sync.now", feature: "sync.control-commands", does: "reach", agent: "may", uses: [transport], when: { device: "computer" },
  name: nowName,
  what: { zh: "收取别处的修改，发出这里等待的修改，完成后说明结果。", en: "Brings in what others changed, sends what waits here, and says how it ended." },
  input: shape({}),
  output: shape({ phase: one(phases), apart: maybe(flag()), waiting: whole(0, Number.MAX_SAFE_INTEGER), held: whole(0, Number.MAX_SAFE_INTEGER), says }),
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
    paused: maybe(paused), holds: maybe(holds), damaged: maybe(flag()), teamGit: maybe(words),
    by: list(one("git", "obsidian-sync"), 2),
    phase: one(phases), apart: maybe(flag()), waiting: whole(0, Number.MAX_SAFE_INTEGER), since: orNull(moment()), says, cause: orNull(one(...stopCauses)),
    file: orNull(shape({ at: one(places), says })), ownCommits: orNull(ownCommits),
    held: whole(0, Number.MAX_SAFE_INTEGER), asks: whole(0, Number.MAX_SAFE_INTEGER), conflicts: maybe(whole(0, Number.MAX_SAFE_INTEGER)),
    rightsPending: maybe(whole(1, Number.MAX_SAFE_INTEGER, {
      en: "Arriving changes waiting for Orbit to verify the team’s edit rules", zh: "正在等待 Orbit 核实团队编辑规则的到达修改数量",
    })),
  }),
  refuses: { missing: { zh: "找不到这个文件", en: "There is no such file." } },
  replaces: ["team/orbit-sync/operation/sync.status"],
  example: { input: { file: "Plan.md" } },
});

const incomingDetail = shape({
  author: orNull(text(80)),
  authorName: words,
  rule: orNull(text(1_000)),
  commit: text(80),
  at: moment(),
  kind: one("edit", "create", "delete", "move"),
  from: orNull(text(1_000)),
  because: orNull(text(1_000)),
  canDecide: flag(),
});
const heldFile = shape({
  path, why: one(heldReasons), says: words,
  version: text(200, { zh: "两边内容的编号，选择时原样交回", en: "Names both contents; hand it back with the choice" }), actions: list(one(heldActions), 2),
  incoming: maybe(incomingDetail),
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

export const syncCompareHeld = operation({
  id: "sync.compare-held", feature: "sync.skipped-files", does: "read", agent: "may", uses: [transport], when: { device: "computer" },
  name: { zh: "对比未同步的到达修改", en: "Compare a held incoming change" },
  what: { zh: "查看本地保留版本与到达版本的差异、作者、规则和提交编号。", en: "Shows the local copy, the arriving version, the proven author, the rule and the commit of a held incoming change." },
  input: shape({ path }),
  output: shape({
    path,
    version: text(200),
    local: orNull(text(2_000_000)),
    incoming: orNull(text(2_000_000)),
    base: orNull(text(2_000_000)),
    binary: flag(),
    detail: incomingDetail,
  }),
  refuses: { missing: { zh: "找不到这项等待核对的到达修改。", en: "There is no held incoming change at this path." } },
});

export const syncChoose = operation({
  id: "sync.choose", feature: "sync.skipped-files", does: "reach", agent: "asks", uses: [transport], when: { device: "computer" },
  name: { zh: "选择保留哪个版本", en: "Choose which version stays" },
  what: { zh: "对一个没有同步的文件，发出这里的版本，或采用另一个版本。只对刚看过的版本生效。", en: "For a file that isn't in step, sends the version here or uses the other one. It applies only to the versions just shown." },
  input: shape({ path, version: text(200, { zh: "刚看过的版本", en: "The version just shown" }), action: one(heldActions) }),
  output: shape({ accepted: flag() }),
  says: ({ path, action }, language) => heldActions[action][language] + (language === "zh" ? "：" : ": ") + path,
  saysField: "path",
  example: { input: { path: "Plan.md", version: "reviewed", action: "send" } },
});

export const takeHeld = operation({
  id: "sync.take-held", feature: "sync.skipped-files", does: "reach", agent: "asks", uses: [transport], when: { device: "computer" },
  name: { zh: "批量采用另一版本", en: "Take the other versions" },
  what: { zh: "先在本机保留原文，再逐个采用另一版本。仅处理因权限暂留且已查看的版本；遇到变化立即停止。", en: "Keep each local copy before taking the other version. Applies only to reviewed permission holds. Stop on the first change." },
  input: shape({ files: list(shape({ path, version: text(200) }), heldPage) }),
  output: shape({ done: whole(0, heldPage), stopped: orNull(path) }),
  says: ({ files }, language) => language === "zh" ? `对 ${files.length} 个文件采用另一版本` : `Take the other version of ${files.length} files`,
});

export const editing = collection({
  id: "sync.editing", feature: "sync.presence-editing",
  name: { zh: "最近编辑的章节", en: "Recently edited sections" },
  key: { writer: text(100) },
  fields: { note: text(100), section: text(160), edited: maybe(moment()), agent: text(80) },
  quiet: ["note", "section", "edited", "agent"],
});
export const markEditing = operation({
  id: "sync.mark-editing", feature: "sync.presence-editing", does: "write", agent: "may",
  name: { zh: "更新编辑提示", en: "Update the editing indicator" },
  what: { zh: "仅在本机实际编辑了可共享的笔记后更新提示，不锁定文件。", en: "Updates the indicator only after a local edit to a shareable note. It never locks the file." },
  input: shape({ path }), writes: [writes(editing, { create: true, fields: ["note", "section", "edited", "agent"] })],
  says: (_, language) => language === "zh" ? "更新编辑提示" : "Update the editing indicator",
});
export const syncPresence = operation({
  id: "sync.presence", feature: "sync.presence-editing", does: "read", agent: "may",
  name: { zh: "查看谁在编辑", en: "See who is editing" },
  what: { zh: "查看最近三分钟在其他设备或由智能体编辑过的章节。", en: "Shows sections edited on other devices or by agents in the last three minutes." },
  input: shape({ path }),
  output: shape({ people: list(shape({ name: words, section: text(160), otherDevice: flag(), agent: flag(), at: moment() }), 200) }),
});
export const editingItem = give(statusItems, {
  id: "sync.editing-item", feature: "sync.presence-editing",
  data: { id: "sync.editing-item", feature: "sync.presence-editing", name: { zh: "正在编辑", en: "Editing now" }, icon: "pencil" },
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

export interface SyncBoundary {
  settle(signal: AbortSignal): Promise<{ settled: boolean; says: Name | null }>;
  pending(operation: string): () => void;
}
export const syncBoundary = point<Record<string, never>, SyncBoundary>({
  id: "sync.boundary", feature: "sync.settled-check", name: { zh: "大批修改前的同步检查", en: "Sync checks before batch changes" },
});

export const syncModule = contract({
  id: "sync",
  name: { zh: "同步与备份", en: "Sync and backup" },
  what: { zh: "让同一仓库的多台设备保持一致，并如实说明每个文件到了哪里。", en: "Keeps the devices of one vault in step and says truthfully where each file has arrived." },
  alarms: true, uses: [obsidianSync], collections: [...conflictCollections, decisions, editing, stops],
  points: [syncBoundary],
  settings: [gitCarries],
  signals: [syncChanged],
  needs: [docmodelModule], reads: [registeredFiles], events: conflictEvents,
  operations: {
    syncChoose, chooseDevice, syncCompareHeld, endHold, followAgain, syncHeld, syncHold, importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo,
    keepBranch, keepConflictReceipt, listConflicts, markEditing, syncNow, openSync, syncPause, syncPresence, readConflict,
    recordChoice, recordConflict, recordHold, syncRelease, resolveFileConflict, syncResume, syncSettle, showConflicts, syncStatus, takeHeld,
  },
  gives: [
    give(syncBoundary, { id: "sync.boundary", feature: "sync.settled-check", data: {} }),
    conflictNotes, conflictWaiting, conflictAuthority, conflictDialog, ...conflictWays,
    editingItem, conflictHistory,
    command(openSync, { replaces: ["team/orbit-sync/command/open-status"] }), syncPage,
    command(syncPause, { input: {}, replaces: ["team/orbit-sync/command/pause-sync"] }),
    command(syncResume, { input: {}, replaces: ["team/orbit-sync/command/resume-sync"] }),
    give(waiting, { id: "sync.rules-waiting", feature: "sync.skipped-files", data: {}, when: { workspace: "team", device: "computer" } }),
    command(syncNow, { id: "sync.run", name: { zh: "立即同步", en: "Sync now" }, input: {}, replaces: ["team/orbit-sync/command/sync-now"] }),
    command(showConflicts, { input: {} }), syncState, syncItem,
  ],
});

export async function withSyncHold<T>(context: Context, caller: Speaker, operation: string, reason: Name, work: () => Promise<T>): Promise<T> {
  if (!context.isOn(syncModule)) return work();
  const { out: { token } } = await caller.call(syncHold, { operation, for: reason });
  let complete = false;
  try {
    const result = await work();
    complete = true;
    return result;
  } finally {
    if (!caller.signal.aborted) await caller.call(syncRelease, { token, unfinished: !complete });
  }
}
