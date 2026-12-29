import { collection, contract, dialog, event, files, flag, key, list, maybe, one, operation, shape, text, way, writes, type Of, type Revision } from "../kernel/index.ts";
import { documentModule, ensureFile, fileKey } from "./document.ts";
import { reference, type Action } from "./reference.ts";
import { archiveTask, deleteTask } from "./task.ts";

const path = text(1000, { en: "Note path in the vault", zh: "笔记在仓库中的路径" });
const action = one(["archive", "delete"], { en: "Archive or delete", zh: "归档或删除" });
const id = text(200, { en: "Linked record key", zh: "关联记录编号" });
const stamp = text(40, { en: "The stamp from lifecycle.impact for this particular preview", zh: "本次 lifecycle.impact 预览的校验值" });
const ticket = key("move", { en: "Note operation key", zh: "笔记操作编号" });
const archive = { en: "Archive", zh: "归档" }, remove = { en: "Delete", zh: "删除" };

const state = one("pending", "retrying", "applied", "changed", "blocked");
export type MoveState = Of<typeof state>;

export const moves = collection({
  id: "lifecycle.moves", feature: "lifecycle.crash-safe",
  name: { en: "Note archive and deletion history", zh: "笔记归档与删除记录" },
  key: { ticket }, shownAs: "path",
  fields: { file: maybe(fileKey), path, action, destination: path, evidence: text(100), taken: list(id, 5000), state },
});

export const impact = operation({
  id: "lifecycle.impact", does: "read", feature: "lifecycle.preview-impact", agent: "may", uses: [files],
  name: { en: "Preview what goes with a note", zh: "预览笔记的关联内容" },
  what: { en: "Lists the records that can follow the note, what will stay and which modules could not answer.", zh: "列出可随笔记处理的记录、保留的内容和无法确认的模块。" },
  input: shape({ path, action }),
  output: shape({
    stamp, destination: path, unknown: list(text(80), 100),
    records: list(shape({ id, title: shape({ en: text(1000), zh: text(1000) }), keep: flag() }), 5000),
    expect: list(text<Revision>(20000), 20000),
  }),
  example: { input: { path: "Plans/Launch.md", action: "archive" } },
});

const change = (act: Action, name: typeof archive) => operation({
  id: `lifecycle.${act}`, does: "write", feature: `lifecycle.${act}`, agent: "asks", uses: [files], name,
  what: {
    en: "Confirm a lifecycle.impact preview. Pass its revisions as expect. The note and the selected records go together.",
    zh: "确认 lifecycle.impact 预览，使用预览的 expect 版本。笔记和选中的记录一起处理。",
  },
  input: shape({ path, stamp, keep: maybe(list(id, 5000, { en: "Keys to leave behind", zh: "需保留的记录编号" })) }),
  output: shape({ ticket }),
  with: [ensureFile, act === "archive" ? archiveTask : deleteTask],
  writes: [writes(moves, { create: true, fields: ["file", "path", "action", "destination", "evidence", "taken", "state"] })],
  says: ({ path }, language) => language === "zh" ? `${name.zh}“${path}”及选中的关联内容` : `${name.en} “${path}” and the selected records`,
});
export const archiveNote = change("archive", archive);
export const deleteNote = change("delete", remove);
export type Confirmation = Of<typeof archiveNote.input>;

export const requested = event({
  id: "lifecycle.requested", feature: "lifecycle.crash-safe", of: moves, is: "created",
  name: { en: "Note change recorded", zh: "笔记操作已记录" },
});

export const receipt = operation({
  id: "lifecycle.receipt", feature: "lifecycle.crash-safe", does: "write", agent: "may",
  name: { en: "Record the file result", zh: "记录文件操作结果" },
  what: { en: "Only the device that handled the note can report the result.", zh: "只有处理笔记的设备能记录结果。" },
  input: shape({ ticket }), output: shape({}),
  writes: [writes(moves, { fields: ["state", "destination"] })],
  says: (_, language) => language === "zh" ? "记录笔记操作结果" : "Record the result of the note change",
});

export const result = operation({
  id: "lifecycle.result", feature: "lifecycle.crash-safe", does: "read", agent: "may",
  name: { en: "Check a note change", zh: "查询笔记操作结果" },
  what: { en: "After approval, check the actual destination or why the note stayed. A person may undo the record edits by their act ID.", zh: "确认后，查看实际去向或笔记未移动的原因。本人可以按操作编号撤销关联记录的更改。" },
  input: shape({ ticket }), output: shape({ state, destination: path, act: text(100) }),
});

const note = shape({ path });
export const archiveDialog = dialog({
  id: "lifecycle.archive-dialog", feature: archiveNote.feature, main: archiveNote, input: note,
  name: { zh: "归档笔记", en: "Archive note" }, icon: "archive", size: "medium",
});
export const deleteDialog = dialog({
  id: "lifecycle.delete-dialog", feature: deleteNote.feature, main: deleteNote, input: note,
  name: { zh: "删除笔记", en: "Delete note" }, icon: "trash-2", size: "medium",
});

export const lifecycleModule = contract({
  id: "lifecycle", name: { en: "Archive and delete", zh: "归档与删除" },
  what: { en: "See what belongs to a note and choose what goes with it.", zh: "查看与笔记关联的内容，选择哪些随笔记一起处理。" },
  needs: [documentModule], collections: [moves], points: [reference], events: [requested],
  operations: { archiveNote, deleteNote, impact, receipt, result },
  gives: [
    archiveDialog,
    way("menu", archiveNote, { id: "lifecycle.archive-menu", at: "file", group: "change", icon: "archive" }),
    deleteDialog,
    way("menu", deleteNote, { id: "lifecycle.delete-menu", at: "file", group: "danger", icon: "trash-2" }),
  ],
  follows: { move: { event: requested, runs: "once", feature: "lifecycle.crash-safe" } },
  skill: {
    en: "Call lifecycle.impact first. Show what will go, what stays and the unknown modules. Use the same path, stamp and expect to request lifecycle.archive or lifecycle.delete. Always ask for confirmation. Check the ticket with lifecycle.result.",
    zh: "先调用 lifecycle.impact，展示随行、保留及未知的内容。使用相同路径、stamp 和 expect 请求 lifecycle.archive 或 lifecycle.delete。必须先征得确认。用返回的 ticket 调用 lifecycle.result 查看结果。",
  },
});
