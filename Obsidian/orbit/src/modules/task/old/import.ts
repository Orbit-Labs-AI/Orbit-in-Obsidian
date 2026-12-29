import type { OldFile, OldKind, OldSource } from "../../../contracts/old-records.ts";
import { oldTaskWriter, tasks } from "../../../contracts/task.ts";
import { sha256, type Look } from "../../../kernel/index.ts";
import { taskHistory } from "../../../shared/old-history.ts";
import { finishedTasks } from "./finished.ts";
import { oldVersions, type OldEvent } from "../../../shared/old-journal.ts";
import { inTurns, timeOf, UUID, type Remark } from "../../../shared/old.ts";
import { readJournalTask, rosterOf, type OldPage, type OldTask } from "./index.ts";
import { logSteps, type Gone } from "./events.ts";
import { settleSteps } from "./settle.ts";
import { readField } from "./fields.ts";
import { isTaskDbRow, readPolicyDocuments, policyFile } from "../../../shared/old-documents.ts";
import { loginOf } from "./people.ts";
import { noteSteps, personalNote } from "./note.ts";
import { prepareRecords, sourceOf, taskKey } from "./record.ts";

const pages = /^(?:collaboration|agent\/collaboration)\/(?:(?:records\/)?tasks\/|(?:records\/)?tasks-db\/)/i;
const conflictMark = /^(?:<{7,}|\|{7,}|={7,}|>{7,})(?:[ \t]|$)/;
function taskDbLog(file: OldFile): OldFile {
  const text = file.text.replace(/([^\r\n]*)(\r?\n|$)/g, (whole: string, body: string, eol: string) => {
    if (!body && !eol) return "";
    let row: unknown = null;
    try { row = JSON.parse(body.replace(/^\uFEFF/, "")); } catch {}
    return isTaskDbRow(row) || conflictMark.test(body) ? whole : " ".repeat(body.length) + eol;
  });
  return { ...file, text };
}
const more = { en: "Check this other content from the old task.", zh: "请核对旧任务中的另一份内容。" };
const unread = { en: "This task record is incomplete or unreadable. Its original words remain here.", zh: "这条任务记录不完整或无法读取，已保留原文。" };

function *journalTasks(files: OldFile[], remarks: Remark[]): Generator<void, OldTask[]> {
  const groups = new Map<string, OldEvent[]>();
  for (const { path, text } of files) {
    yield;
    const event: OldEvent = { ...JSON.parse(text), path, text };
    if (!groups.has(event.entityId)) groups.set(event.entityId, []);
    groups.get(event.entityId)!.push(event);
  }
  const result: OldTask[] = [];
  for (const [id, events] of groups) {
    yield;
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

function *documents(files: OldFile[], source: OldSource, remarks: Remark[]) {
  const { byNote, entries } = yield* readPolicyDocuments(files, source, remarks, unread, sha256);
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
  const boxes = new WeakMap<object, OldPage[]>();
  async function prepare(source: OldSource, mention?: (text: string) => void) {
    const notes: OldPage[] = [], logs: OldFile[] = [], metadata: OldFile[] = [], journal: OldFile[] = [], remarks: Remark[] = [];
    const roster = rosterOf(source.roster);
    const finished = await finishedTasks(source);
    for await (const file of source.files(path => !taskHistory(path))) {
      if (file.event) journal.push(file);
      else if (policyFile.test(file.path)) {
        metadata.push(file);
        if (/\.jsonl$/i.test(file.path)) {
          const copyLog = taskDbLog(file);
          if (copyLog.text.trim()) logs.push(copyLog);
        }
      }
      else if (file.path.endsWith(".jsonl")) logs.push(file);
      else {
        const page = await inTurns(noteSteps(file.path, file.text, source.edition, source.isHere, roster), source.pause);
        if (mention && page.project.trim() && !source.private(page.path)) mention(page.project);
        if (page.copyOf) remarks.push({ is: "version", says: more, path: file.path, words: file.text });
        if (page.tasks.length || page.boxes.length || page.remarks.length) notes.push(page);
      }
    }
    if (source.pair && source.edition === "team") {
      const linked: OldPage[] = [];
      for (const page of notes) if (page.boxes.length) {
        const own = page.boxes.map(box => ({
          ...box, former: box.personalId ?? box.former, others: [], status: box.mark === "/" ? "todo" as const : box.status,
          task: { given: { title: box.title, assignees: [] }, unclear: [] },
        }));
        linked.push({ ...page, edition: "personal", boxes: own, tasks: [], remarks: [] });
      }
      boxes.set(source.pair, linked);
    } else if (source.pair) {
      for (const page of boxes.get(source.pair) ?? []) notes.push(page);
      boxes.delete(source.pair);
    }
    const join = await inTurns(documents(metadata, source, remarks), source.pause);
    metadata.length = 0;
    const pageIds = new Set(notes.flatMap(page => page.tasks.map(task => task.id)));
    const events = await inTurns(logSteps(logs, pageIds), source.pause);
    logs.length = 0;
    const history = await inTurns(journalTasks(journal, remarks), source.pause);
    journal.length = 0;
    const parts = () => ({ pages: [] as OldPage[], tasks: [] as OldTask[], gone: [] as Gone[], remarks: [] as Remark[] });
    const shared = parts(), personal = parts(), privateIds = new Set<string>();
    const hidden = (path: string, at: string) => {
      source.file(path, at);
      return source.private(path);
    };
    const side = (task: OldTask) => {
      const at = task.updatedAt || task.createdAt;
      if (![task.place.path, task.note, task.home?.path, ...task.links].some(path => path && hidden(path, at))) return shared;
      privateIds.add(task.id);
      return personal;
    };
    let checked = 0;
    for (const page of notes) {
      const home = hidden(page.path, "") ? personal : shared;
      const visible: OldTask[] = [], hiddenTasks: OldTask[] = [];
      for (const entry of page.tasks) {
        if (++checked % 64 === 0) await source.pause();
        const task = join(entry);
        (side(task) === shared && home === shared ? visible : hiddenTasks).push(task);
      }
      for (const scope of [shared, personal]) {
        const tasks = scope === shared ? visible : hiddenTasks;
        if (tasks.length || home === scope && page.boxes.length) scope.pages.push({ ...page, tasks, boxes: home === scope ? page.boxes : [], remarks: [] });
      }
      for (const remark of page.remarks) (remark.id && privateIds.has(remark.id) ? personal : home).remarks.push(remark);
    }
    for (const list of [events.tasks, history]) for (const task of list) {
      if (++checked % 64 === 0) await source.pause();
      side(task).tasks.push(task);
    }
    for (const deletion of events.gone ?? []) (privateIds.has(deletion.id) || source.private(deletion.place.path) ? personal : shared).gone.push(deletion);
    for (const list of [remarks, events.remarks]) for (const remark of list) {
      const mine = remark.id && privateIds.has(remark.id) || remark.path && source.private(remark.path);
      (mine ? personal : shared).remarks.push(remark);
    }
    notes.length = history.length = remarks.length = 0;
    const readers: OldKind<typeof tasks>["read"][] = [];
    for (const part of [shared, personal]) {
      if (!part.pages.length && !part.tasks.length && !part.gone.length && !part.remarks.length) continue;
      const mine = part === personal, pending: Gone[] = [];
      const all = await inTurns(settleSteps(part.pages, part, {
        person: source.person, removed: deletion => pending.push(deletion),
        made(id) {
          const row = look.get(tasks, taskKey(id)) ?? look.deleted(tasks, taskKey(id));
          return row?.$.private === mine && row.$.made.old ? row.$.made : undefined;
        },
      }), source.pause);
      part.pages.length = part.tasks.length = part.remarks.length = part.gone.length = 0;
      const counted = new Set<string>();
      for (const task of all.tasks) {
        if (++checked % 64 === 0) await source.pause();
        for (const path of [task.home?.path, task.note, ...task.links]) if (path) await source.ensure?.(path, task.updatedAt || task.createdAt);
        counted.add(task.id);
        if (mention && !mine && task.project.trim()) mention(task.project);
      }
      const revisions = events.revisions;
      readers.push(async function *read(source) {
        function *report(rows: readonly Remark[]) {
          for (const remark of rows) {
            const id = remark.id ?? JSON.stringify([remark.path, remark.line, remark.endLine]);
            const unread = remark.is === "damaged" && !counted.has(id);
            if (unread) counted.add(id);
            yield { remark, unread, private: mine };
          }
        }
        yield* report(all.remarks);
        all.remarks.length = 0;
        for (const { id, at, place, rev } of pending) {
          yield { key: taskKey(id), record: { from: sourceOf[source.edition], place: place.path, at, ...(rev && { rev }), values: null }, private: mine };
        }
        const task = (id: string) => oldTaskWriter.destination(look, taskKey(id), sourceOf[source.edition], mine);
        const convert = await inTurns(prepareRecords(all.tasks, { ...source, task }, remarks), source.pause);
        yield* report(remarks);
        all.tasks.reverse();
        while (all.tasks.length) {
          const old = all.tasks.pop()!;
          remarks.length = 0;
          const { later: { repeat, ...other }, ...task } = convert(old);
          yield* report(remarks);
          const finish = old.status === "done" && finished.get(old.id);
          const version = old.kind === "events" ? revisions?.get(old.id) : undefined;
          const record = version ? { ...task.record, at: task.record.at || version.at, ...(version.rev && { rev: version.rev }) } : task.record;
          yield { ...task, record: finish ? { ...record, values: { ...record.values, oldFinish: finish } } : record, ...(version?.deletedRev && { deletedRev: version.deletedRev }), later: { ...other, repetition: repeat }, private: mine };
        }
        remarks.length = 0;
      });
    }
    return async function *read(source: OldSource) {
      for (const reader of readers) yield* reader(source);
    };
  }
  return {
    feature: oldTaskWriter.team.feature, writer: oldTaskWriter, personalNote, inspects: taskHistory,
    accepts: (path, event) => event !== undefined ? event === "task" : /^Orbit\/data\/tasks\/.*\.jsonl$/.test(path) ||
      (/^(?:collaboration|agent\/collaboration)\//i.test(path) ? pages.test(path) && (policyFile.test(path) || path.endsWith(".md")) : /\.md$/i.test(path)),
    prepare,
    async *read(source) { yield* (await prepare(source))(source); },
  };
}
