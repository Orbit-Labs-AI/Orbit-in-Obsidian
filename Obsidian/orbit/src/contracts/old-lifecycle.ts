import { archivedPath, canRegisterPath } from "./document.ts";
import type { OldFile, OldSource } from "./old-records.ts";
import { digest, type Key } from "../kernel/index.ts";

interface Checks {
  plain(value: unknown): value is Record<string, unknown>;
  timeOf(value: string): number;
  readonly UUID: RegExp;
  earlierNote(value: unknown): value is string;
}

const team = /^(?:Collaboration|Agent\/collaboration)\/(?:log\/)?lifecycle\/(?:\d{4}-\d{2}\/)?([0-9a-f-]+)\.json$/;
const personal = /^Orbit\/data\/state\/lifecycle-ops(?:--[0-9a-f-]+)?\.json$/;
export const lifecyclePath = (path: string) => team.test(path) || personal.test(path);
const says = { zh: "无法核实旧版文件操作是否完成。请对照原记录检查，文件未移动。", en: "Check the earlier file operation. Orbit could not verify that it finished and did not move any files." };
export const lifecycleIssue = (file: OldFile) => ({ private: true, waiting: true, remark: { is: "lifecycle", says, path: file.path, words: file.text } });
const list = (v: unknown) => Array.isArray(v) ? v : [];

interface Entry {
  id: string; at: string; action: "archive" | "delete" | "restore"; source: OldFile; author: string;
  paths: { path: string; to: string; back: boolean }[]; restores: string[]; taken: string[];
}

function parse(file: OldFile, v: unknown, source: OldSource, { plain, timeOf, UUID, earlierNote }: Checks): Entry | undefined {
  const solo = source.edition === "personal";
  if (!plain(v) || typeof v.id !== "string" || !UUID.test(v.id) || typeof v.at !== "string" || !Number.isFinite(timeOf(v.at)) ||
      v.action !== "archive" && v.action !== "delete" && v.action !== "restore") return;
  if (solo ? v.state || v.returning || v.action === "restore" :
    v.schema !== 1 || v.state !== "applied" || team.exec(file.path)?.[1] !== v.id || typeof v.actor !== "string" ||
    list(v.errors).length || list(v.attachments).length || list(v.supersedes).length) return;
  const author = source.person(solo ? "me" : String(v.actor));
  if (!author) return;
  const paths: Entry["paths"] = [], taken: string[] = [];
  for (const row of list(solo ? v.moves : v.documents)) {
    if (!plain(row)) return;
    const path = solo ? row.from : row.path, to = row.to;
    if (!earlierNote(path) || !canRegisterPath(path) || (v.action === "archive" ? !earlierNote(to) || !canRegisterPath(to) || !archivedPath(to) || archivedPath(path) : to !== "")) return;
    paths.push({ path, to: String(to), back: solo && row.back === true });
  }
  if (!paths.length || paths.length > 5_000) return;
  for (const item of list(solo ? v.tasks : v.items)) {
    if (!plain(item) || typeof item.id !== "string" || !UUID.test(item.id) || !solo && (!item.done || item.step === "purge")) return;
    if (solo || item.kind === "task" && item.choice === v.action) taken.push("task:" + item.id);
  }
  const restores = list(v.restores);
  if (restores.some(id => typeof id !== "string" || !UUID.test(id)) || (v.action === "restore") !== !!restores.length) return;
  return { id: v.id, action: v.action, at: v.at, source: file, paths, author, restores, taken };
}

export async function* earlierActions(source: OldSource, checks: Checks) {
  const { timeOf } = checks;
  const entries = new Map<string, Entry>(), uncertain = new Set<string>(), returned = new Set<string>();
  for await (const file of source.files(lifecyclePath)) {
    if (source.edition === "personal" ? !personal.test(file.path) : !team.test(file.path)) continue;
    let body: unknown;
    try { body = JSON.parse(file.text); } catch { yield lifecycleIssue(file); continue; }
    const rows = source.edition === "personal" && Array.isArray(body) ? body : [body];
    for (const raw of rows) {
      await source.pause();
      const entry = parse(file, raw, source, checks);
      if (!entry) { yield lifecycleIssue({ ...file, text: JSON.stringify(raw) }); continue; }
      if (entries.has(entry.id)) { uncertain.add(entry.id); yield lifecycleIssue(file); continue; }
      entries.set(entry.id, entry);
    }
  }
  for (const entry of entries.values()) if (!uncertain.has(entry.id)) {
    for (const prior of entry.restores) {
      const old = entries.get(prior);
      if (old && timeOf(old.at) <= timeOf(entry.at) && old.paths.every(one => entry.paths.some(other => other.path === one.path))) returned.add(prior);
    }
  }
  for (const entry of entries.values()) {
    if (uncertain.has(entry.id) || returned.has(entry.id) || entry.action === "restore") continue;
    for (const { path, to, back } of entry.paths) {
      if (back) continue;
      const id = digest(JSON.stringify([source.edition, entry.id, path, to]));
      if (to && source.isHere(path) && !source.isHere(to) &&
          (source.retained?.("move:" + id, entry.source.path) || source.retained?.("file:" + id, entry.source.path))) continue;
      if (source.isHere(path) || to && !source.isHere(to)) { yield lifecycleIssue(entry.source); continue; }
      const signed = { at: entry.at, by: { person: entry.author } };
      yield {
        key: `move:${id}` as Key<"move">,
        private: source.private(path) || !!to && source.private(to),
        record: { from: source.edition + ":lifecycle", place: entry.source.path, ...signed, made: signed },
        entry, path, to,
      };
    }
  }
}
