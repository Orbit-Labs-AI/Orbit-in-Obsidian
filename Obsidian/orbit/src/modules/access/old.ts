import { oldPlaceWriter, places, priorities, type Edits, type Place } from "../../contracts/access.ts";
import type { OldFile, OldKind, OldSource, Reading } from "../../contracts/old-records.ts";
import { sha256, type Values } from "../../kernel/index.ts";
import { folderKey } from "../../shared/home.ts";
import { login } from "../../shared/old-discussion.ts";
import { readPolicyDocuments, policyFile, type DocumentLine } from "../../shared/old-documents.ts";
import { inTurns, plain, type Remark } from "../../shared/old.ts";
import { placeKey } from "./key.ts";

const rules = "Tools/obsidian/access.json";
const damaged = { zh: "旧版规则不完整或写入者不符。上次接管的规则保持不变，请核对原文件。", en: "An old rule is incomplete or has the wrong writer. The last imported rules remain in place. Check the original file." };
const missing = { zh: "还无法确定规则对应的笔记。请待文件到齐后再接管。", en: "The note for this rule is not known yet. Try again when its files have arrived." };
const disputed = { zh: "无法确认原所有者或先前规则，仅保留较严格的权限。请维护者核对。", en: "The former owner or a previous rule could not be confirmed. Only the stricter permission was kept. A maintainer should review it." };
type Rule = Values<typeof places>;
type Result = Reading<typeof places>;

function people(list: unknown, source: OldSource) {
  if (!Array.isArray(list) || list.length > 100) return null;
  const result = new Set<string>();
  for (const id of list) {
    const name = typeof id === "string" ? id.trim().replace(/^@/, "").toLowerCase() : "";
    if (!login(name)) return null;
    result.add(source.person(name) ?? name);
  }
  return [...result];
}

function valid(path: string) {
  return path.length <= 1_000 && !/[\\\u0000-\u001f]/.test(path) &&
    !/^(?:orbit|collaboration|agent\/collaboration)(?:\/|$)/i.test(path) &&
    path.split("/").every(part => part && !part.startsWith(".") && part.trim() === part);
}

async function parse(text: string, source: OldSource) {
  if (!text || text.length > 65_536) return null;
  let file: unknown;
  try { file = JSON.parse(text); } catch { return null; }
  if (!plain(file) || file.schema !== 1 || file.enforce !== undefined && typeof file.enforce !== "boolean" ||
    file.rules !== undefined && !plain(file.rules)) return null;
  const entries = Object.entries(file.rules ?? {});
  if (entries.length > 200) return null;
  const seen = new Set<string>(), items: Result[] = [];
  for (const [key, raw] of entries) {
    const path = key.replace(/\/$/, "").normalize("NFC"), folder = key.endsWith("/"), id = folderKey(path) + (folder ? "/" : "");
    if (seen.has(id) || key.length > 512 || !valid(path) || !plain(raw) ||
      Object.keys(raw).some(k => !["owners", "editors", "duty"].includes(k))) return null;
    seen.add(id);
    const duty = raw.duty === undefined ? "" : raw.duty;
    const owners = people(raw.owners === undefined ? [] : raw.owners, source);
    const everyone = Array.isArray(raw.editors) && raw.editors.length === 1 && raw.editors[0] === "*";
    const editors = people(raw.editors === undefined || everyone ? [] : raw.editors, source);
    if (!owners || !editors || typeof duty !== "string" || duty.length > 200) return null;
    const edits = raw.editors === undefined ? null : everyone ? "everyone" : editors.length ? "chosen" : "owners";
    if (!folder) await source.ensure?.(path, "");
    const note = folder ? null : source.file(path, "");
    const mine = source.private(folder ? path + "/-" : path);
    if (!folder && !note) {
      items.push({ remark: { path: rules, words: key, is: "waiting", says: missing }, waiting: true, private: mine });
      continue;
    }
    const values: Rule = { path, note, duty: duty.trim(), locked: false, owners, editors, edits, oldEnforced: file.enforce === true };
    items.push({ key: placeKey(note ? { note } : { folder: path }), private: mine, record: { from: "access.json", place: rules, values } });
  }
  return { enforced: file.enforce === true, items };
}

function policy(lines: readonly DocumentLine[], source: OldSource, entries: ReadonlyMap<string, DocumentLine>) {
  let edits: Edits | null = null, editors: string[] | null = null, priority: Place["priority"] = null, unclear = false;
  for (const line of lines) {
    const { op, after, patch } = line;
    if (op === "owner" || after && (!entries.has(after) || entries.get(after)!.document !== line.document)) unclear = true;
    if (op !== "update") continue;
    if (typeof patch.priority === "string" && Object.hasOwn(priorities, patch.priority)) priority = patch.priority as NonNullable<Place["priority"]>;
    if (patch.priority === "none") priority = null;
    if ("permission" in patch) {
      if (patch.permission === "owner") edits = "owners";
      else if (patch.permission === "participants") edits ??= "chosen";
      else if (patch.permission !== "team") unclear = true;
    }
    if ("editors" in patch) {
      const here = people(patch.editors, source);
      if (!here) unclear = true;
      else editors = editors === null ? here : here.filter(name => editors!.includes(name));
    }
  }
  return { edits: unclear ? "owners" as const : edits, editors: !unclear && edits === "chosen" ? editors ?? [] : [], priority, unclear };
}

export const oldPlaces: OldKind<typeof places> = {
  feature: oldPlaceWriter.team.feature, writer: oldPlaceWriter,
  accepts: path => path === rules || policyFile.test(path),
  async *read(source) {
    if (source.edition !== "team") return;
    const logs: OldFile[] = [], remarks: Remark[] = [];
    let folderRules: Awaited<ReturnType<typeof parse>> | undefined;
    for await (const { path, text } of source.files()) {
      if (path === rules) folderRules = await parse(text, source);
      else if (policyFile.test(path)) logs.push({ path, text });
    }
    if (folderRules === null) {
      await source.pause();
      for await (const file of source.files(path => path === rules)) folderRules = await parse(file.text, source);
      if (!folderRules) yield { unread: true, remark: { path: rules, is: "damaged", says: damaged } };
    }
    if (folderRules) yield* folderRules.items;
    const { entries, byNote } = await inTurns(readPolicyDocuments(logs, source, remarks, damaged, sha256), source.pause);
    for (const { words: _words, ...remark } of remarks) yield { unread: true, remark };
    for (const [key, lines] of byNote) {
      await source.pause();
      const last = lines.at(-1)!;
      const at = lines.findLast(line => line.note === key && (line.op === "move" || line.op === "restore")) ?? last;
      await source.ensure?.(at.file, at.at);
      const path = at.file, note = source.file(path, at.at), mine = lines.some(line => source.private(line.file));
      if (!note || !valid(path)) {
        yield { waiting: true, private: mine, remark: { is: "waiting", path: at.path, line: at.line, says: missing } };
        continue;
      }
      const { edits, editors, priority, unclear } = policy(lines, source, entries);
      if (unclear) yield { private: mine, remark: { is: "review", path: last.path, line: last.line, says: disputed } };
      if (!edits && !priority) continue;
      const values: Rule = { path, note, duty: "", locked: false, edits, editors, priority, oldEnforced: !!folderRules?.enforced };
      yield { key: placeKey({ note }), private: mine, record: { from: "tasks-db", place: last.path, at: last.at,
        made: { by: { person: source.person(lines[0]!.actor) ?? lines[0]!.actor }, at: lines[0]!.at },
        by: { person: source.person(last.actor) ?? last.actor }, values } };
    }
  },
};
