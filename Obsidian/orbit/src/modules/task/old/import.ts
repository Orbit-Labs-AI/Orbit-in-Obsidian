import type { OldFile, OldKind, OldSource } from "../../../contracts/old-records.ts";
import { oldTaskWriter, tasks } from "../../../contracts/task.ts";
import type { Look } from "../../../kernel/index.ts";
import { oldVersions, type OldEvent } from "../../../shared/old-journal.ts";
import { compare, plain, sha256, timeOf, UUID, type Remark } from "../../../shared/old.ts";
import { readJournalTask, readNote, readTaskLogs, rosterOf, settle, toRecords, type OldPage, type OldTask } from "./index.ts";
import { readField } from "./fields.ts";
import { linesOf } from "./lines.ts";
import { loginOf } from "./people.ts";
import { personalNote } from "./note.ts";
import { taskKey } from "./record.ts";

const pages = /^(?:collaboration|agent\/collaboration)\/(?:(?:records\/)?tasks\/|(?:records\/)?tasks-db\/)/i;
const db = /\/tasks-db\/.*\.jsonl$/;
const more = { en: "Review these other words from the old task.", zh: "请核对旧任务中的另一份内容。" };
const unread = { en: "This task record is incomplete or unreadable. Its original words remain here.", zh: "这条任务记录不完整或无法读取，已保留原文。" };

function journalTasks(files: OldFile[], remarks: Remark[]): OldTask[] {
  const groups = new Map<string, OldEvent[]>();
  for (const { path, text } of files) {
    const event: OldEvent = { ...JSON.parse(text), path, text };
    if (!groups.has(event.entityId)) groups.set(event.entityId, []);
    groups.get(event.entityId)!.push(event);
  }
  const result: OldTask[] = [];
  for (const [id, events] of groups) {
    const state = oldVersions(events), first = state?.roots[0], last = state?.heads[0];
    if (!UUID.test(id) || !state || !first || !last || state.roots.length !== 1 || first.patch.owner !== first.actor ||
      events.some(e => !loginOf(e.actor) || !Number.isFinite(timeOf(e.at)) || e !== first && Object.hasOwn(e.patch, "owner"))) {
      remarks.push({ is: "damaged", says: unread, id, path: events[0]!.path, words: events.map(e => e.text).join("\n") });
      continue;
    }
    for (const [field, versions] of state.conflicts) {
      remarks.push({ is: "version", says: more, field, id, path: last.path, words: versions.map(e => e.text).join("\n") });
      if (field === "permission" || field === "editors") Object.assign(state.values, { permission: "owner", editors: [] });
    }
    result.push(readJournalTask({ id, path: last.path, values: state.values,
      createdBy: first.actor!, createdAt: first.at, updatedBy: last.actor!, updatedAt: last.at }, remarks));
  }
  return result;
}

interface Entry {
  path: string; line: number; words: string; time: number; seq: number; sign: string; after: string;
  note: string; op: string; actor: string; patch: Record<string, unknown>;
}

function documents(files: OldFile[], source: OldSource, remarks: Remark[]) {
  const entries = new Map<string, Entry>(), docs = new Map<string, Entry[]>();
  for (const { path, text } of files) for (const { text: words, line } of linesOf(text)) {
    if (!words.trim()) continue;
    const invalid = () => remarks.push({ is: "damaged", says: unread, path, line, words });
    let row: unknown;
    try { row = JSON.parse(words); } catch { invalid(); continue; }
    if (!plain(row) || row.schema !== 1 || row.kind !== "doc-meta" || typeof row.path !== "string" || typeof row.at !== "string" ||
      !Number.isFinite(timeOf(row.at)) || !plain(row.patch) || !loginOf(row.actor) || row.actor !== /\/([^/]+?)--[^/]+\.jsonl$/.exec(path)?.[1] ||
      typeof row.op !== "string" || !["update", "move", "delete", "restore", "owner"].includes(row.op)) { invalid(); continue; }
    const sign = sha256(JSON.stringify(row)).slice(0, 32);
    if (entries.has(sign)) continue;
    const entry = { path, line, words, sign, after: String(row.after ?? ""), time: timeOf(row.at), seq: Number(row.seq) || 0,
      note: source.file(row.path, row.at) ?? row.path, op: row.op, actor: String(row.actor), patch: row.patch };
    entries.set(sign, entry);
    const id = String(row.doc || entry.note);
    if (!docs.has(id)) docs.set(id, []);
    docs.get(id)!.push(entry);
  }
  const byNote = new Map<string, Entry[]>(), done = new Set<Entry>();
  for (const entry of entries.values()) {
    const chain: Entry[] = [];
    let link: Entry | undefined = entry;
    while (link && !done.has(link)) { done.add(link); chain.push(link); link = entries.get(link.after); }
    let floor = link?.time ?? -Infinity;
    for (const next of chain.reverse()) floor = next.time = Math.max(next.time, floor + 1);
  }
  for (const all of docs.values()) {
    all.sort((a, b) => a.time - b.time || a.seq - b.seq || compare(a.sign, b.sign));
    const last = all.at(-1)!;
    if (last.op !== "delete") byNote.set(last.note, [...byNote.get(last.note) ?? [], ...all]);
  }
  return (task: OldTask): OldTask => {
    if (task.kind !== "document" || task.edition !== "team") return task;
    const lines = byNote.get(source.file(task.place.path, task.updatedAt) ?? task.place.path);
    if (!lines) return task;
    const changed = { ...task };
    for (const { patch, op, actor, path, line, words, after } of lines) {
      const tell = () => remarks.push({ is: "value", says: more, id: task.id, path, line, words });
      if (after && !entries.has(after)) { tell(); changed.permission = "owner"; changed.editors = []; continue; }
      if (op !== "update") { if (op === "owner") tell(); continue; }
      const owner = actor === task.owner, mayAssign = owner || changed.permission === "team" ||
        changed.permission === "participants" && [...changed.editors, ...changed.assignees].includes(actor);
      for (const [field, value] of Object.entries(patch)) {
        if (field === "documentId" && typeof value === "string" && UUID.test(value)) changed.id = value;
        else if (field === "waiting" && Array.isArray(value) && !value.length) continue;
        else if (field === "permission" || field === "editors" || field === "assignees" || field === "priority" || field === "decisionId") {
          const read = readField(field, value);
          if (read === undefined || (!owner && (field === "permission" || field === "editors")) || !mayAssign && field === "assignees") {
            tell();
            if (field === "permission" || field === "editors") { changed.permission = "owner"; changed.editors = []; }
          } else Object.assign(changed, { [field]: read });
        } else tell();
      }
    }
    return changed;
  };
}

export function oldTasks(look: Look): OldKind<typeof tasks> {
  return {
    feature: oldTaskWriter.team.feature, writer: oldTaskWriter, personalNote,
    accepts: (path, event) => event !== undefined ? event === "task" : /^Orbit\/data\/tasks\/.*\.jsonl$/.test(path) ||
      (/^(?:collaboration|agent\/collaboration)\//i.test(path) ? pages.test(path) && (db.test(path) || path.endsWith(".md")) : /\.md$/i.test(path)),
    async *read(source) {
      const notes: OldPage[] = [], logs: OldFile[] = [], metadata: OldFile[] = [], journal: OldFile[] = [], remarks: Remark[] = [];
      const roster = rosterOf(source.roster);
      for await (const file of source.files()) {
        if (file.event) journal.push(file);
        else if (db.test(file.path)) metadata.push(file);
        else if (file.path.endsWith(".jsonl")) logs.push(file);
        else {
          const page = readNote(file.path, file.text, source.edition, source.isHere, roster);
          if (page.copyOf) remarks.push({ is: "version", says: more, path: file.path, words: file.text });
          if (page.tasks.length || page.boxes.length || page.remarks.length) notes.push(page);
        }
      }
      const join = documents(metadata, source, remarks), events = readTaskLogs(logs), history = journalTasks(journal, remarks);
      const all = settle(notes.map(page => ({ ...page, tasks: page.tasks.map(join) })),
        { ...events, tasks: [...events.tasks, ...history], remarks: [...remarks, ...events.remarks] },
        { person: source.person, made: id => (look.get(tasks, taskKey(id)) ?? look.deleted(tasks, taskKey(id)))?.$.made });
      const records = toRecords(all, source);
      const counted = new Set(all.tasks.map(task => task.id));
      for (const remark of records.remarks) {
        const id = remark.id ?? JSON.stringify([remark.path, remark.line, remark.endLine]);
        const unread = remark.is === "damaged" && !counted.has(id);
        if (unread) counted.add(id);
        yield { remark, unread };
      }
      const held = new Set(all.tasks.filter(task => [task.note, task.home?.path, ...task.links].some(path => path && source.private(path))).map(task => taskKey(task.id)));
      for (const { later: { repeat, ...other }, ...task } of records.tasks) {
        yield { ...task, later: { ...other, repetition: repeat }, private: held.has(task.key) };
      }
    },
  };
}
