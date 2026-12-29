import { statuses, type Status } from "../../../contracts/task.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { placeOf, spotOf } from "../../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../../shared/markdown/tree.ts";
import { canonical, compare, oneLine, shorten, uninterrupted, UUID, uuidOf, type Remark } from "../../../shared/old.ts";
import { sha256 } from "../../../shared/sha256.ts";
import { readField, readFields, says as fieldSays, type Edition, type Given, type OldTask } from "./fields.ts";
import { linesOf, versionsOf, wordsOf, type Line } from "./lines.ts";
import { boxStatus, pageSteps, type Damaged, type Region } from "./page.ts";
import { assigned, editorsIn, loginOf, mentioned, nobody, type People, type Roster } from "./people.ts";

export interface OldBox {
  readonly id: string | null;
  readonly former: string;
  readonly personalId?: string;
  readonly others: readonly string[];
  readonly block: string | null;
  readonly at: string;
  readonly title: string;
  readonly mark: string;
  readonly status: Status;
  readonly line: number;
  readonly endLine: number;
  readonly headings: readonly string[];
  readonly parent: number | null;
  readonly task: Front;
}
interface Front { readonly given: Given & { readonly assignees: readonly string[] }; readonly unclear: readonly string[] }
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
  unused: { zh: "旧版 Orbit 没有采用这个编号，原值附在这里。", en: "The old Orbit didn't use this ID. It stands here as it was." },
  property: { zh: "无法完整读取笔记属性，未导入这篇笔记中的任务和复选框。原文附在这里。", en: "Some note properties could not be read. No tasks or checkboxes were imported from this note. The original text is attached." },
  id: { zh: "这篇笔记里的任务编号已损坏，任务未导入；笔记保持原样。", en: "The ID of the task in this note is damaged, so the task wasn't taken over. The note stays as it is." },
  name: { zh: "这篇笔记里的任务编号已损坏，已改用旧版 Orbit 会给它的编号。原编号附在这里。", en: "The ID of the task in this note is damaged. It has the ID that the old Orbit would give it; the damaged one stands here." },
  conflict: { zh: "这一页留有未解决的 Git 冲突。两边的内容都已读取，笔记保持原样。", en: "This note holds an unsettled Git conflict. Both sides were read, and the note stays as it is." },
  rights: { zh: "两个版本的任务归属或编辑权限不一致，未导入这篇笔记中的任务和复选框。两个版本的原文附在这里。", en: "The versions disagree on who asked or who may edit. No tasks or checkboxes were imported from this note. Both versions are attached." },
  people: { zh: "无法确定这里指的是谁，没有交给任何人。原文附在这里。", en: "It isn't clear who is meant here, so nobody was given the task or a right to it. The words stand here as they were." },
} as const;

function scalar(text: string): unknown {
  if (text.startsWith('"')) try { return JSON.parse(text); } catch { return undefined; }
  if (/^'(?:[^']|'')*'$/.test(text)) return text.slice(1, -1).replaceAll("''", "'");
  if (/^[\[\]{}&*!|>@\x60"'%,#]|^[-?:](?:\s|$)|:(?:\s|$)|\s#/.test(text)) return undefined;
  if (text === "" || text === "~" || /^null$/i.test(text)) return null;
  if (/^(?:true|false)$/i.test(text)) return text.toLowerCase() === "true";
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : text;
}
function inline(text: string): unknown {
  if (!text.startsWith("[")) return scalar(text);
  if (!text.endsWith("]")) return;
  const list = text.slice(1, -1).trim(), values: unknown[] = [], item = /\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'\s,\[\]{}][^,\[\]{}]*)\s*(?:,|$)/y;
  while (item.lastIndex < list.length) {
    const match = item.exec(list);
    if (!match) return;
    values.push(scalar(match[1]!.trim()));
  }
  return values;
}
const documentKeys = new Set(["owner", "author", "participants", "type", "status", "excalidraw-plugin"]);
const propertyKey = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')[ \t]*:|^[^\s:'"](?:[^:]|:(?!\s|$))*:(?=\s|$)/;
function propertiesOf(lines: readonly Line[]) {
  const found: Record<string, unknown> = Object.create(null);
  if (lines[0]?.text.trimEnd() !== "---") return { found, body: 0 };
  const end = lines.findIndex((one, at) => at > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(one.text));
  if (end < 0) return;
  const seen = new Set<string>();
  for (let at = 1; at < end; at++) {
    const line = lines[at]!.text;
    if (/^(?: *$|#)/.test(line)) continue;
    const key = propertyKey.exec(line)?.[0], name = key && scalar(key.slice(0, -1).trimEnd());
    if (!key || typeof name !== "string") return;
    const folded = name.trim().toLowerCase(), ours = folded.startsWith("orbit_") || documentKeys.has(folded);
    const identity = ours ? folded : name;
    if (!folded || folded === "<<" || seen.has(identity)) return;
    seen.add(identity);
    const below: string[] = [];
    while (at + 1 < end) {
      const row = lines[at + 1]!.text;
      if (row.startsWith("#")) { at++; continue; }
      if (row && !row.startsWith(" ") && !(ours && /^-(?: |$)/.test(row))) break;
      if (ours) below.push(row);
      at++;
    }
    if (!ours) continue;
    const first = line.slice(key.length).trim(), block = /^([|>])(?:[+-]?[1-9]?|[1-9][+-])$/.exec(first);
    const rows = below.filter(one => one.trim());
    let value: unknown;
    if (block) {
      const indent = Number(first.match(/\d/)?.[0]) || rows[0]?.match(/^ +/)?.[0].length || 1;
      const prefix = " ".repeat(indent);
      if (rows.some(one => !one.startsWith(prefix))) return;
      value = below.map(one => one.slice(indent)).join(block[1] === "|" ? "\n" : " ").trimEnd();
    } else if (!rows.length) value = inline(first);
    else if (!first) {
      const lead = /^ *-(?= |$)/.exec(rows[0]!)?.[0];
      if (!lead || rows.some(row => !row.startsWith(lead) || !/^(?: |$)/.test(row.slice(lead.length)))) return;
      value = rows.map(row => scalar(row.slice(lead.length).trim()));
    }
    if (value === undefined || Array.isArray(value) && value.includes(undefined) || folded === "orbit_permission" && !readField("permission", value)) return;
    found[identity] = value;
  }
  return { found, body: end + 1 };
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const former = (seed: string) => sha256(seed).slice(0, 30).replace(/^(.{8})(.{4})(.{3})(.{3})(.{12})$/, "$1-$2-4$3-8$4-$5");
const given = (value: unknown) => value === null ? undefined : typeof value === "number" ? String(value) : value;

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, ID_END = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/, NOTE_ID = /<!--\s*orbit-id:([0-9a-f-]{36})\s*-->/, STATE = /<!--\s*orbit-status:([a-z-]+)\s*-->/;
const signs = /<!--\s*orbit-(?:status:[a-z-]+|(?:container-)?id:[0-9a-f-]{36})\s*-->/g, DUE = /📅\s*(\d{4}-\d\d-\d\d)/, DECISION = /(?:^|\s)#(?:decision|decision-needed|决策|待决策)(?![\w/-])/;
const urgency = [["🔺", "urgent"], ["⏫", "high"], ["🔼", "medium"], ["🔽", "low"], ["⏬", "low"]] as const;
const literal = new Set(["code", "formula", "comment", "wikilink", "link", "address"]);
const clean = (text: string) => oneLine(text.replace(/^\[[^\]]\]\s+/, "").replace(signs, "").replace(ID_END, ""));

class Ids {
  readonly #tally = new Map<string, readonly [least: number, most: number]>();
  readonly used = new Set<string>();
  readonly path: string;
  constructor(path: string) { this.path = path; }
  count(name: string, isSure = true) {
    const [least, most] = this.#tally.get(name) ?? [0, 0];
    this.#tally.set(name, [least + Number(isSure), most + 1]);
    return [least, most] as const;
  }
  give(name: string, [least, most]: readonly [number, number]): readonly string[] {
    const id = (nth: number) => uuidOf(`${this.path}\0${name}\0${nth}`), all = Array.from({ length: most - least + 1 }, (_, n) => id(least + n)).filter(one => !this.used.has(one));
    for (let nth = most + 1; !all.length; nth++) if (!this.used.has(id(nth))) all.push(id(nth));
    if (all.length === 1 && least === most) this.used.add(all[0]!);
    return all;
  }
}

function visible(tree: MarkdownTree): string {
  const { text } = tree;
  if (!/[@#📅🔺⏫🔼🔽⏬]/u.test(text)) return text;
  let seen = "", last = 0;
  for (const block of tree.blocks()) for (const { kind, from, to } of tree.inline(block)) if (literal.has(kind) && from >= last) {
    seen += text.slice(last, from) + text.slice(from, to).replace(/[^\r\n]/g, " ");
    last = to;
  }
  return seen + text.slice(last);
}

function endOf(text: string, from: number, to: number, isQuote: boolean): number {
  const start = text.lastIndexOf("\n", from - 1) + 1, [, marks, indent] = QUOTED.exec(text.slice(start, from))!, depth = marks!.replace(/[^>]/g, "").length + Number(isQuote);
  for (let at = text.indexOf("\n", from) + 1; at > 0 && at < to; at = text.indexOf("\n", at) + 1) {
    const end = text.indexOf("\n", at), hidden = /^[ \t]*<!--/.test(text.slice(at, end < 0 ? to : end)) ? text.indexOf("-->", at) : -1;
    if (hidden >= 0) { at = hidden; continue; }
    let row = text.slice(at, end < 0 ? to : end), level = 0;
    for (let mark = /^ {0,3}> ?/.exec(row); mark && level < depth; mark = /^ {0,3}> ?/.exec(row)) { row = row.slice(mark[0].length); level++; }
    if (row.trim() && (level < depth || !isQuote && /^[ \t]*/.exec(row)![0].length <= indent!.length)) return at;
  }
  return to;
}

interface Page { readonly path: string; readonly edition: Edition; readonly roster: Roster; readonly front: Given; readonly people: People }
function boxesOf(page: Page, text: string, ids: Ids, lineOf: (line: number) => number): OldBox[] {
  if (!/\[[^\]]\]/.test(text)) return [];
  const { path, edition, roster, front } = page, isTeam = edition === "team", tree = parse(text), seen = isTeam ? visible(tree) : text, at = new Map<Block, number>(), people = new Map<Block, People>(), trail: { readonly level: number; readonly title: string; readonly people: People }[] = [];
  const boxes: (Omit<OldBox, "former" | "others"> & { readonly name: string; readonly nth: readonly [number, number]; readonly seed: string })[] = [];
  const ends = new Map<Block, number>();
  function* above(block: Block): Generator<Block> {
    const { from, parent } = tree.locate(block);
    for (let up = parent; up; up = tree.locate(up).parent) if (from < (ends.get(up) ?? Infinity)) yield up;
  }
  const inherited = (block: Block): People => {
    for (const up of above(block)) if (people.has(up)) return people.get(up)!;
    return trail.at(-1)?.people ?? page.people;
  };
  const readPeople = (shown: string, up: People): People => {
    const found = mentioned(shown, roster);
    return found.logins.length || found.unclear.length ? { logins: [...new Set([...up.logins, ...found.logins])], unclear: [...new Set([...up.unclear, ...found.unclear])] } : up;
  };
  const idIn = (words: string, given: string | undefined, name: string | null) => { const id = name?.startsWith("orbit-") ? name.slice(6) : given ?? NOTE_ID.exec(words)?.[1] ?? ""; return V4.test(id) ? id : null; };
  const weigh = (words: string, shown: string, { logins, unclear }: People, name: string | null, id: string | null, isSure: boolean) => {
    if (/^\s*\^[A-Za-z0-9-]+\s*$/.test(words)) return;
    const isTask = logins.length > 0 || DECISION.test(shown);
    if (isTask || unclear.length) ids.count(name ?? clean(words), isTask && isSure);
    if (isTask && id) ids.used.add(id);
  };
  let outside: { readonly rows: readonly Row[]; readonly people: People } | null = null, quote: { readonly block: Block; readonly around: Block | null; readonly to: number; readonly endLine: number } | null = null;
  const passOutside = () => {
    if (!outside) return;
    const words = wordsIn(text, outside.rows, false).join("\n"), shown = wordsIn(seen, outside.rows, false).join("\n"), name = ID_END.exec(words)?.[1] ?? null;
    weigh(words, shown, readPeople(shown, outside.people), name, idIn(words, undefined, name), true);
    outside = null;
  };
  for (const block of tree.blocks()) {
    const { kind } = block, { from, to, line, endLine, parent: around } = tree.locate(block), isBox = kind === "item" && block.checkbox !== null, isQuote = kind === "quote" || kind === "callout";
    if (outside && from >= outside.rows[0]!.from) passOutside();
    if (kind === "heading") while (trail.length && trail.at(-1)!.level >= block.level) trail.pop();
    const isCounted = isBox || isTeam && (kind === "heading" || kind === "item" || kind === "table" || isQuote || kind === "paragraph" && around?.kind !== "item");
    if (!isCounted) continue;
    if (kind === "item" || isQuote) ends.set(block, endOf(text, from, to, isQuote));
    if (isQuote) {
      const end = ends.get(block)!, isSame: boolean = quote !== null && quote.around === around && line - quote.endLine <= 2 && !text.slice(quote.to, from).replace(/[\s>]/g, "");
      if (isSame) people.set(block, people.get(quote!.block)!);
      quote = { block: isSame ? quote!.block : block, around, to: end, endLine: end < to ? line + text.slice(from, end).split("\n").length - 2 : endLine };
      if (end < to && isTeam) { passOutside(); outside = { rows: rowsIn(text, end, to).filter(row => row.depth === 0 && !isBlank(text, row)), people: inherited(block) }; }
      if (isSame) continue;
    }
    const spans = kind === "heading" ? null : rowsOf(tree, block), rows = spans ? wordsIn(text, spans, kind === "item") : [block.kind === "heading" ? block.title : ""], first = rows[0]!;
    let all = page.people, shown = "";
    if (isTeam) {
      shown = spans && seen !== text ? wordsIn(seen, spans, kind === "item").join("\n") : rows.join("\n");
      all = readPeople(shown, inherited(block));
      people.set(block, all);
      if (kind === "item" && ![...above(block)].some(up => up.kind === "item")) { const left = leftBy(tree, block).filter(row => row.indent >= 0); if (left.length) { passOutside(); outside = { rows: left, people: inherited(block) }; } }
    }
    if (kind === "heading") trail.push({ level: block.level, title: oneLine(block.title.replace(ID_END, "")), people: all });
    const name1 = tree.marks(block).find(one => one.kind === "id")?.value ?? ID_END.exec(first)?.[1] ?? null, id = idIn(first, tree.marks(block).find(one => one.kind === "orbit-id")?.value, name1), name = name1 ?? clean(rows.join("\n"));
    if (!isBox) { weigh(rows.join("\n"), shown, all, name1, id, kind !== "table" && !isQuote); continue; }
    const title = clean(first);
    if (!title) continue;
    if (id) ids.used.add(id);
    const inline = STATE.exec(first)?.[1], mark = block.checkbox!, priority = isTeam ? urgency.find(([sign]) => shown.split("\n")[0]!.includes(sign))?.[1] : undefined, due = isTeam ? DUE.exec(shown)?.[1] : undefined;
    let parent: number | null = null;
    for (const up of above(block)) if ((parent = at.get(up) ?? null) !== null) break;
    at.set(block, boxes.length);
    boxes.push({
      id, block: name1, at: placeOf(tree, "file:0", spotOf([block])).slice(6), title, mark, parent, line: lineOf(line), endLine: lineOf(endLine), headings: trail.map(one => one.title), name, nth: ids.count(name), seed: `cb:${path}:${lineOf(line)}:${first.trimEnd()}`,
      status: /x/i.test(mark) ? "done" : isTeam && inline && Object.hasOwn(statuses, inline) ? inline as Status : !isTeam && mark === "/" ? "todo" : boxStatus(mark),
      task: { given: { ...(isTeam && front), title: isTeam && shown.split("\n")[0] === first ? oneLine(clean(mentioned(first, roster).rest)).replace(/^[:：,，;；、]\s*/, "") || title : title, ...(priority && { priority }), ...(due && { due }), assignees: all.logins }, unclear: all.unclear },
    });
  }
  return boxes.map(({ name, nth, seed, ...box }) => {
    const [first, ...others] = isTeam ? box.id ? [box.id] : ids.give(name, nth) : [former(seed)];
    return { ...box, former: first!, others, ...(isTeam && !box.id && { personalId: former(seed) }) };
  });
}
const QUOTED = /^((?: {0,3}> ?)*)([ \t]*)/;
interface Row { readonly from: number; readonly to: number; readonly indent: number; readonly depth: number }
function rowsIn(text: string, from: number, to: number): Row[] {
  const rows: Row[] = [];
  for (let at = from; at <= to;) {
    const next = text.indexOf("\n", at), end = next < 0 || next > to ? to : next, start = at === from ? text.lastIndexOf("\n", from - 1) + 1 : at, [, marks, indent] = QUOTED.exec(text.slice(start, end))!;
    rows.push({ from: at === from ? from : start + marks!.length, to: end > at && text[end - 1] === "\r" ? end - 1 : end, indent: indent!.length, depth: marks!.replace(/[^>]/g, "").length });
    at = end + 1;
  }
  return rows;
}
const isBlank = (text: string, { from, to }: Row) => !text.slice(from, to).trim();
function splitItem(tree: MarkdownTree, item: Block): { readonly first: Row; readonly own: readonly Row[]; readonly left: readonly Row[] } {
  const { own } = tree.locate(item), [first, ...rest] = rowsIn(tree.text, own.from, own.to), isOutside = (row: Row) => !isBlank(tree.text, row) && (row.depth < first!.depth || row.indent <= first!.indent), at = rest.findIndex(isOutside);
  let least = Infinity;
  return { first: first!, own: [first!, ...(at < 0 ? rest : rest.slice(0, at))], left: at < 0 ? [] : rest.slice(at).filter(row => !isBlank(tree.text, row)).map(row => ({ ...row, indent: least = Math.min(least, row.depth < first!.depth ? -1 : row.indent) })) };
}
const itemsIn = (block: Block) => block.children.flatMap(one => one.kind === "list" ? one.children : []);
function leftBy(tree: MarkdownTree, item: Block): Row[] {
  const { first, left } = splitItem(tree, item);
  return [...itemsIn(item).flatMap(child => leftBy(tree, child)).filter(row => row.indent <= first.indent), ...left];
}
function rowsOf(tree: MarkdownTree, block: Block): readonly Row[] {
  const { from, to, own } = tree.locate(block);
  if (block.kind === "quote" || block.kind === "callout") return rowsIn(tree.text, from, to).slice(0, 1);
  if (block.kind !== "item") return rowsIn(tree.text, from, to);
  const { first, own: rows } = splitItem(tree, block), back = itemsIn(block).flatMap(child => leftBy(tree, child)).filter(row => row.indent > first.indent);
  const later = block.children.flatMap(child => { const at = tree.locate(child); return child.kind === "paragraph" && at.from >= own.to ? rowsIn(tree.text, at.from, at.to) : []; });
  return [...rows, ...[...back, ...later].sort((a, b) => a.from - b.from)];
}
const LEAD = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s*)?)?/;
const wordsIn = (text: string, rows: readonly Row[], isItem: boolean) => rows.map(({ from, to }, n) => n || !isItem ? n ? text.slice(from, to) : text.slice(from, to).replace(QUOTED, "") : text.slice(from, to).replace(LEAD, ""));

const known = new Set(["orbit_kind", "orbit_title", "orbit_description", "orbit_status", "orbit_priority", "orbit_due", "orbit_labels", "orbit_project", "orbit_cycle", "orbit_archived", "orbit_rank", "orbit_parent_id", "orbit_blocked_by", "orbit_related", "orbit_decision", "orbit_related_note"]);
const teamOnly = new Set(["orbit_owner", "orbit_author", "orbit_permission", "orbit_editors", "orbit_assignees"]);
export function personalNote(text: string): boolean {
  if (!/orbit_id/i.test(text) || /<!--\s*orbit-(?:tasks?|status-section|comments|meta)\b/i.test(text)) return false;
  const lines = linesOf(text), props = propertiesOf(lines);
  if (!props) return false;
  const { found, body } = props;
  return found.orbit_kind === "document-task" && typeof found.orbit_id === "string" && UUID.test(found.orbit_id)
    && !Object.keys(found).some(key => teamOnly.has(key) || ["owner", "author", "participants", "orbit_document_id"].includes(key))
    && !/^\s*@/.test(lines.slice(body).find(one => one.text.trim())?.text ?? "");
}
function ownerOf(found: Given): People {
  const key = ["owner", "orbit_owner", "author", "orbit_author"].find(name => Object.hasOwn(found, name)), value = key ? found[key] : null, login = loginOf(value);
  if (key === "author" || login === "agent" || value === null || value === "") return { logins: [], unclear: [] };
  return login ? { logins: [login], unclear: [] } : { logins: [], unclear: [String(value)] };
}
function rightsOf(found: Given, roster: Roster, declared: People | null) {
  const owner = ownerOf(found), editors = editorsIn(found.orbit_editors), people = assigned(found.orbit_assignees, roster);
  return {
    owner: owner.logins[0], permission: found.orbit_permission ?? "team", editors: editors.logins,
    logins: declared ? [...new Set([...people.logins, ...declared.logins])] : people.logins,
    unclear: [...owner.unclear, ...editors.unclear, ...people.unclear, ...declared?.unclear ?? []],
  };
}
export const readNote = uninterrupted(noteSteps);
export function *noteSteps(path: string, text: string, edition: Edition, isHere: (path: string) => boolean = () => false, roster: Roster = nobody): Generator<void, OldPage> {
  const lines = linesOf(text), versions = versionsOf(lines), place = { path, line: 0, endLine: lines.length - 1 };
  const note = { path, edition, copyOf: copyOf(path, isHere) }, rest = text.trim() ? [{ from: 0, to: text.length }] : [];
  const withhold = (why: "property" | "rights"): OldPage => ({
    ...note, tasks: [], boxes: [], project: "", rest, remarks: [{ is: "damaged", says: says[why], words: text, field: why === "rights" ? "permission" : "properties", ...place }],
  });
  const page = text.includes("orbit-task") || text.includes("orbit-status-section") ? yield* pageSteps(path, text, edition, lines) : null, region = page?.region;
  const remarks: Damaged[] = [...page?.remarks ?? []], tasks: OldTask[] = [...page?.tasks ?? []], boxes: OldBox[] = [], told = new Set<string>();
  const add = (one: Damaged) => { const sign = canonical(one); if (!told.has(sign)) { told.add(sign); remarks.push(one); } };
  const rights = new Map<string, string>();
  const agrees = (id: string, ...values: unknown[]) => {
    const side = canonical(values), other = rights.get(id);
    rights.set(id, side);
    return !other || side === other;
  };
  if (versions.length > 1 && tasks.some(one => !agrees(one.id, one.owner, one.permission, one.editors.toSorted(), one.assignees.toSorted()))) return withhold("rights");
  let project = "";
  for (const own of versions) {
    const properties = propertiesOf(own);
    if (!properties) return withhold("property");
    const { found, body } = properties;
    if (own === versions[0]) project = String(given(found.orbit_project) ?? "");
    const first = edition === "team" && !region && found.orbit_kind !== "task" ? mentioned(own.slice(body).find(one => one.text.trim())?.text ?? "", roster) : null;
    const declared = first?.logins.length && !first.rest.replace(/[\s,，;；、]/g, "") ? first : null;
    const { owner, permission, editors, ...all } = rightsOf(edition === "team" ? found : {}, roster, declared);
    if (versions.length > 1 && !agrees("note", owner, permission, editors.toSorted(), all.logins.toSorted(), all.unclear.toSorted())) return withhold("rights");
    const kind = found.orbit_kind, isWhole = kind === "document-task", isTask = isWhole || kind === "task", key = isWhole && edition === "team" ? "orbit_document_id" : "orbit_id";
    const of = (name: string) => given(found[`orbit_${name}`]), front = {
      priority: of("priority"), labels: of("labels"), project: of("project"), cycle: of("cycle"), archived: of("archived"), rank: found.orbit_rank ?? undefined, blockedBy: of("blocked_by"), decisionId: of("decision"),
      ...(edition === "team" && { owner, permission, editors }),
    };
    const ids = new Ids(path), title = clean(String(given(found.orbit_title) || nameOf(path))), asked = given(found[key]);
    if (isWhole && edition === "team" && V4.test(String(asked))) ids.used.add(String(asked));
    const nth = edition === "team" && !region && (isWhole || kind !== "task" && all.logins.length > 0) ? ids.count(title) : [0, 0] as const;
    const isDrawn = /\.excalidraw\.md$/i.test(path) || Object.hasOwn(found, "excalidraw-plugin"), isOutside = (one: Line) => !region || one.to <= region.from || one.from >= region.to;
    const read = isDrawn ? [] : boxesOf({ path, edition, roster, front, people: all }, own === lines && !region ? text : own.map(one => isOutside(one) ? one.text : "").join("\n"), ids, line => own[line]?.line ?? line);
    const before = new Map(boxes.map((box, index) => [canonical([box.id ?? box.former, box.title, box.status]), index])), now: number[] = [];
    for (const box of read) {
      const key = box.id ?? box.former;
      if (versions.length > 1 && !agrees("box:" + key, box.task.given.assignees.toSorted(), box.task.unclear.toSorted())) return withhold("rights");
      const same = before.size ? before.get(canonical([key, box.title, box.status])) : undefined;
      now.push(same ?? boxes.push({ ...box, parent: box.parent === null ? null : now[box.parent]! }) - 1);
    }
    if (!isTask) continue;
    for (const [name, value] of Object.entries(found)) if (name.startsWith("orbit_") && value !== null && !known.has(name) && !(edition === "team" && teamOnly.has(name)) && name !== key)
      add({ is: "value", says: name === "orbit_id" || name === "orbit_document_id" ? says.unused : fieldSays.unknown, words: canonical(value), field: name, path });
    const isGiven = typeof asked === "string" && (edition === "team" ? V4 : UUID).test(asked);
    if (!isGiven && (kind === "task" || typeof asked === "string" && asked.trim())) add({ is: isWhole ? "value" : "damaged", says: isWhole ? says.name : says.id, words: isWhole ? String(asked) : wordsOf(own), field: "id", ...place });
    if (!isGiven && !isWhole) continue;
    const id = isGiven ? asked : edition === "personal" ? former(`doc:${path}`) : ids.give(title, nth)[0]!, box = isWhole ? undefined : read.find(one => one.id === id);
    const notes: Remark[] = [];
    const fields = readFields({
      ...front,
      title: of("title") || (isWhole ? nameOf(path) : box?.title ?? nameOf(path)), description: of("description"), status: of("status") ?? (isWhole ? edition === "personal" ? "todo" : "backlog" : box?.status), due: of("due"), parentId: of("parent_id"), related: of("related"),
      note: isWhole ? undefined : of("related_note"), assignees: all.logins,
    }, { ...place, id }, notes, { rank: edition === "personal" ? 0 : box?.line ?? body });
    for (const one of [...notes, ...unsure(all.unclear, { ...place, id })]) add(one);
    const task: OldTask = { ...fields, id, edition, kind: isWhole ? "document" : "note", place, ...(isWhole && { home: { as: "note", path, at: "", words: fields.title } }) };
    if (!tasks.some(one => canonical(one) === canonical(task))) tasks.push(task);
  }
  if (versions.length > 1 && !region) add({ is: "version", says: says.conflict, path });
  return { ...note, tasks, remarks, project, boxes: without(boxes, new Set(tasks.filter(one => one.kind === "note").map(one => one.id))), rest: region ? page.rest : rest };
}

function without(boxes: readonly OldBox[], own: ReadonlySet<string>): readonly OldBox[] {
  const now = new Map<number, number>();
  if (!own.size) return boxes;
  for (const [at, box] of boxes.entries()) if (!box.id || !own.has(box.id)) now.set(at, now.size);
  return [...now.keys()].map(at => ({ ...boxes[at]!, parent: now.get(boxes[at]!.parent ?? -1) ?? null }));
}
const unsure = (names: readonly string[], about: Pick<Remark, "path" | "line" | "endLine" | "id">): Remark[] => names.length ? [{ is: "link", says: says.people, words: [...new Set(names)].join("\n"), field: "assignees", ...about }] : [];

export function lineTask({ path, edition }: OldPage, box: OldBox, id: string, parentId: string, remarks: Remark[]): OldTask {
  const place = { path, line: box.line, endLine: box.endLine }, about = { ...place, id };
  remarks.push(...unsure(box.task.unclear, about));
  const fields = readFields({ ...box.task.given, status: box.status, parentId }, about, remarks, { rank: edition === "team" ? box.line : 0 });
  return { ...fields, id, edition, kind: "line", place, home: { as: "line", path, at: box.at, words: shorten(box.title, 300) } };
}

export const sortPages = (pages: readonly OldPage[]) => [...pages].sort((a, b) => Number(a.copyOf !== null) - Number(b.copyOf !== null) || compare(a.path, b.path));
