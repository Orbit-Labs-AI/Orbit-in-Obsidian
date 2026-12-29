import {
  collection, command, contract, dialog, digest, flag, give, key, list, maybe, moment, one, operation, orNull, point, service, shape, signal, statusItems, text, whole, writes,
  type Key, type Of, type Operation, type Rec, type Words,
} from "../kernel/index.ts";
import { oldKinds, type OldDevice, type RecordHost } from "./old-records.ts";

// Which version runs: one list, a restart, the way back

export type LegacyEdition = "team" | "personal" | "mixed" | "none";
export interface HotkeySpec {
  readonly modifiers: readonly string[];
  readonly key: string;
}

export type HotkeysMap = Readonly<Record<string, readonly HotkeySpec[]>>;

const stores = {
  team: { zh: "团队版", en: "Team" }, personal: { zh: "个人版", en: "Personal" }, mixed: { zh: "团队版和个人版", en: "Team and Personal" },
} as const satisfies Record<string, Words>;
export type OldStore = keyof typeof stores;

/**
 * One press of the person that outlives the window it was made in: for the one run after the reload and, with `late`, for what
 * colleagues on the old version still write. The host keeps it on this device and makes a press of it for `transfer.start` on
 * this store, for this person, and for nothing else. It answers no question.
 */
export interface Yes {
  readonly person: string;
  readonly store: OldStore;
  readonly at: string;
  readonly late: boolean;
}
/** Then the page asks again whether late records shall go on coming over. */
export const yesLasts = 30 * 86_400_000;

export interface Kept {
  list?: string[];
  added?: HotkeysMap;
  sources?: string[];
  /** The login that the old version had confirmed at GitHub. Only a running old version can tell, so the press writes it down. */
  login?: string;
  yes?: Yes;
}

/**
 * Who may go now. dev.23 brings a plugin from a maintainer's list to every device of the team, and takes one off that a member
 * has installed himself. So a maintainer goes first, and the others find his work when they come.
 */
export type Turn =
  | { readonly is: "now" }
  | { readonly is: "after"; readonly maintainers: readonly string[] };

/** What has to hold before the switch is offered, answered without a kernel and asked again at the press. */
export interface TransferSupport {
  recordsReady?(): boolean;
  carrierReady?(): boolean;
  allSent?(): boolean;
  listIsLocal?(): boolean;
  carrierRunning?(): boolean;
  /** From the maintainers of `guard`: yes, no or unknown, and unknown waits like no. Alone it is always now. */
  turn?(): Promise<Turn>;
  /** What lies in this vault and nobody in this build reads, in words, such as the edit rules of a team. While something is named, the switch is not offered. */
  unread?(): Promise<readonly Words[]>;
}

export interface DeviceFiles {
  readonly build: string;
  local(key: string): string | null;
  read(path: string): Promise<string | null>;
  list(folder: string): Promise<readonly string[]>;
}
export interface TransferHost {
  readonly versions?: DeviceFiles;
  inspect(): Promise<{ installed: string[]; carrierRunning: boolean }>;
  open(): void;
  handback(): Promise<void>;
}

export const transferHost = service<TransferHost>("transfer.host", {
  en: "Legacy plugin management is not available on this device.",
  zh: "这台设备无法管理旧版插件。",
});

export const handback = operation({
  id: "transfer.handback", feature: "transfer.handoff-journal",
  does: "reach", agent: "never", uses: [transferHost],
  name: { zh: "切回旧版插件", en: "Switch back to legacy plugins" },
  what: { zh: "恢复这台设备原来的插件列表并重新加载 Obsidian。", en: "Restore this device’s plugin list and reload Obsidian." },
  input: shape({}), output: shape({}),
  says: (_, language) => language === "zh" ? "切回旧版插件" : "Switch back to legacy plugins",
});

export const inspect = operation({
  id: "transfer.inspect", feature: "transfer.plugin-takeover",
  does: "read", agent: "may", uses: [transferHost],
  name: { zh: "检查旧版插件和同步状态", en: "Check legacy plugins and sync status" },
  what: { zh: "列出已安装的旧版插件，检查新版同步是否运行。", en: "List installed legacy plugins and check whether Orbit sync is running." },
  input: shape({}), output: shape({ installed: list(text(80), 32), carrierRunning: flag() }),
});

export const openTransfer = operation({
  id: "transfer.open",
  feature: "transfer.plugin-takeover",
  does: "read",
  agent: "may",
  uses: [transferHost],
  name: { zh: "查看旧版插件", en: "Review legacy plugins" },
  what: { zh: "打开旧版插件接管状态与预览窗口。", en: "Opens the legacy plugin takeover status and preview dialog." },
  input: shape({}),
  output: shape({ shown: flag() }),
});

// What the old version has left, read only

/** A device of the old version, by its file in `state/devices` and the newest thing it wrote. Alone only this device. */
export interface OldDeviceSeen {
  readonly device: string;
  readonly login: string | null;
  readonly build: string;
  readonly seen: string | null;
}

export interface OldVersion {
  /** The old store as its readers see it; null where no old version has been. The module adds what it counts and reports. */
  records(signal: AbortSignal): Promise<{ readonly store: OldStore; readonly host: Omit<RecordHost, "progress" | "report"> } | null>;
  /** A shared file by its place in the newer layout, such as `Collaboration/team/team.json`, wherever this vault keeps it. */
  read(path: string): Promise<string | null>;
  devices(): Promise<readonly OldDeviceSeen[]>;
  /** Tells when old files have come and then rested. The vault says so; there is no clock that looks. */
  watch(rested: (paths: readonly string[]) => void): () => void;
  yes(): Promise<Yes | null>;
  /** Null takes it back. */
  keep(yes: Yes | null): Promise<void>;
}
const noOld = { zh: "这台设备上没有旧版 Orbit 的内容。", en: "No old Orbit has left anything on this device." };
export const oldVersion = service<OldVersion>("transfer.old-version", noOld, ["transfer", "inbox"]);
/** For the modules whose own things lie on this device; each names it in `uses` of its `take-over`. */
export const oldDevice = service<OldDevice>("transfer.old-device", noOld, "named");
/** A key that the old version keeps in the key store of the system, by its old name. Read once, after a press, for `forge` alone. */
export const oldSecret = service<{ get(id: string): Promise<string | null> }>("transfer.old-secret", {
  zh: "这台设备上没有旧版保存的密钥。", en: "The old version keeps no key on this device.",
}, ["forge"]);

// What comes over: the records that everybody shares

const words = shape({ zh: text(500), en: text(500) });
const many = (zh: string, en: string) => whole(0, 10_000_000, { zh, en });
export const counted = shape({
  kind: text(80, { zh: "哪一类记录，如 task.tasks", en: "The kind of record, such as task.tasks" }),
  seen: many("旧版里有多少", "How many the old version has"), here: many("这里已有多少", "How many are here now"),
  added: many("这一次新写入多少", "How many this run has written"), deleted: many("旧版里已删除的", "Deleted in the old version"),
  waiting: many("还缺文件，或等人决定", "Waiting for a file or for a person"), unread: many("读不出来的", "That cannot be read"),
});
export type Counted = Of<typeof counted>;

const run = key("run", { zh: "哪一次接管", en: "Which run" });
/** One record for each run, written by the device that ran it, so two maintainers who press at once make two and lose none. */
export const runs = collection({
  id: "transfer.runs", feature: "transfer.import-records", name: { zh: "从旧版接管的记录", en: "Runs that brought old records over" },
  key: { run },
  fields: {
    store: one(stores), began: maybe(moment()), ended: maybe(moment()),
    late: flag({ zh: "迁移之后旧版里新写的内容", en: "What an old Orbit wrote after the move" }),
    from: list(text(200), 200, { zh: "来自旧版里的哪些人", en: "The people of the old version from whom it came" }),
    counts: list(counted, 100),
  },
  quiet: ["ended", "from", "counts"],
});
export type Run = Rec<typeof runs>;
/** When this workspace moved: the beginning of the first run that brought it over. What an old Orbit wrote later is late. */
export const movedAt = (all: readonly Pick<Run, "began" | "late">[]): string | null =>
  all.flatMap(one => one.late || !one.began ? [] : one.began).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;

const settled = one({ both: { zh: "两份都保留", en: "Both are kept" }, left: { zh: "保持原样", en: "Left as it is" } });
const remark = key("remark", { zh: "哪一条说明", en: "Which remark" });
/** What needs somebody’s eyes, with the old words. It stays on the device of the person who ran the import, because his private records may be among them. */
export const remarks = collection({
  id: "transfer.remarks", feature: "transfer.quarantine-unreadable-note", name: { zh: "接管时需要查看的内容", en: "What the move left to look at" },
  place: "device", most: 5_000,
  key: { remark },
  fields: {
    store: one(["team", "personal"]), kind: text(80), is: text(40), says: words,
    path: maybe(text(4_096)), line: maybe(whole(1, 10_000_000)), endLine: maybe(whole(1, 10_000_000)), record: maybe(text(200)),
    words: text(20_000), cut: flag(), private: flag(), at: maybe(moment()), settled: maybe(settled),
  },
});
export type Remark = Rec<typeof remarks>;
/** The same for the same trouble in a later run, so that what somebody has settled stays settled. Other words are another trouble. */
export const remarkOf = (one: Pick<Remark, "store" | "kind" | "is" | "path" | "line" | "record" | "words">): Key<"remark"> =>
  `remark:${digest(JSON.stringify([one.store, one.kind, one.is, one.path ?? "", one.line ?? 0, one.record ?? "", one.words]))}`;

export const transferChanged = signal<null>({
  id: "transfer.changed", feature: "transfer.import-records", name: { zh: "接管进度已更新", en: "The move has gone on" },
});

export const transferRefusals = {
  "nothing-old": { zh: "这个仓库里没有旧版 Orbit 的记录。", en: "This vault has no records of an old Orbit." },
  "maintainer-first": { zh: "团队的旧记录由一位维护者接管一次，其他人不需要再做。", en: "A maintainer brings the team’s old records over, once for everybody." },
  "sync-pending": { zh: "旧版的文件还没有同步完，完成后再试。", en: "Files of the old version are still on their way. Try again when they are here." },
  running: { zh: "接管正在进行。", en: "The move is already going on." },
} as const satisfies Record<string, Words>;

export const start = operation({
  id: "transfer.start", feature: "transfer.import-records", does: "reach", imports: true, agent: "never", uses: [oldVersion],
  name: { zh: "从旧版接管全部内容", en: "Bring everything over from the old version" },
  what: {
    zh: "把旧版里的任务、项目、讨论、决策、消息等连同作者和时间写进新版。旧文件一个字都不改；中断后再按一次就接着做，不会重复。",
    en: "Writes the tasks, projects, discussions, decisions, messages and the rest of the old version into this one, with their authors and dates. No old file is changed. After a break press again: it goes on and nothing comes twice.",
  },
  input: shape({
    trial: maybe(flag({ zh: "只数一遍，什么都不写", en: "Only count, write nothing" })),
    late: maybe(flag({ zh: "以后团队成员在旧版里新写的内容也自动接管", en: "Go on with what team members on the old version write later" })),
  }),
  progress: shape({ now: text(80), counts: list(counted, 100) }),
  output: shape({ run: orNull(run), whole: flag({ zh: "全部读完，没有中断", en: "Everything was read, without a break" }), counts: list(counted, 100), looks: whole(0, 5_000, { zh: "有几条需要查看", en: "How many need a look" }) }),
  refuses: transferRefusals,
  says: ({ trial }, language) => language === "zh" ? trial ? "数一数旧版里有什么" : "从旧版接管全部内容" : trial ? "Count what the old version has" : "Bring everything over from the old version",
});

export const stop = operation({
  id: "transfer.stop", feature: "transfer.import-records", does: "reach", agent: "may", uses: [oldVersion],
  name: { zh: "停止接管", en: "Stop bringing things over" },
  what: { zh: "结束正在进行的接管，以后也不再自动接管旧版里新写的内容。已经接管的都保留。", en: "Ends the run and no longer brings over by itself what the old version still writes. What has come over stays." },
  input: shape({}), output: shape({}),
  says: (_, language) => language === "zh" ? "停止从旧版接管" : "Stop bringing things over from the old version",
});

export const listRemarks = operation({
  id: "transfer.list-remarks", feature: "transfer.quarantine-unreadable-note", does: "read", agent: "may",
  name: { zh: "列出需要查看的内容", en: "List what needs a look" },
  what: { zh: "接管时读不出来、相互冲突或需要决定的旧内容，附原文、位置和原因。Agent 看不到私人内容，只会知道有几条。", en: "Old words that could not be read, contradict each other or need a decision, with their place and the reason. An agent sees no private ones, only how many there are." },
  input: shape({ settled: maybe(flag({ zh: "也列出已经处理的", en: "Those that are settled, too" })), after: maybe(remark), most: maybe(whole(1, 200)) }),
  output: shape({ remarks: list(shape({ remark, ...remarks.fields }), 200), private: whole(0, 5_000), next: orNull(remark) }),
});

export const updateRemark = operation({
  id: "transfer.update-remark", feature: "transfer.quarantine-unreadable-note", does: "write", silent: true, agent: "may",
  name: { zh: "标记为已处理", en: "Leave it as it is" },
  what: { zh: "看过了，不需要再提醒；旧文件不变。", en: "It has been looked at and is not shown again. The old file stays as it is." },
  input: shape({ remark }), writes: [writes(remarks, { fields: ["settled"] })],
});

export const keepBoth = operation({
  id: "transfer.keep-both", feature: "transfer.keep-both-tasks", does: "reach", imports: true, agent: "never", uses: [oldVersion],
  name: { zh: "两份都保留", en: "Keep both" },
  what: { zh: "旧版里同一个编号下有两份不同的内容：另一份以新的编号加入，已有的那份不变。", en: "The old version has two different things under one ID. The other one comes in under an ID of its own; the one that is here stays as it is." },
  input: shape({ remark }), output: shape({ record: text(200) }), refuses: transferRefusals,
  says: (_, language) => language === "zh" ? "旧版里编号相同的两份内容都保留" : "Keep both things that the old version had under one ID",
});

// What lies on this device only: drafts, choices, open tabs, marks

/** What one part of Orbit has taken over from this device, and what stays with its reason. A second call takes only what is new. */
export const taken = shape({
  taken: whole(0, 1_000_000), left: list(shape({ what: text(300), why: words }), 500),
});
export type Taken = Of<typeof taken>;

export interface DeviceTaker {
  readonly name: Words;
  /** `<module>.take-over`, silent about words: `left` names what stays, it never quotes it. */
  readonly take: Operation<Record<string, never>, Taken>;
}
/** Whoever finds something of his on this device gives an operation that takes it. `transfer` calls each once after the switch, and again when the person asks. */
export const deviceTakers = point<DeviceTaker>({
  id: "transfer.device-takers", feature: "transfer.plugin-takeover", name: { zh: "接管这台设备上的旧内容", en: "Takes over what lies on this device" },
});

export const things = collection({
  id: "transfer.things", feature: "transfer.plugin-takeover", name: { zh: "这台设备上已接管的内容", en: "What this device has taken over" }, place: "device",
  key: { taker: text(120) }, fields: { at: maybe(moment()), ...taken.fields },
});

export const retry = operation({
  id: "transfer.retry", feature: "transfer.plugin-takeover", does: "reach", agent: "may", uses: [oldVersion, oldDevice],
  name: { zh: "再次接管这台设备上的内容", en: "Take over what is on this device again" },
  what: { zh: "草稿、设置、已读和搁置标记、标签页等只在这台设备上的旧内容，再读一遍，只补上还没有的。旧的都保留。", en: "Reads drafts, settings, marks, open tabs and other old things of this device once more and adds only what is missing. The old ones stay." },
  input: shape({}), output: shape({ things: list(shape({ taker: text(120), name: words, ...taken.fields }), 50) }),
  says: (_, language) => language === "zh" ? "再次接管这台设备上的旧内容" : "Take over what the old version left on this device",
});

// Who has moved

const device = text(64, { zh: "哪台设备", en: "Which device" });
/** Each device writes its own, when it starts with another build. In a team everybody can read it; it says nothing that the old file did not say. */
const reportFields = {
  build: text(80), decisionFormat: whole(1, 1_000), came: maybe(moment()),
  old: list(text(64), 8, { zh: "旧记录里这台设备的编号", en: "The IDs of this device in old records" }),
};
const fields = ["build", "decisionFormat", "came", "old"] as const;
export const orbitDevices = collection({
  id: "transfer.devices", feature: "transfer.announce-build",
  name: { zh: "各设备运行的 Orbit 版本", en: "Orbit versions by device" },
  key: { device }, fields: reportFields, quiet: fields,
});
export const personalDevices = collection({
  id: "transfer.personal-devices", feature: "transfer.personal-device-id", place: "device",
  name: { zh: "这台设备的 Orbit 版本与旧编号", en: "Local Orbit version and previous device IDs" },
  key: { device }, fields: reportFields, quiet: fields,
});

export const setDevice = operation({
  id: "transfer.set-device", feature: "transfer.announce-build", does: "write", agent: "may", uses: [transferHost],
  name: { zh: "记下这台设备的版本", en: "Record this device’s version" },
  what: {
    zh: "记录这台设备的 Orbit 版本、支持的决策格式和旧版编号。没有变化时不写。",
    en: "Records the installed Orbit build, supported decision format and previous device ID. Writes only when these change.",
  },
  input: shape({}),
  writes: [writes(orbitDevices, { create: true, fields }), writes(personalDevices, { create: true, fields })],
  says: (_, language) => language === "zh" ? "记录这台设备的版本" : "Record this device’s version",
});

export const devicePlaces = {
  moved: { zh: "已切换", en: "Has moved" }, old: { zh: "仍在使用旧版", en: "Still on the old version" }, silent: { zh: "很久没有使用", en: "Not used for a long time" },
} as const satisfies Record<string, Words>;
const people = list(text(200), 1_000);
const teamInfo = shape({
  tieBreaker: text(80), decisionFormat: whole(1, 2), decisionFormatBy: text(80), decisionFormatAt: orNull(moment()),
  changedBy: text(80), changedAt: orNull(moment()), maintainers: people, decisionWaiting: people,
});
export type TeamInfo = Of<typeof teamInfo>;
const deviceInfo = shape({
  device, person: text(200), build: text(80), is: one(devicePlaces), seen: orNull(moment()), here: flag(),
  old: reportFields.old, decisionFormat: reportFields.decisionFormat, readsStore: flag(), recent: flag(),
});
export type DeviceInfo = Of<typeof deviceInfo>;
export const listDevices = operation({
  id: "transfer.list-devices", feature: "transfer.device-readiness", does: "read", agent: "may", uses: [transferHost],
  replaces: ["team/orbit-identity/operation/team.get"],
  name: { zh: "检查设备版本与迁移条件", en: "Check device versions and migration readiness" },
  what: {
    zh: "查看每台设备的版本和兼容性、尚未迁移的成员及团队决策设置。个人仓库只检查这台设备。",
    en: "Shows versions and compatibility, who has not moved yet, and team decision settings. Personal vaults check only this device.",
  },
  input: shape({}),
  output: shape({
    devices: list(deviceInfo, 1_000), waiting: people, storeWaiting: people, team: orNull(teamInfo),
    problems: list(text(4_096), 1_000),
  }),
});
export type DeviceSummary = Of<typeof listDevices.output>;

export const formatRefusals = {
  solo: { zh: "个人仓库没有团队决策格式。", en: "Personal vaults have no team decision format." },
  "not-ready": { zh: "设备尚未就绪。请在迁移详情中检查版本和无法读取的文件。", en: "Devices are not ready. Check versions and unreadable files in migration details." },
};
export const checkFormat = operation({
  id: "transfer.check-format", feature: "transfer.decision-format-readiness", does: "read", agent: "may", uses: [transferHost],
  name: { zh: "检查格式升级条件", en: "Check a format change" },
  what: {
    zh: "决策格式 2 要求每人至少有一台兼容设备。升级存储格式还要求近期使用的设备均兼容。",
    en: "Decision format 2 requires a compatible device per person. A store upgrade also requires every recently active device to be compatible.",
  },
  input: shape({ format: one(["decision", "store"]) }), output: shape({ ready: flag() }), refuses: formatRefusals,
});

// How it goes, in one answer for the dialog, the status line and an agent

export const states = {
  nothing: { zh: "没有旧版内容", en: "Nothing old here" }, waits: { zh: "等待开始", en: "Waits to begin" }, running: { zh: "正在接管", en: "Coming over" },
  stopped: { zh: "已中断", en: "Interrupted" }, done: { zh: "已全部接管", en: "Everything is here" },
} as const satisfies Record<string, Words>;
const told = shape({ run, by: orNull(text(200)), ...runs.fields });
export const transferStatus = operation({
  id: "transfer.status", feature: "transfer.import-records", does: "read", agent: "may", uses: [oldVersion],
  name: { zh: "查看迁移进度", en: "See how the move goes" },
  what: { zh: "旧版内容是否已接管、每一类有多少、谁在什么时候做的、有几条需要查看，以及以后新写的内容是否会自动接管。", en: "Whether the old records are here, how many of each kind, who brought them and when, how many need a look, and whether later ones come over by themselves." },
  input: shape({}),
  output: shape({
    is: one(states), store: orNull(one(stores)),
    waits: orNull(words, { zh: "在等什么", en: "What it waits for" }),
    now: orNull(shape({ kind: text(80), counts: list(counted, 100) })),
    first: orNull(told), later: list(told, 50, { zh: "之后自动接管的，最近的在前", en: "What came over later by itself, newest first" }),
    until: orNull(moment(), { zh: "自动接管到什么时候为止，之后会再问一次", en: "Until when later things come over by themselves; then it asks again" }),
    looks: whole(0, 5_000), things: retry.output.fields.things,
    stays: list(shape({ what: words, why: words }), 100, { zh: "留在旧位置、不接管的内容和原因", en: "What stays in its old place, and why" }),
  }),
});

export const moveDialog = dialog({
  id: "transfer.move", feature: "transfer.plugin-takeover", name: { zh: "从旧版迁移", en: "Move from the old version" }, icon: "arrow-right-left", size: "medium",
});
export const moveLine = give(statusItems, {
  id: "transfer.status-line", feature: "transfer.import-records",
  data: { id: "transfer.status-line", feature: "transfer.import-records", name: { zh: "迁移进度", en: "The move" }, icon: "arrow-right-left", opens: moveDialog },
});

/**
 * Where the old version kept something. `by` is the ID of the gift that takes it over (a reader in `oldKinds` or a `deviceTakers`),
 * `stays` says why it is left. The list is in `src/modules/transfer/places.ts`; whatever no line names is told as unknown.
 */
export type OldPlace = {
  readonly id: string;
  readonly name: Words;
  /** `event`: a kind of entity in the journal. `git`: below .git/orbit-sync. `storage`: Obsidian’s local storage, without the ID of the vault. */
  readonly in: "vault" | "event" | "plugins" | "git" | "storage" | "secret";
  readonly at: RegExp;
} & ({ readonly by: string; readonly stays?: never } | { readonly stays: Words; readonly by?: never });

/** Declared here, built by the pieces. Whoever does one moves it into `transferModule`, since a declaration without a handler does not compile. */
export const transferToBuild = {
  points: [oldKinds, deviceTakers],
  collections: [runs, remarks, things],
  operations: { start, stop, status: transferStatus, listRemarks, updateRemark, keepBoth, retry },
  gives: [moveDialog, moveLine],
} as const;

export const transferModule = contract({
  id: "transfer", fixed: true,
  name: { zh: "迁移", en: "Migration" },
  what: { zh: "检查旧版插件，或在重新加载后切回旧版。", en: "Check legacy plugins or switch back on reload." },
  alarms: true,
  collections: [orbitDevices, personalDevices],
  operations: { checkFormat, handback, inspect, listDevices, open: openTransfer, setDevice },
  gives: [command(openTransfer, { icon: "arrow-right-left" })],
  skill: {
    zh: "先用 transfer.inspect 查看旧版插件；切回由本人确认。",
    en: "Use transfer.inspect to check legacy plugins. Only the person can switch back.",
  },
});
