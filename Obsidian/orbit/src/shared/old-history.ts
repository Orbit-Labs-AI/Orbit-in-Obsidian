import type { OldRemark, OldSource } from "../contracts/old-records.ts";
import { oldLines, plain, timeOf, UUID } from "./old.ts";

export const taskHistory = (path: string) => /^(?:(?:Collaboration|Agent\/collaboration)\/(?:log\/)?(?:packs\/)?history\/.*\.json|Orbit\/data\/history\/.*\.jsonl)$/.test(path);
const unread = { zh: "无法读取这条旧任务历史，已保留原文。", en: "This task history entry could not be read. Its original words are kept." };
type Snapshot = Record<string, unknown>;
export interface OldChange {
  readonly id: string; readonly event: string; readonly path: string; readonly task: string; readonly device: string;
  readonly at: string; readonly person: string | null; readonly before: Snapshot | null; readonly after: Snapshot | null;
}
function items(rows: unknown) {
  const found = new Map<string, Snapshot>();
  if (Array.isArray(rows)) for (const row of rows) if (plain(row) && typeof row.id === "string") found.set(row.id, plain(row.values) ? row.values : row);
  return found;
}

export async function *oldChanges(source: OldSource, digest: (words: string) => string): AsyncGenerator<OldChange | OldRemark> {
  const seen = new Set<string>();
  const intents = new Map<string, { action: string; task: string; actor: unknown; values: Snapshot | null }>();
  const completed: { record: Snapshot; action: string; task: string; path: string; at: string; device: string }[] = [];
  for await (const { path, text } of source.files(taskHistory)) {
    if (path.endsWith(".index.json")) continue;
    const bad = (words: string, line?: number): OldRemark => ({ is: "damaged", says: unread, path, words, ...(line && { line }) });
    if (source.edition === "personal") {
      const device = path.slice(path.lastIndexOf("/") + 1, -6);
      for (const { words, value, line } of oldLines(text)) {
        if (line % 128 === 0) await source.pause();
        if (!plain(value) || value.v !== 1 || typeof value.at !== "string" || !Number.isFinite(timeOf(value.at)) ||
          typeof value.id !== "string" || !UUID.test(value.id) || typeof value.event !== "string") {
          yield bad(words, line); continue;
        }
        const id = digest(words);
        if (seen.has(id)) continue;
        seen.add(id);
        yield { id, event: value.event, path, task: value.id, device, at: new Date(timeOf(value.at)).toISOString(), person: source.person("me"),
          before: plain(value.before) ? value.before : null, after: plain(value.after) ? value.after : null };
      }
      continue;
    }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { yield bad(text); continue; }
    const packed = path.includes("/packs/");
    if (packed && (!plain(raw) || raw.schema !== 1 || !Array.isArray(raw.records))) { yield bad(text); continue; }
    const records: unknown[] = packed && plain(raw) && Array.isArray(raw.records) ? raw.records : [raw];
    let n = 0;
    for (const record of records) {
      if (++n % 128 === 0) await source.pause();
      if (!plain(record) || record.schema !== 1 || typeof record.id !== "string" || !UUID.test(record.id) ||
        typeof record.at !== "string" || !Number.isFinite(timeOf(record.at)) || typeof record.action !== "string") {
        yield bad(JSON.stringify(record)); continue;
      }
      if (seen.has(record.id)) continue;
      seen.add(record.id);
      const operation = /^(create-task|accept-candidate|task-update|tasks-api-toggle|source-edit)-(intent|completed)$/.exec(record.action);
      if (operation && typeof record.taskId === "string") {
        const action = operation[1]!, task = record.taskId;
        if (operation[2] === "intent") {
          const fields = record.patch ?? record.after;
          intents.set(record.id, { action, task, actor: record.actor, values: plain(fields) ? fields : null });
        } else {
          completed.push({ record, action, task, path, at: new Date(timeOf(record.at)).toISOString(), device: typeof record.observedBy === "string" ? record.observedBy : "" });
        }
        continue;
      }
      const before = items(record.before), after = items(record.after);
      const person = typeof record.actor === "string" ? source.person(record.actor) : null;
      const device = typeof record.observedBy === "string" ? record.observedBy : "";
      const ids = Array.isArray(record.ids) ? record.ids.filter((id): id is string => typeof id === "string" && !!id) : [];
      for (const task of new Set([...before.keys(), ...after.keys(), ...ids])) {
        yield { id: record.id + ":" + task, event: record.action, path, task, device, at: new Date(timeOf(record.at)).toISOString(), person,
          before: before.get(task) ?? null, after: after.get(task) ?? (record.action === "completed" ? { status: "done" } : null) };
      }
    }
  }
  const applied = new Set<string>();
  for (const { record, action, task, path, at, device } of completed) {
    const id = typeof record.intent === "string" ? record.intent : "", intent = intents.get(id);
    if (!intent || intent.action !== action || intent.task !== task || intent.actor !== record.actor) {
      yield { is: "damaged", says: unread, path, words: JSON.stringify(record) };
      continue;
    }
    if (applied.has(id)) continue;
    applied.add(id);
    const person = typeof record.actor === "string" ? source.person(record.actor) : null;
    const event = action === "create-task" || action === "accept-candidate" ? "created" : "changed";
    yield { id, event, task, path, at, device, person, before: null, after: intent.values };
  }
}
