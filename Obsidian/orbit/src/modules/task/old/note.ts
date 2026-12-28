import { statuses, type Status } from "../../../contracts/task.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../../shared/markdown/tree.ts";
import { compare, oneLine, sha256, UUID, uuidOf, type Remark } from "../../../shared/old.ts";
import { readFields, type Edition, type OldTask } from "./fields.ts";
import { linesOf, versionsOf, type Line } from "./lines.ts";
import { boxStatus, readTaskPage, type Damaged, type Region } from "./page.ts";

export interface OldBox {
  readonly id: string | null;
  readonly former: string;
  readonly block: string | null;
  readonly at: string;
  readonly title: string;
  readonly mark: string;
  readonly status: Status;
  readonly line: number;
  readonly endLine: number;
  readonly headings: readonly string[];
  readonly parent: number | null;
}
export interface OldPage {
  readonly path: string;
  readonly edition: Edition;
  readonly copyOf: string | null;
  readonly tasks: readonly OldTask[];
  readonly boxes: readonly OldBox[];
  readonly project: string;
  readonly rest: readonly Region[];
  readonly remarks: readonly Damaged[];
}

const COPY = [
  /^(.*) \(Conflict \d{4}-\d{2}-\d{2}[^()]*\)$/i, /^(.*) \([^()]*(?:conflicted copy|冲突副本|的冲突文件)[^()]*\)$/i, /^(.*) \(Conflicted copy [^()]*\)$/i, /^(.*)\.sync-conflict-\d{8}-\d{6}(?:-\w+)?$/,
];
export function copyOf(path: string, isHere: (path: string) => boolean): string | null {
  const [, stem, end] = /^(.*?)(\.\w+)$/.exec(path) ?? [];
  if (!stem) return null;
  for (const sign of COPY) { const found = sign.exec(stem); if (found) return found[1]! + end; }
  const numbered = /^(.*) \d{1,2}$/.exec(stem);
  return numbered && isHere(numbered[1]! + end) ? numbered[1]! + end : null;
}

const says = {
  property: { zh: "这个属性无法识别，原文附在这里。", en: "This property can't be understood. It stands here as it was." },
  id: { zh: "这一页的任务编号已损坏，任务未导入；页面保持原样。", en: "The ID of the task in this page is damaged, so the task wasn't taken over. The page stays as it is." },
  conflict: { zh: "这一页留有未解决的 Git 冲突。复选框取自当前版本，页面保持原样。", en: "This page holds an unsettled Git conflict. Its checkboxes were read from the current version, and the page stays as it is." },
} as const;

function scalar(raw: string): unknown {
  const text = raw.trim();
  if (/^".*"$/s.test(text)) try { return JSON.parse(text); } catch { return undefined; }
  if (/^'.*'$/s.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  const bare = text.replace(/(?:^|\s)#.*$/, "").trim();
  if (bare === "" || bare === "~" || bare === "null") return null;
  if (/^(?:true|false)$/i.test(bare)) return bare.toLowerCase() === "true";
  if (/^-?\d+(?:\.\d+)?$/.test(bare)) return Number(bare);
  if (bare.startsWith("[")) return bare.endsWith("]") ? [...bare.slice(1, -1).matchAll(/\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]*)\s*(?:,|$)/g)].map(one => scalar(one[1]!)).filter(one => one !== null) : undefined;
  return /^[{&*!|>@`"'%]/.test(bare) && !/^@[a-z0-9-]+$/i.test(bare) ? undefined : bare;
}
function propertiesOf(lines: readonly Line[]) {
  const found: Record<string, unknown> = {}, unread: { readonly name: string; readonly words: string; readonly line: number }[] = [];
  if (lines[0]?.text.trimEnd() !== "---") return { found, unread, body: 0 };
  const end = lines.findIndex((one, at) => at > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(one.text));
  if (end < 0) return { found, unread, body: 0 };
  for (let at = 1; at < end; at++) {
    const [, name, first] = /^([\w -]+?):(?:[ \t]+(.*))?$/.exec(lines[at]!.text) ?? [];
    if (!name) continue;
    const from = at, below: string[] = [];
    while (at + 1 < end && /^(?:[ \t]+|-[ \t]|-$|$)/.test(lines[at + 1]!.text)) below.push(lines[++at]!.text);
    const rows = below.filter(one => one.trim()), folded = /^([|>])[+-]?\d?$/.exec(first?.trim() ?? "");
    let value: unknown;
    if (folded) {
      const indent = Math.min(...rows.map(one => /^\s*/.exec(one)![0].length));
      value = below.map(one => one.slice(indent)).join(folded[1] === "|" ? "\n" : " ").trimEnd();
    } else if (!rows.length) value = scalar(first ?? "");
    else if (!first?.trim() && rows.every(one => /^\s*-(?:\s|$)/.test(one))) value = rows.map(one => scalar(one.replace(/^\s*-\s*/, ""))).filter(one => one !== null);
    if (value === undefined || (Array.isArray(value) && value.includes(undefined))) unread.push({ name, words: lines.slice(from, at + 1).map(one => one.text).join("\n"), line: from });
    else if (value !== null) found[name] = value;
  }
  return { found, unread, body: end + 1 };
}

const login = (value: unknown) => typeof value === "string" ? value.trim().replace(/^@/, "").toLowerCase() : value;
const logins = (value: unknown) => (typeof value === "string" ? value.split(/[\s,]+/).filter(Boolean) : Array.isArray(value) ? value : value === undefined ? [] : [value]).map(login);
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const NAMES = /^[\s,，;；、]*(?:@[a-z0-9-]+[\s,，;；、]*)+$/i;
const former = (seed: string) => sha256(seed).slice(0, 30).replace(/^(.{8})(.{4})(.{3})(.{3})(.{12})$/, "$1-$2-4$3-8$4-$5");

const ID_END = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/, NOTE_ID = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/, STATE = /<!--\s*orbit-status:([a-z-]+)\s*-->/;
const signs = /<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g;

function boxesOf(path: string, text: string, edition: Edition, lineOf: (line: number) => number): OldBox[] {
  if (!/\[[^\]]\]/.test(text)) return [];
  const tree = parse(text), boxes: OldBox[] = [], at = new Map<Block, number>(), counts = new Map<string, number>(), trail: { readonly level: number; readonly title: string }[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "heading") {
      while (trail.length && trail.at(-1)!.level >= block.level) trail.pop();
      trail.push({ level: block.level, title: oneLine(block.title.replace(ID_END, "")) });
      continue;
    }
    if (block.kind !== "item" || block.checkbox === null) continue;
    const { line, endLine, own } = tree.locate(block), rows = ownRows(tree, block, own), first = rows[0]!;
    const name1 = tree.marks(block).find(one => one.kind === "id")?.value ?? ID_END.exec(first)?.[1] ?? null, given = name1?.startsWith("orbit-") ? name1.slice(6) : tree.marks(block).find(one => one.kind === "orbit-id")?.value ?? NOTE_ID.exec(first)?.[1] ?? "";
    const title = oneLine(first.replace(ID_END, "").replace(signs, "").replace(ID_END, ""));
    if (!title) continue;
    const id = UUID.test(given) ? given : null, name = name1 ?? oneLine(rows.join("\n").replace(signs, "").replace(ID_END, "")), nth = counts.get(name) ?? 0;
    counts.set(name, nth + 1);
    const inline = STATE.exec(first)?.[1], mark = block.checkbox;
    let parent: number | null = null;
    for (let up = tree.locate(block).parent; up && parent === null; up = tree.locate(up).parent) parent = at.get(up) ?? null;
    at.set(block, boxes.length);
    boxes.push({
      id, block: name1, at: placeOf(tree, "file:0", spotOf([block])).slice(6), title, mark, parent, line: lineOf(line), endLine: lineOf(endLine), headings: trail.map(one => one.title),
      former: edition === "team" ? uuidOf(`${path}\0${name}\0${nth}`) : former(`cb:${path}:${lineOf(line)}:${first.trimEnd()}`),
      status: /x/i.test(mark) ? "done" : edition === "team" && inline && Object.hasOwn(statuses, inline) ? inline as Status : edition === "personal" && mark === "/" ? "todo" : boxStatus(mark),
    });
  }
  return boxes;
}
const QUOTED = /^((?: {0,3}> ?)*)([ \t]*)/, depth = (marks: string) => marks.replace(/[^>]/g, "").length;
function ownRows(tree: MarkdownTree, block: Block, own: { readonly from: number; readonly to: number }): string[] {
  const lead = QUOTED.exec(tree.text.slice(tree.text.lastIndexOf("\n", own.from - 1) + 1, own.to))!, all = tree.text.slice(own.from, own.to).split(/\r?\n/), rows = [all[0]!];
  for (const row of all.slice(1)) {
    const [, marks, indent] = QUOTED.exec(row)!, text = row.slice(marks!.length);
    if (text.trim() && (depth(marks!) < depth(lead[1]!) || indent!.length <= lead[2]!.length)) break;
    rows.push(text);
  }
  rows[0] = rows[0]!.replace(/^.*?\[[^\]]\]\s*/, "");
  for (const child of block.children) if (child.kind === "paragraph" && tree.locate(child).from >= own.to) rows.push(...tree.source(child).split(/\r?\n/));
  return rows;
}

export function readNote(path: string, text: string, edition: Edition, isHere: (path: string) => boolean = () => false): OldPage {
  const lines = linesOf(text), page = text.includes("orbit-task") || text.includes("orbit-status-section") ? readTaskPage(path, text, lines) : null;
  const { found, unread, body } = propertiesOf(lines), remarks: Damaged[] = [...page?.remarks ?? []], tasks: OldTask[] = [...page?.tasks ?? []];
  const versions = versionsOf(lines), current = versions[0]!, region = page?.region;
  if (versions.length > 1 && !region) remarks.push({ is: "version", says: says.conflict, path });
  for (const one of unread) if (one.name.startsWith("orbit_") || one.name === "Owner") remarks.push({ is: "value", says: says.property, words: one.words, field: one.name, path, line: one.line, endLine: one.line + one.words.split("\n").length - 1 });
  const kept = region ? current.filter(one => one.to <= region.from || one.from >= region.to) : current;
  const boxes = /\.excalidraw\.md$/i.test(path) || Object.hasOwn(found, "excalidraw-plugin") ? [] : boxesOf(path, kept.length === lines.length ? text : kept.map(one => one.text).join("\n"), edition, line => kept[line]?.line ?? line);
  const kind = found.orbit_kind;
  if (kind === "task" || kind === "document-task") {
    const task = noteTask(path, found, kind, edition, lines, body, boxes, remarks);
    if (task) tasks.push(task);
  }
  return {
    path, edition, copyOf: copyOf(path, isHere), tasks, remarks, project: typeof found.orbit_project === "string" ? found.orbit_project : "",
    boxes: kind === "task" ? boxes.filter(one => one.id !== found.orbit_id) : boxes, rest: page?.region ? page.rest : text.trim() ? [{ from: 0, to: text.length }] : [],
  };
}

function noteTask(path: string, found: Readonly<Record<string, unknown>>, kind: "task" | "document-task", edition: Edition, lines: readonly Line[], body: number, boxes: readonly OldBox[], remarks: Remark[]): OldTask | null {
  const isWhole = kind === "document-task", place = { path, line: 0, endLine: lines.length - 1 }, own = isWhole ? found.orbit_document_id ?? found.orbit_id : found.orbit_id;
  const file = nameOf(path), title = typeof found.orbit_title === "string" ? found.orbit_title : "";
  const id = typeof own === "string" && UUID.test(own) ? own : isWhole ? edition === "personal" ? former(`doc:${path}`) : uuidOf(`${path}\0${oneLine(title || file)}\0${0}`) : null;
  if (!id || (own !== undefined && own !== id)) remarks.push({ is: "damaged", says: says.id, words: String(own ?? ""), path, line: 0, endLine: 0 });
  if (!id || (own !== undefined && own !== id)) return null;
  const box = isWhole ? undefined : boxes.find(one => one.id === id), names = lines.slice(body).find(one => one.text.trim())?.text ?? "";
  const given: Record<string, unknown> = {
    title: title || (isWhole ? file : box?.title ?? file), description: found.orbit_description, status: found.orbit_status ?? (isWhole ? edition === "personal" ? "todo" : "backlog" : box?.status),
    priority: found.orbit_priority, due: found.orbit_due, labels: found.orbit_labels, project: found.orbit_project, cycle: found.orbit_cycle, archived: found.orbit_archived, rank: found.orbit_rank,
    parentId: found.orbit_parent_id, blockedBy: found.orbit_blocked_by, related: found.orbit_related, decisionId: found.orbit_decision, note: isWhole ? undefined : found.orbit_related_note,
    ...(edition === "team" && {
      owner: login(found.Owner ?? found.orbit_owner ?? found.orbit_author), permission: found.orbit_permission, editors: logins(found.orbit_editors),
      assignees: [...logins(found.orbit_assignees), ...(isWhole && NAMES.test(names) ? [...names.matchAll(/@([a-z0-9-]+)/gi)].map(one => one[1]!.toLowerCase()) : [])],
    }),
  };
  for (const field of Object.keys(given)) if (typeof given[field] === "number" && field !== "rank") given[field] = String(given[field]);
  return { ...readFields(given, { ...place, id }, remarks, { rank: box?.line ?? body }), id, edition, kind: isWhole ? "document" : "note", place };
}

export const sortPages = (pages: readonly OldPage[]) => [...pages].sort((a, b) => Number(a.copyOf !== null) - Number(b.copyOf !== null) || compare(a.path, b.path));
