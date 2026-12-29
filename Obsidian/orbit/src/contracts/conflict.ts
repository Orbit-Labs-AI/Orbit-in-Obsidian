import {
  checked, collection, command, dialog, either, event, flag, give, key, list, maybe, moment, one, operation, orNull, service, shape, text, way, whole, writes,
  type By, type Eye, type Fields, type Key, type Name, type Of, type Revision, type Speaker, type Values,
} from "../kernel/index.ts";
import { recordRule } from "./access.ts";
import type { Guard } from "./guard.ts";
import { managedNotes } from "./docmodel.ts";
import { fileKey } from "./document.ts";
import { waiting } from "./inbox.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import type { CarrierPort, HeldWhy } from "./sync.ts";

export async function checksum(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
}
export const conflictLimits = { page: 200, line: 400, passage: 20_480, perFile: 100 } as const;
const path = text(4_000, { en: "Path in the vault", zh: "仓库内的路径" });
const shared = key("conflict", { en: "Shared conflict", zh: "共享冲突编号" });
const conflict = key(["conflict", "local-conflict"] as const, { en: "Conflict from sync.list-conflicts", zh: "由 sync.list-conflicts 返回的冲突编号" });
const sum = text(128);
const position = whole(0, Number.MAX_SAFE_INTEGER);
const passage = text(conflictLimits.passage);
const kind = one("text", "frontmatter", "json", "binary", "deleted", "moved", "special");
const attribution = shape({ person: orNull(text(80)), device: orNull(text(256)), at: orNull(moment()) });
const copy = shape({ path, sum });
const side = shape({ by: attribution, sum: orNull(sum), words: orNull(passage), copy: orNull(copy) });
const anchor = shape({
  reason: one("changed", "deletion", "unsafe", "missing", "unrelated", "managed"),
  quote: passage, prefix: text(64), suffix: text(64), line: position, from: position, to: position,
  repeat: maybe(shape({ index: position, count: position })),
  pointer: maybe(list(either(text(4_000), shape({ id: text(4_000), title: maybe(text(4_000)) })), 128)),
});
const issue = shape({
  file: orNull(fileKey), kind, first: side, second: side, base: orNull(passage), anchor: orNull(anchor),
});
const take = one({
  first: { en: "Keep the first version", zh: "保留第一版" },
  second: { en: "Keep the second version", zh: "保留第二版" },
  both: { en: "Keep both", zh: "两版都保留" },
  current: { en: "Keep what is in the note now", zh: "保留笔记现在的内容" },
}, { en: "One of the choices offered after review", zh: "核对后列出的可选操作之一" });
function keepIdentity<const F extends Fields>(fields: F) {
  const input = shape(fields);
  return { ...input, ...checked(input.json, (raw, path) => {
    const clean = input.check(raw, path);
    if (Object.isFrozen(raw) && Object.entries(clean).every(([field, value]) =>
      Object.getOwnPropertyDescriptor(raw, field)?.value === value)) return raw as typeof clean;
    return clean;
  }) };
}

const choice = keepIdentity({ take, selected: sum });
const review = text(256, { en: "Review token from sync.read-conflict, for these exact versions", zh: "由 sync.read-conflict 返回、只适用于所见版本的核对凭据" });
export type ConflictKey = Of<typeof conflict>;
export type ConflictIssue = Of<typeof issue>;
export type ConflictChoice = Of<typeof choice>;

export const conflicts = collection({
  id: "sync.conflicts", feature: "sync.conflict-records", name: { en: "Conflicting versions", zh: "有冲突的版本" },
  key: { key: shared }, shownAs: "path", fields: { path, issue, choice: maybe(choice) }, quiet: ["path", "issue"], oldRights: { choice: [] },
});
export const conflictReceipts = collection({
  id: "sync.conflict-receipts", feature: "sync.conflict-safe-choice", place: "device",
  name: { en: "Choices on this device", zh: "本机的冲突选择" },
  key: { key: key("conflict-receipt", { en: "Local receipt", zh: "本机保存进度" }) }, fields: {
    intent: shape({ review, choice, before: orNull(sum), after: orNull(sum), request: maybe(sum) }), stage: one("prepared", "saved"), binding: maybe(sum), actor: maybe(sum), guarded: maybe(flag()),
  },
});
export const conflictAuthority = { ...recordRule(conflicts, "owner"), id: "sync.conflicts" } as const;
export const conflictCollections = [conflictReceipts, conflicts] as const;
export const conflictEvents = [
  event({ id: "sync.conflict-chosen", feature: "sync.conflict-safe-choice", name: { en: "A version was chosen", zh: "已作出选择" }, of: conflicts, is: "changed", fields: ["choice"] }),
  event({ id: "sync.conflict-opened", feature: "sync.conflict-records", name: { en: "Two versions need a decision", zh: "两个版本等待选择" }, of: conflicts, is: "created" }),
] as const;

export const conflictHelp = {
  mobile: { en: "Git runs on a computer. Here you can compare and choose versions brought by Obsidian Sync.", zh: "Git 在电脑上运行。你可以在这里对比并选择由 Obsidian Sync 带来的版本。" },
  canvas: { en: "Close this canvas to bring in the changes without losing your undo history.", zh: "请先关闭这块白板，再收取修改，以保留撤销记录。" },
  waiting: { en: "The other version has not arrived yet. Keep both files until it does.", zh: "另一版尚未到达。在此之前请保留两个文件。" },
  changed: { en: "This passage changed. Compare it again before choosing.", zh: "这段内容已变，请重新核对后再选择。" },
  full: { en: "There is no room to keep the earlier version. Free some space and try again.", zh: "没有足够空间保留原版。请腾出空间后重试。" },
  busy: { en: "Finish editing this file and try again.", zh: "请先完成当前文件的编辑，再重试。" },
  denied: { en: "You cannot change this file. Both versions are kept.", zh: "你没有修改这个文件的权限。两个版本都已保留。" },
} as const satisfies Record<string, Name>;

const entry = shape({
  conflict, path, kind, at: orNull(moment()), preview: text(conflictLimits.line), round: text(200),
  state: one("open", "competing", "waiting", "retry"),
});
export type ConflictEntry = Of<typeof entry>;
export const listConflicts = operation({
  id: "sync.list-conflicts", feature: "sync.conflict-records", does: "read", agent: "may",
  name: { en: "List unresolved conflicts", zh: "列出待解决的冲突" },
  what: { en: "Lists the versions you can review, optionally for one file.", zh: "列出你能核对的冲突，可只查看一个文件。" },
  input: shape({ path: maybe(path), offset: maybe(whole(0, Number.MAX_SAFE_INTEGER, { en: "How many to skip", zh: "跳过多少条" })) }),
  output: shape({ entries: list(entry, conflictLimits.page), total: position }),
  example: { input: {} },
});

const picks = list(shape({ choice, by: attribution }), conflictLimits.page);
export const readConflict = operation({
  id: "sync.read-conflict", feature: "sync.conflict-follows-note", does: "read", agent: "may",
  name: { en: "Compare two versions", zh: "对比两个版本" },
  what: { en: "Finds the file under its current name and shows what you can choose now.", zh: "按当前名称找到文件，列出此刻能做的选择。" },
  input: shape({ conflict }),
  output: shape({
    entry, issue, current: orNull(passage), picks,
    review: orNull(review), allowed: list(take, 4), reason: orNull(shape({ en: text(500), zh: text(500) })),
  }),
  example: { input: { conflict: "conflict:plan" } },
});

export const resolveFileConflict = operation({
  id: "sync.resolve-conflict", feature: "sync.conflict-safe-choice", does: "reach", agent: "asks", resumes: true,
  name: { en: "Resolve a file conflict", zh: "解决文件冲突" },
  what: { en: "Changes only the reviewed part. Records the choice even when the file stays the same.", zh: "只改动已核对的部分。即使文件内容不变，也会记下选择。" },
  input: shape({ conflict, review, take }),
  output: shape({ conflict, changed: flag(), state: one("chosen", "competing") }),
  refuses: { stale: conflictHelp.changed, denied: conflictHelp.denied, waiting: conflictHelp.waiting, busy: conflictHelp.busy, full: conflictHelp.full },
  says: ({ conflict, take: selected }, language, nameOf) => `${nameOf(conflict)}: ${take.options[selected][language]}`,
  example: { input: { conflict: "conflict:plan", review: "reviewed", take: "first" } },
});

const saveName = { en: "Keep both versions or their reviewed choice", zh: "保存两版内容或核对后的选择" };
export const recordConflict = operation({
  id: "sync.record-conflict", feature: "sync.conflict-records", does: "write", agent: "may",
  name: saveName,
  what: { en: "Records only a pending comparison or a confirmed save from this device.", zh: "只登记本机正在核对的两版内容或已确认写入的选择。" },
  input: keepIdentity({ conflict: shared, step: one("open", "choose") }), writes: [writes(conflicts, { create: true, fields: ["choice"] })],
  example: { input: { conflict: "conflict:plan", step: "open" } },
  says: (_, language) => saveName[language],
});
export const keepConflictReceipt = operation({
  id: "sync.keep-conflict-receipt", feature: "sync.conflict-safe-choice", does: "write", silent: true, agent: "never",
  name: { en: "Remember where a choice stopped", zh: "记下选择进行到哪一步" },
  what: { en: "Keeps the pending write on this device so a retry cannot apply it twice.", zh: "在本机记下待完成的写入，避免重试时重复应用。" },
  input: keepIdentity({ conflict, step: one("prepared", "saved") }),
  writes: [writes(conflictReceipts, { create: true, fields: ["intent", "stage", "binding", "actor", "guarded"] })],
  example: { input: { conflict: "local-conflict:draft", step: "prepared" } },
});

const showName = { en: "Review sync conflicts", zh: "查看同步冲突" };
export const showConflicts = operation({
  id: "sync.show-conflicts", feature: "sync.conflict-card", does: "read", agent: "may",
  name: showName, what: { en: "Opens the comparison for one conflict, one file or all waiting files.", zh: "打开对比窗口，查看一处冲突、一个文件或所有待处理的文件。" },
  input: shape({ path: maybe(path), conflict: maybe(conflict) }),
  output: shape({ shown: one("dialog", "offered") }),
  example: { input: { path: "Plan.md" } },
});
export const oldConflictWriter = oldWriter(conflicts, "sync.conflict-records");
export const conflictHistory = give(oldKinds, {
  id: "sync.old-conflicts", feature: oldConflictWriter.team.feature, data: { feature: oldConflictWriter.team.feature },
});
export const conflictOperations = {
  importTeamConflicts: oldConflictWriter.team, importSoloConflicts: oldConflictWriter.solo,
  keepConflictReceipt, listConflicts, readConflict, recordConflict, resolveFileConflict, showConflicts,
};
export const conflictNotes = give(managedNotes, { id: "sync.conflict-notes", feature: "sync.conflict-safe-choice", data: {} });
export const conflictDialog = dialog({
  id: "sync.conflicts-dialog", feature: "sync.conflict-card", name: showName, icon: "columns-2", size: "large", input: showConflicts.input,
});
export const conflictWays = [
  way("menu", showConflicts, { id: "sync.conflicts-in-editor", at: "editor", group: "open", name: showName }),
  way("menu", showConflicts, { id: "sync.conflicts-in-file", at: "file", group: "open", name: showName }),
  command(showConflicts, { input: {} }),
] as const;
export const conflictWaiting = give(waiting, {
  id: "sync.conflict-todos", feature: "sync.conflict-todo", data: {}, name: { en: "Conflicts to settle", zh: "待处理的同步冲突" },
});

export type ConflictVersion = { readonly by: Of<typeof attribution>; readonly copy?: Of<typeof copy> } & (
  | { readonly bytes: Uint8Array; readonly sum: string }
  | { readonly bytes: null; readonly sum: null }
);
export interface Divergence {
  readonly path: string;
  readonly generation: string;
  readonly base: Uint8Array | null;
  readonly ours: ConflictVersion;
  readonly theirs: ConflictVersion;
}
export type Landing = { readonly path: string } & (
  | { readonly hold: HeldWhy }
  | { readonly bytes: Uint8Array | null; readonly records: readonly Key<"conflict">[] }
);
export interface JoinTurn {
  land(path: string, bytes: Uint8Array | null): Promise<boolean>;
  copy(path: string): Promise<boolean>;
  current(): boolean;
}
export type JoinConflicts = (batch: readonly Divergence[], signal: AbortSignal, turn?: JoinTurn) => Promise<readonly Landing[]>;

export type JoiningPort = CarrierPort & { readonly join?: JoinConflicts };

export interface ConflictFiles {
  connect(join: JoinConflicts, changed: () => void, guard?: () => Guard | undefined): () => void;
  backed?(path: string, previous: Uint8Array): () => void;
  local(signal: AbortSignal): Promise<readonly string[]>;
  syncCopy?(path: string): boolean;
  inspect(path: string, by: By, signal: AbortSignal): Promise<ConflictVersion>;
  preserve(path: string, version: ConflictVersion, signal: AbortSignal, permit?: JoinTurn["copy"]): Promise<Of<typeof copy>>;
  replace(path: string, seen: ConflictVersion, next: Uint8Array | null, by: By, signal: AbortSignal,
    review?: { readonly guardKept: boolean; readonly check: () => void }): Promise<boolean>;
  dismissLocal?(id: string, binding: string, signal: AbortSignal): Promise<void>;
  beside?(first: Of<typeof copy>, second: Of<typeof copy>, signal: AbortSignal): Promise<void>;
}
export const conflictFiles = service<ConflictFiles>("sync.conflict-files", {
  en: "Files are unavailable here. Both versions are kept.", zh: "当前无法访问文件。两版内容都已保留。",
}, ["sync"]);

export type ConflictUpdate =
  | { readonly conflict: Key<"conflict">; readonly path: string; readonly issue: ConflictIssue; readonly private?: boolean }
  | { readonly conflict: Key<"conflict">; readonly revision: Revision; readonly choice: ConflictChoice };

export interface ConflictLedger {
  list(input: Of<typeof listConflicts.input>, eye: Eye, onlyMine: boolean): Promise<Of<typeof listConflicts.output>>;
  find(conflict: ConflictKey, eye: Eye): Promise<{
    readonly entry: ConflictEntry; readonly issue: ConflictIssue; readonly revision: Revision | null; readonly picks: Of<typeof picks>; readonly check?: () => void;
  }>;
  save(update: ConflictUpdate, caller: Speaker): Promise<void>;
  keep(conflict: ConflictKey, receipt: Values<typeof conflictReceipts>, caller: Speaker): Promise<void>;
}
