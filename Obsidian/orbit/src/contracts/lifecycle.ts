import { oldKinds, oldWriter } from "./old-records.ts";
import {
  collection, command, contract, dialog, each, event, files, flag, give, key, list, maybe, moment, one, operation, orNull, Refusal, service, setting,
  isOrbitRoot, point, settingsPart, shape, text, way, whole, writes, type Json, type Look, type Of, type Revision, type Stop, type Watch,
} from "../kernel/index.ts";
import { deleteThread, restoreThread } from "./comment.ts";
import { archiveDecision, deleteDecision, restoreDecision, updateDecision } from "./decision.ts";
import { documentModule, ensureFile, fileKey, registeredFiles } from "./document.ts";
import { pathPrivacy } from "./guard.ts";
import { noteMarks } from "./editor.ts";
import { waiting } from "./inbox.ts";
import { archiveProject, deleteProject, restoreProject, updateProject } from "./project.ts";
import { pathRules, reference } from "./reference.ts";
import { archiveTask, deleteTask, restoreTask, updateTask } from "./task.ts";

export const limits = { roots: 500, files: 5_000, records: 5_000, page: 200 } as const;

const path = text(1000, { en: "Path in the vault", zh: "在仓库中的路径" });
const id = text(200, { en: "Key of the linked record, from lifecycle.impact", zh: "关联记录的编号，来自 lifecycle.impact" });
const stamp = text(40, { en: "The stamp of the preview that the person saw", zh: "本人看过的那次预览的校验值" });
const disposal = shape({ goes: one(["vault", "system", "gone", "unknown"]), withoutCopy: list(path, limits.files) });
export type Disposal = Of<typeof disposal>;
const ticket = key("move", { en: "Key of an archiving or deletion", zh: "一次归档或删除的编号" });
const said = shape({ en: text(1000), zh: text(1000) });
const away = one({ archive: { en: "Archive", zh: "归档" }, delete: { en: "Delete", zh: "删除" } }, { en: "Archive or delete", zh: "归档或删除" });
/** L3 lets lifecycle.impact take it too. */
export const actions = one({ ...away.options, restore: { en: "Restore", zh: "恢复" } }, { en: "Archive, delete or restore", zh: "归档、删除或恢复" });
const target = {
  path: maybe(path), paths: maybe(list(path, limits.roots, { en: "Several files and folders at once", zh: "同时处理多个文件和文件夹" })),
};
export type Away = Of<typeof away>;
const outdated = { en: "Something changed since the preview. Look at it again.", zh: "预览之后内容有变化，请重新查看。" };

const unsafe = { en: "Enter a folder of the vault that isn’t hidden, such as Archive.", zh: "请输入仓库中的非隐藏文件夹，例如“归档”。" };
/** The archive as every module reads it from the setting. A value that can't be a folder is refused in words, never replaced by another. */
export function archiveOf(raw: string): string {
  const clean = raw.trim().replaceAll("\\", "/").replace(/\/+$/, "");
  if (!clean || clean.split("/").some(part => !part.trim() || part.startsWith(".") || /[\0:]/.test(part))) throw new Refusal("invalid", unsafe);
  return clean;
}
export const archiveFolder = setting({
  id: "lifecycle.archive-folder", feature: "lifecycle.archive", for: "team", level: "advanced", agent: "may", at: "files/folders", order: 30,
  type: text(200, { en: "Folder in the vault", zh: "仓库中的文件夹" }),
  normal: "Archive",
  name: { zh: "归档文件夹", en: "Archive folder" },
  what: { zh: "指定归档笔记的存放目录。归档时会保留原有子文件夹结构，已归档的笔记随时可恢复至原路径。", en: "Destination folder for archived notes (defaults to Archive). Original subfolder structure is preserved, and archived notes can be restored to their previous path at any time." },
  says: { some: { zh: "归档的笔记移到{<text>}。", en: "Archived notes move to {<text>}." } },
  words: [
    { zh: "归档 目录 存档 移动到哪里", en: "archive destination folder move old notes" },
    { zh: "归档的笔记去哪了", en: "where did my archived note go" },
  ],
  replaces: ["team", "personal"].map(edition => ({ key: edition + "/orbit-split-explorer/setting/archive" })),
});
/** Case and Unicode form are compared as a disk that ignores them does. */
export const inArchive = (name: string, archive: string) => (name + "/").normalize("NFC").toLowerCase().startsWith((archive + "/").normalize("NFC").toLowerCase());

/** What a person approved. It is written once and never changed, so that undo takes the whole back; what became of it stands in `outcomes`. */
export const moves = collection({
  id: "lifecycle.moves", feature: "lifecycle.crash-safe", name: { en: "Archivings and deletions", zh: "归档与删除" },
  key: { ticket }, oldRights: {}, shownAs: "path",
  fields: {
    file: maybe(fileKey), path, folder: flag(), action: away, destination: path, evidence: text(100), disposal: maybe(disposal),
    along: list(shape({ path, to: path, evidence: maybe(text(100)) }), limits.files, { en: "Attachments that only these notes use", zh: "只有这些笔记使用的附件" }),
    taken: list(id, limits.records),
  },
});

export const states = one({
  pending: { en: "Not finished yet", zh: "尚未完成" },
  retrying: { en: "The file is in use; Orbit tries again", zh: "文件被占用，正在重试" },
  applied: { en: "Done", zh: "已完成" },
  changed: { en: "Stopped, because the file had changed", zh: "文件有变化，已停止" },
  blocked: { en: "The file could not be moved", zh: "无法移动文件" },
  returned: { en: "Back in its place", zh: "已回到原处" },
  "not-returned": { en: "Could not be brought back", zh: "无法恢复" },
});
export type MoveState = Of<typeof states>;
export const outcomes = collection({
  id: "lifecycle.outcomes", feature: "lifecycle.crash-safe", name: { en: "What became of an archiving or deletion", zh: "归档与删除的结果" },
  key: { ticket }, oldRights: {},
  fields: {
    state: states, destination: path,
    left: list(path, limits.files, { en: "Files of the folder that stayed", zh: "文件夹中留下的文件" }),
    routes: maybe(list(shape({ path, to: path }), limits.files)),
    returning: maybe(list(path, limits.files)),
    back: each(path, limits.files, { en: "What has come back since, by its former path", zh: "之后恢复的文件，按原路径" }),
  },
  quiet: ["state", "destination", "left", "back", "routes", "returning"],
  replaces: ["team/orbit-identity/record/Collaboration/log/lifecycle/<uuid>.json", "personal/orbit-personal/record/Orbit/data/state/lifecycle-ops--<device>.json"],
});

const linked = shape({
  id, module: text(80, { en: "Whose record it is", zh: "属于哪个模块" }), title: said,
  stays: orNull(said, { en: "Why it stays, or null if it can go", zh: "留下的原因；可以随行则为 null" }), along: list(said, limits.records),
});
export const impact = operation({
  id: "lifecycle.impact", feature: "lifecycle.preview-impact", does: "read", agent: "may", uses: [files],
  name: { en: "Preview what goes with a file", zh: "预览归档或删除的影响" },
  what: { en: "Shows where files and folders go, which linked records can go along, what stays and why, and which modules could not answer.", zh: "说明文件和文件夹的去向、哪些关联记录可以随行、哪些留下及原因，以及哪些模块无法回答。" },
  input: shape({ action: actions, ...target, to: maybe(path) }),
  output: shape({
    stamp,
    roots: list(shape({ path, destination: path, folder: flag(), files: whole(0, 10_000_000) }), limits.roots),
    records: list(linked, limits.records), unknown: list(text(80), 100),
    expect: list(text<Revision>(20000), 20000),
    attachments: maybe(list(shape({ path, destination: path, stays: orNull(said) }), limits.files, { en: "Missing while it isn’t known what other notes use", zh: "尚不能确定其他笔记使用了什么时没有这一项" })),
    links: maybe(whole(0, 10_000_000, { en: "How many other notes link here", zh: "有多少其他笔记链接到这里" })),
    goes: maybe(one({
      archive: { en: "To the archive", zh: "归档" }, vault: { en: "To the vault’s .trash folder", zh: "仓库的 .trash 文件夹" }, system: { en: "To the system trash", zh: "系统回收站" },
      gone: { en: "Deleted for good", zh: "永久删除" }, back: { en: "Back to where it was", zh: "回到原处" },
    })),
    uncopied: maybe(whole(0, 10_000_000, { en: "Files without a local copy after deletion", zh: "删除后这台设备无法保留副本的文件数" })),
  }),
  refuses: { outdated },
  example: { input: { path: "Plans/Launch.md", action: "archive" } },
  replaces: ["team/orbit-identity/operation/lifecycle.impact", "personal/orbit-personal/operation/lifecycle.impact"],
});

const confirmed = {
  ...target, stamp,
  keep: maybe(list(id, limits.records, { en: "Records to leave behind", zh: "留下的关联记录" })),
  stay: maybe(list(path, limits.files, { en: "Attachments to leave where they are", zh: "留在原处的附件" })),
};
const tickets = shape({ tickets: list(ticket, limits.roots) });
const lasting = [writes(moves, { create: true, fields: ["file", "path", "folder", "action", "destination", "evidence", "disposal", "along", "taken"] })];
const named = ({ path, paths }: { readonly path?: string | null | undefined; readonly paths?: readonly string[] | null | undefined }, language: "en" | "zh") => {
  const all = paths ?? (path ? [path] : []), first = `“${all[0] ?? ""}”`;
  return all.length < 2 ? first : language === "zh" ? `${first}等 ${all.length} 项` : `${first} and ${all.length - 1} more`;
};
export const archiveNote = operation({
  id: "lifecycle.archive", feature: "lifecycle.archive", does: "write", agent: "asks", uses: [files], name: away.options.archive,
  what: { en: "Moves files and folders to the archive together with the records that the preview named, as one act that ops.undo takes back. An archive folder of the same name is joined, a name that is taken gets the date, and links of other notes stay as they are. Pass the stamp of the preview, and its revisions as expect.", zh: "把文件和文件夹连同预览列出的关联内容移到归档，作为一次操作，可用 ops.undo 一起撤回。归档中已有同名文件夹时并入，名称被占用时加上日期，其他笔记里的链接不变。带上预览的 stamp，并把 expect 作为版本传入。" },
  input: shape({ ...confirmed, to: maybe(text(1000, { en: "A folder inside the archive; without it the former folders are kept", zh: "归档中的某个文件夹；不写则保留原来的目录" })) }),
  output: tickets, with: [ensureFile, archiveTask, archiveDecision, archiveProject], writes: lasting, refuses: { outdated },
  says: (input, language) => language === "zh" ? `归档${named(input, language)}及选中的关联内容` : `Archive ${named(input, language)} and the selected records`,
  replaces: ["team/orbit-identity/operation/document.archive", "personal/orbit-personal/operation/document.archive", "personal/orbit-personal/operation/lifecycle.archive"],
});
export const deleteNote = operation({
  id: "lifecycle.delete", feature: "lifecycle.delete", does: "write", agent: "asks", uses: [files], name: away.options.delete,
  what: { en: "Moves files and folders to the trash that Obsidian is set to, together with the records that the preview named. Pass its stamp, and its revisions as expect.", zh: "按 Obsidian 的回收站设置删除文件和文件夹，连同预览列出的关联内容。带上预览的 stamp，并把 expect 作为版本传入。" },
  input: shape(confirmed), output: tickets, with: [ensureFile, deleteTask, deleteDecision, deleteProject, deleteThread], writes: lasting, refuses: { outdated },
  says: (input, language) => language === "zh" ? `删除${named(input, language)}及选中的关联内容` : `Delete ${named(input, language)} and the selected records`,
  replaces: ["team/orbit-identity/operation/document.delete", "personal/orbit-personal/operation/document.delete", "team/orbit-identity/operation/lifecycle.collect", "personal/orbit-personal/operation/lifecycle.collect"],
});
export type Confirmation = Of<typeof archiveNote.input>;

export const receipt = operation({
  id: "lifecycle.receipt", feature: "lifecycle.crash-safe", does: "write", agent: "may",
  name: { en: "Record what became of the file", zh: "记录文件操作结果" },
  what: { en: "Only the device that handled the file can report the result.", zh: "只有处理文件的设备能记录结果。" },
  input: shape({ ticket }), writes: [writes(outcomes, { create: true, fields: ["state", "destination", "left", "back", "routes", "returning"] })],
  says: (_, language) => language === "zh" ? "记录文件操作结果" : "Record what became of the file",
});
export const result = operation({
  id: "lifecycle.result", feature: "lifecycle.crash-safe", does: "read", agent: "may",
  name: { en: "Check an archiving or deletion", zh: "查询归档或删除的结果" },
  what: { en: "Says where the file is now, or why it stayed. ops.undo with this act takes back file and records together.", zh: "说明文件现在在哪里，或为什么没有移动。用这里的 act 调用 ops.undo，可以一起撤回文件和关联内容。" },
  input: shape({ ticket }),
  output: shape({ state: states, destination: path, act: text(100) }),
  replaces: ["team/orbit-identity/operation/lifecycle.log"],
});

export const requested = event({
  id: "lifecycle.requested", feature: "lifecycle.crash-safe", of: moves, is: "created", name: { en: "Archiving or deletion approved", zh: "已确认归档或删除" },
});

const about = shape(target);
export const archiveDialog = dialog({
  id: "lifecycle.archive-dialog", feature: archiveNote.feature, main: archiveNote, input: about, name: archiveNote.name, icon: "archive", size: "medium",
});
export const deleteDialog = dialog({
  id: "lifecycle.delete-dialog", feature: deleteNote.feature, main: deleteNote, input: about, name: deleteNote.name, icon: "trash-2", size: "medium",
});

/* ---- What the pieces build. Each moves its part into `lifecycleModule` with its handlers; whoever lands last removes `toBuild`. ---- */

/** The host keeps the bytes before Orbit deletes a file, in the same store and under the same limits as the versions that guard keeps. */
export interface Copies {
  /** Null: too large, or no room for thirty days. The file may then go only with the person's word. */
  capacity?(): Promise<{ readonly bytes: number; readonly slots: number }>;
  keep(path: string): Promise<string | null>;
  /** Puts it back at its path; "taken" if something else is there. */
  restore(id: string, signal: AbortSignal, path: string): Promise<"back" | "taken" | "missing">;
}
export const copies = service<Copies>("lifecycle.copies", { en: "This device can’t keep a copy before deleting.", zh: "这台设备无法在删除前保留副本。" }, ["lifecycle"]);
/** Which copies belong to a deletion. The bytes never leave the device, so only the device that deleted can bring the file back. */
export const copied = collection({
  id: "lifecycle.copied", feature: "lifecycle.restore", place: "device", key: { ticket },
  fields: { files: list(shape({ path, copy: orNull(text(100)) }), limits.files) },
});
export const noteCopies = operation({
  id: "lifecycle.note-copies", feature: "lifecycle.restore", does: "write", silent: true, agent: "may",
  name: { en: "Note the copies of a deletion", zh: "记下删除前的副本" },
  what: { en: "Remembers on this device which copies were kept before a deletion.", zh: "在这台设备上记住删除前保留了哪些副本。" },
  input: shape({ ticket, files: list(shape({ path, copy: orNull(text(100)) }), limits.files) }), writes: [writes(copied, { create: true, fields: ["files"] })],
});

export const restoreNote = operation({
  id: "lifecycle.restore", feature: "lifecycle.restore", does: "write", agent: "asks", uses: [files], name: actions.options.restore,
  what: { en: "Brings archived or deleted files back to where they were, with the records that went with them. Preview with lifecycle.impact and action restore.", zh: "把归档或删除的文件放回原处，连同当时随行的关联内容。先用 lifecycle.impact 以 restore 预览。" },
  input: shape(confirmed), output: tickets, with: [ensureFile, restoreTask, restoreDecision, restoreProject, restoreThread],
  writes: [writes(moves, { delete: true }), writes(outcomes, { create: true, fields: ["state", "destination", "back", "returning"] })], refuses: { outdated },
  says: (input, language) => language === "zh" ? `恢复${named(input, language)}及随行的关联内容` : `Restore ${named(input, language)} and what went along`,
  replaces: ["team/orbit-identity/operation/document.restore", "personal/orbit-personal/operation/document.restore", "personal/orbit-personal/operation/lifecycle.restore"],
});
/** The door for other views: split view hands over what is dropped on the archive, and Obsidian’s own Delete leads here. */
export const openPreview = operation({
  id: "lifecycle.open", feature: "lifecycle.preview-impact", does: "read", agent: "may", name: { en: "Open the preview", zh: "打开预览" },
  what: { en: "Shows the person what would be archived, deleted or restored. Nothing changes before the person agrees.", zh: "让本人看到将归档、删除或恢复什么。本人同意之前不作任何修改。" },
  input: shape({ action: actions, ...target }), output: shape({ shown: one({ here: { en: "Shown", zh: "已显示" }, offered: { en: "Offered; the person opens it", zh: "已提示，等本人打开" } }) }),
  example: { input: { action: "archive", paths: ["Plans", "Notes/Old.md"] }, output: { shown: "here" } },
});
export const retryMove = operation({
  id: "lifecycle.retry", feature: "lifecycle.settle-and-retry", does: "write", agent: "may", name: { en: "Try again", zh: "重试" },
  what: { en: "Goes on with an archiving, deletion or return that stopped, on the device that began it.", zh: "在发起的设备上继续一次中断的归档、删除或恢复。" },
  input: shape({ ticket }), writes: [writes(outcomes, { only: { state: ["retrying"] } })],
  says: (_, language) => language === "zh" ? "重试中断的归档、删除或恢复" : "Try an interrupted archiving, deletion or return again",
  replaces: ["team/orbit-identity/operation/lifecycle.retry"],
});
export const takenBack = event({ id: "lifecycle.taken-back", feature: "lifecycle.restore", of: moves, is: "deleted", name: { en: "Archiving or deletion taken back", zh: "已撤回归档或删除" } });
export const retried = event({ id: "lifecycle.retried", feature: "lifecycle.settle-and-retry", of: outcomes, is: "changed", fields: ["state"], to: { state: ["retrying"] }, name: { en: "Trying again", zh: "重试" } });
/** Recorded once, by the device on which it happened, for every file that has a key: this is what makes a clock needless. */
export const fileWent = event({ id: "lifecycle.file-went", feature: "lifecycle.health-check", of: registeredFiles, is: "changed", fields: ["path", "gone"], name: { en: "A file moved, went or came back", zh: "文件移动、消失或回来" } });
export const restoreDialog = dialog({ id: "lifecycle.restore-dialog", feature: restoreNote.feature, main: restoreNote, input: about, name: restoreNote.name, icon: "archive-restore", size: "medium" });

const row = shape({
  ticket, path, folder: flag(), action: away, destination: path, state: result.output.fields.state, records: whole(0, limits.records),
  at: orNull(moment()), person: orNull(text(80)), agent: orNull(text(80)), device: orNull(text(80)),
});
export type Listed = Of<typeof row>;
export const listMoves = operation({
  id: "lifecycle.list-moves", feature: "lifecycle.settle-and-retry", does: "read", agent: "may", name: { en: "List what was archived and deleted", zh: "列出归档与删除" },
  what: { en: "Newest first, with who did it, what became of it and whether it can come back.", zh: "最近的在前，说明由谁操作、结果如何，以及能否恢复。" },
  input: shape({
    search: maybe(text(200)), since: maybe(moment()), limit: maybe(whole(1, limits.page)), device: maybe(text(80)),
    state: maybe(one({ open: { en: "Stopped or not finished", zh: "中断或未完成" }, away: { en: "In the archive or deleted now", zh: "目前已归档或已删除" } })),
  }),
  output: shape({ rows: list(row, limits.page), all: whole(0, 10_000_000) }), example: { input: { limit: 20 } },
});

export const finds = {
  loose: { en: "Items whose notes are archived or gone", zh: "笔记已归档或消失的条目" },
  stopped: { en: "Archivings and deletions that stopped", zh: "中断的归档与删除" },
  twice: { en: "Notes that are both in the archive and in use", zh: "同时在归档和使用中的笔记" },
  unused: { en: "Attachments that no note uses", zh: "没有笔记使用的附件" },
  expired: { en: "Archived files past their time", zh: "超过保留期的归档文件" },
  list: { en: "Attachment lists that need a person", zh: "需要核对的附件清单" },
} as const;
export type Find = keyof typeof finds;
const choice = one({ ...away.options, keep: { en: "Keep as it is", zh: "保持不变" }, attach: { en: "Move to another note", zh: "转到另一篇笔记" } }, { en: "What happens to it", zh: "怎样处理" });
const loose = shape({
  ...linked.fields, files: list(shape({ file: fileKey, path: orNull(path), is: one({ archived: { en: "Archived", zh: "已归档" }, deleted: { en: "Deleted", zh: "已删除" } }) }), 100),
  choices: list(choice, 4),
});
export type Loose = Of<typeof loose>;
export const listFinds = operation({
  id: "lifecycle.list-finds", feature: "lifecycle.health-check", does: "read", uses: [files], agent: "may", name: { en: "List what is out of order", zh: "列出需要处理的问题" },
  what: { en: "Items without their note, stopped moves, notes that exist twice, unused and expired files, as far as the caller may decide about them. It changes nothing.", zh: "列出失去笔记的条目、中断的操作、重复的笔记、无人使用和过期的文件，仅限调用者可以决定的部分。不作任何修改。" },
  input: shape({ of: maybe(one(finds)), limit: maybe(whole(1, limits.page)) }),
  output: shape({
    stamp, counts: list(shape({ of: one(finds), count: whole(0, 10_000_000) }), 6), loose: list(loose, limits.page),
    files: list(shape({ of: one(finds), path, other: maybe(path), why: maybe(said), bytes: maybe(whole(0, Number.MAX_SAFE_INTEGER)), ticket: maybe(ticket) }), limits.page),
    waits: orNull(said, { en: "What has to be ready before the rest can be checked", zh: "还要等什么才能检查其余部分" }), expect: list(text<Revision>(20000), 20000),
  }),
  replaces: ["team/orbit-identity/operation/lifecycle.scan", "team/orbit-identity/operation/lifecycle.health", "personal/orbit-personal/operation/lifecycle.scan", "personal/orbit-personal/operation/lifecycle.health",
    "personal/orbit-personal/operation/document.health", "personal/orbit-personal/operation/document.attachments"],
  example: { input: { of: "loose" } },
});
/** A record that somebody decided to keep although its note is gone. It is asked about again only when it hangs on another file. */
export const kept = collection({
  id: "lifecycle.kept", feature: "lifecycle.settle-and-retry", name: { en: "Kept without its note", zh: "没有笔记也保留" },
  key: { record: id }, fields: { files: each(fileKey, 100) }, quiet: ["files"],
});
export const settle = operation({
  id: "lifecycle.settle", feature: "lifecycle.settle-and-retry", does: "write", uses: [files], agent: "asks", name: { en: "Decide about items without their note", zh: "处理失去笔记的条目" },
  what: { en: "Archives, deletes, keeps or hangs on another note what lifecycle.list-finds named. Pass its stamp and expect.", zh: "对 lifecycle.list-finds 列出的条目进行归档、删除、保留或转到另一篇笔记。带上它的 stamp 和 expect。" },
  input: shape({
    stamp, items: list(shape({ id, choice, to: maybe(text(1000, { en: "The other note, for attach", zh: "attach 时的另一篇笔记" })) }), limits.page),
  }),
  output: shape({ settled: whole(0, limits.page) }), with: [ensureFile, archiveTask, deleteTask, updateTask, archiveDecision, deleteDecision, updateDecision, archiveProject, deleteProject, updateProject, deleteThread],
  writes: [writes(kept, { create: true, fields: ["files"] })], refuses: { outdated },
  says: ({ items }, language) => language === "zh" ? `处理 ${items.length} 个失去笔记的条目` : `Decide about ${items.length} ${items.length === 1 ? "item" : "items"} without a note`,
  replaces: ["team/orbit-identity/operation/lifecycle.settle"],
});
export const findsDialog = dialog({
  id: "lifecycle.finds", feature: "lifecycle.settle-and-retry", name: { en: "Items and files to decide about", zh: "需要处理的条目和文件" }, icon: "unlink", size: "large", input: shape({ of: maybe(one(finds)) }),
});
export const movesDialog = dialog({ id: "lifecycle.history", feature: "lifecycle.restore", name: { en: "Archived and deleted", zh: "归档与删除记录" }, icon: "archive-restore", size: "large" });
export const care = settingsPart({ id: "lifecycle.care", feature: "lifecycle.health-check", at: "maintenance/files", name: { en: "Archive, trash and attachments", zh: "归档、回收站与附件" }, icon: "archive" });

/** Which file uses which: notes with their properties, and canvases. Obsidian's own index leaves out reference links (`![a][b]`) and HTML (`<img src>`), so the service reads those from the text. */
export interface NoteLinks {
  /** False until all of that has been read, or when a file can't be read: then nothing may be called unused. */
  readonly complete: boolean;
  usedBy(path: string): readonly string[];
  uses(path: string): readonly string[];
  /** Where a link leads from a note; null if nowhere. */
  leads(link: string, from: string): string | null;
  follow(link: string, from: string, mayRead: (path: string) => boolean): { readonly path: string; readonly found: boolean } | null;
  write(path: string, from: string): string;
  markdown?(path: string, from: string): string | null;
  watch(changed: () => void): Stop;
  remember?(paths: readonly string[]): Promise<unknown>;
  repair?(
    moves: readonly { readonly from: string; readonly to: string; readonly folder?: boolean }[],
    remembered: unknown,
    notes: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ readonly unrepaired: readonly { readonly path: string; readonly original: string }[] }>;
}
export const noteLinks = service<NoteLinks>("vault.links", { en: "Links can’t be checked on this device.", zh: "这台设备无法检查链接。" });

/** Obsidian’s own Delete and moves into the archive, from its list, a command, a key, a drag or another plugin. Several selected files are asked about once, together. */
export interface OwnWay { readonly action: "archive" | "delete"; readonly paths: readonly string[]; readonly to: string | null; readonly asks: boolean }
export interface OwnWays {
  /** "mine": Orbit has done it or the person cancelled. "go on": Obsidian does as always, also when the answer fails or takes too long. */
  watch(answer: (way: OwnWay, signal: AbortSignal) => Promise<"mine" | "go on">): Stop;
}
export const ownWays = service<OwnWays>("vault.own-ways", { en: "Obsidian’s own Delete can’t lead to Orbit here.", zh: "此处无法由 Orbit 接管 Obsidian 的删除。" }, ["lifecycle"]);

export const archiveDays = setting({
  id: "lifecycle.archive-days", feature: "lifecycle.health-check", for: "team", level: "advanced", agent: "may", at: "files/folders", order: 31, type: whole(0, 3650), normal: 0,
  name: { zh: "归档保留天数", en: "Archive retention period" },
  what: { zh: "设置归档文件保留的天数，到期后 Orbit 会提醒你决定是否永久删除；设为 0 表示长期保留且不发送清理提醒。到期不会自动删除文件。", en: "Number of days before Orbit reminds you to decide whether to delete archived files; set to 0 to keep archived files indefinitely without reminders. Expired files are never deleted automatically." },
  says: { some: { zh: "归档的文件保留 {<n>} 天后提醒清理。", en: "Orbit reminds you to clean up archived files after {<n|day|days>}." }, none: { zh: "归档的文件{一直保留}。", en: "Archived files are {kept for good}." } },
  words: [{ zh: "归档 过期 清理 保留", en: "archive retention expire clean up old files" }],
});
export function attachmentListPathAllowed(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw || raw.length > 1000 || raw.includes("\\") || raw.startsWith("~") || !/\.json$/i.test(raw)) return false;
  if (pathPrivacy(raw, { folder: "", additional: [], ignored: false }) !== "shared") return false;
  const parts = raw.split("/");
  if (parts.length < 2 || isOrbitRoot(parts[0]!)) return false;
  const top = parts[0]!.toLowerCase();
  return top !== "collaboration" && !(top === "agent" && parts[1]!.toLowerCase() === "collaboration");
}
export const attachmentLists = setting({
  id: "lifecycle.attachment-lists", feature: "lifecycle.attachments", for: "team", level: "advanced", agent: "may", at: "files/folders", order: 32, type: list(text(1000), 8), normal: [], when: { workspace: "team" },
  name: { zh: "附件清单", en: "Attachment manifests" },
  what: { zh: "指定由 Orbit 自动维护的附件 JSON 清单路径，记录所在文件夹中附件的路径、曾用名及引用该附件的笔记。便于批量核对未引用附件与追踪重命名记录。", en: "Paths of JSON manifests automatically kept up to date by Orbit for folder attachments, recording current paths, former names, and referencing notes." },
  says: { none: { zh: "Orbit {不维护附件清单}。", en: "Orbit {keeps no attachment list}." }, one: { zh: "Orbit 维护附件清单{<first>}。", en: "Orbit keeps the attachment list {<first>}." }, some: { zh: "Orbit 维护{<first> 等 <n> 份}附件清单。", en: "Orbit keeps {<first> and <more|other list|other lists>}." } },
  words: [{ zh: "附件 清单 登记 引用", en: "attachments manifest registry list" }],
});

export const oldMoveWriter = oldWriter(moves, "lifecycle.restore");
export const oldOutcomeWriter = oldWriter(outcomes, "lifecycle.restore");

export type LifecycleMenuFit = (action: "archive" | "restore", path: string, look: Look) => boolean;
export const lifecycleMenuFits = point<Record<string, never>, LifecycleMenuFit>({
  id: "lifecycle.menu-fits", feature: "lifecycle.restore", eager: true,
  name: { zh: "归档与恢复的菜单适用条件", en: "When archive or restore fits the menu" },
});
export const fitsLifecycleMenu = (action: "archive" | "restore") => (about: Json | undefined, look: Look): boolean => {
  if (!about || typeof about !== "object" || !("path" in about) || typeof about.path !== "string" || !("items" in look)) return false;
  const path = about.path;
  let fits = false;
  const stop = (look as Watch).items(lifecycleMenuFits, ([offer]) => { fits = offer?.code?.(action, path, look) ?? false; });
  stop();
  return fits;
};

export const lifecycleModule = contract({
  id: "lifecycle", name: { en: "Archive and delete", zh: "归档与删除" },
  what: { en: "Archives, deletes and restores files together with what belongs to them.", zh: "归档、删除和恢复文件，连同属于它们的内容。" },
  needs: [documentModule], alarms: true, collections: [copied, kept, moves, outcomes], points: [pathRules, reference], events: [fileWent, requested, retried, takenBack], settings: [archiveDays, archiveFolder, attachmentLists],
  operations: { archiveNote, deleteNote, impact, importMoves: oldMoveWriter.team, importSoloMoves: oldMoveWriter.solo,
    importOutcomes: oldOutcomeWriter.team, importSoloOutcomes: oldOutcomeWriter.solo, listFinds, listMoves, noteCopies, openPreview, receipt, restoreNote, result, retryMove, settle },
  gives: [
    command(archiveNote, { needs: "note", icon: "archive", replaces: ["team/orbit-identity/command/archive-document", "personal/orbit-personal/command/archive-note-safely"] }),
    archiveDialog,
    way("menu", archiveNote, { id: "lifecycle.archive-menu", at: ["file", "folder", "files-multi"], group: "change", icon: "archive", menuGroup: 2, menuOrder: 50, fits: fitsLifecycleMenu("archive") }),
    care,
    deleteDialog,
    way("menu", deleteNote, { id: "lifecycle.delete-menu", at: ["file", "folder", "files-multi"], group: "danger", icon: "trash-2", name: { en: "Delete with its tasks…", zh: "连同任务一起删除…" }, direct: true }),
    give(lifecycleMenuFits, { id: "lifecycle.menu-fit", feature: "lifecycle.restore", data: {} }),
    findsDialog,
    movesDialog,
    give(noteMarks, { id: "lifecycle.link-marks", feature: "lifecycle.link-marks", data: { order: 90 } }),
    give(oldKinds, { id: "lifecycle.old", feature: "lifecycle.restore", data: { feature: "lifecycle.restore" }, order: -89 }),
    give(oldKinds, { id: "lifecycle.old-outcomes", feature: "lifecycle.restore", data: { feature: "lifecycle.restore" }, order: -90 }),
    command(restoreNote, { needs: "note", icon: "archive-restore", replaces: ["team/orbit-identity/command/restore-document"] }),
    restoreDialog,
    way("menu", restoreNote, { id: "lifecycle.restore-file", at: ["file", "folder", "files-multi"], group: "change", icon: "archive-restore", menuGroup: 2, menuOrder: 50, fits: fitsLifecycleMenu("restore") }),
    give(waiting, { id: "lifecycle.waiting", feature: "lifecycle.notice-digest", data: {} }),
  ],
  follows: {
    move: { event: requested, runs: "once", feature: "lifecycle.crash-safe" },
    again: { event: retried, runs: "everywhere", feature: "lifecycle.settle-and-retry" },
    bringBack: { event: takenBack, runs: "everywhere", feature: "lifecycle.restore" },
    noticed: { event: fileWent, runs: "once", feature: "lifecycle.health-check" },
  },
  skill: {
    en: "Call lifecycle.impact first and tell the person what goes, what stays and which modules could not answer. Use the same paths, its stamp and its expect for lifecycle.archive, lifecycle.delete or lifecycle.restore; the person has to agree. lifecycle.result says what became of it. To settle loose items, pass the stamp and expect from lifecycle.list-finds.",
    zh: "先调用 lifecycle.impact，告诉本人哪些会随行、哪些留下、哪些模块无法回答。再用同样的路径、它的 stamp 和 expect 调用 lifecycle.archive、lifecycle.delete 或 lifecycle.restore，需要本人同意。结果用 lifecycle.result 查看。处理失去笔记的条目时，带上 lifecycle.list-finds 返回的 stamp 和 expect。",
  },
});
