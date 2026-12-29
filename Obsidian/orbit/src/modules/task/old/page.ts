import { statuses, type Status } from "../../../contracts/task.ts";
import { canonical, uninterrupted, UUID, type Remark } from "../../../shared/old.ts";
import { sha256 } from "../../../kernel/index.ts";
import { isGiven, readFields, titled, type Edition, type Given, type OldTask } from "./fields.ts";
import { fenceTracker, linesOf, versionsOf, wordsOf, type Line } from "./lines.ts";

export interface Damaged extends Remark { readonly found?: OldTask }
export interface Region { readonly from: number; readonly to: number }
export interface TaskPage {
  readonly tasks: readonly OldTask[];
  readonly remarks: readonly Damaged[];
  readonly region: Region | null;
  readonly rest: readonly Region[];
}

type Mark = { readonly at: number } & (
  | { readonly is: "begin" } | { readonly is: "end" } | { readonly is: "content" } | { readonly is: "content-end" } | { readonly is: "meta" }
  | { readonly is: "section"; readonly status: string }
  | { readonly is: "task"; readonly json: string; readonly bent?: true }
  | { readonly is: "task-end"; readonly id: string }
  | { readonly is: "comments"; readonly id: string; readonly sum: string }
  | { readonly is: "comments-end"; readonly id: string }
  | { readonly is: "line"; readonly id: string; readonly box: string; readonly shown: string }
);

const TASK = /^<!-- orbit-task:(?!end )(.*?)(?: -->)?$/, LINE = /^- \[([^\]])\] (.*) \^orbit-([0-9a-f-]{36})$/;
const PAGE = /(?:^|\/)(?:任务与待办|已完成任务 \d{4} Q[1-4]|任务)\.md$/;
const SECTION = /^#{1,6} .*<!-- orbit-status-section:([a-z-]+) -->$/, COMMENTS = /^<!-- orbit-comments:begin ([0-9a-f-]{36}) ([0-9a-f]{64}) -->$/;
const simple = { "<!-- orbit-tasks:begin -->": "begin", "<!-- orbit-tasks:end -->": "end", "<!-- orbit-content:begin -->": "content", "<!-- orbit-content:end -->": "content-end" } as const;

function markOf(line: string, at: number): Mark | null {
  const text = line.trimEnd();
  if (/^\s*>/.test(text)) return null;
  const second = text.indexOf("<!-- orbit-task:{", 1);
  if (second > 0 && text.includes('"title":')) return { at, is: "task", json: text.slice(second + 16, text.lastIndexOf("}") + 1), bent: true };
  if (text.startsWith("<!-- orbit-")) {
    if (Object.hasOwn(simple, text)) return { at, is: simple[text as keyof typeof simple] } as Mark;
    const end = /^<!-- orbit-(task|comments):end (.*?) -->$/.exec(text);
    if (end) return { at, is: end[1] === "task" ? "task-end" : "comments-end", id: end[2]! };
    const task = TASK.exec(text);
    if (task) return { at, is: "task", json: task[1]! };
    const comments = COMMENTS.exec(text);
    if (comments) return { at, is: "comments", id: comments[1]!, sum: comments[2]! };
  }
  if (text.endsWith("<!-- orbit-meta -->")) return { at, is: "meta" };
  const section = text.startsWith("#") && SECTION.exec(text);
  if (section) return { at, is: "section", status: section[1]! };
  const box = text.startsWith("- [") && LINE.exec(text);
  if (box) return { at, is: "line", box: box[1]!, shown: box[2]!, id: box[3]! };
  return text.includes('"id":"') && text.includes('"title":') && text.includes("{") ? { at, is: "task", json: text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1), bent: true } : null;
}

function closing(lines: readonly Line[], at: number): string {
  const mark = (line: number) => markOf(lines[line]?.text ?? "", line);
  let close = at + 1;
  if (mark(close)?.is === "comments") {
    while (close < lines.length && mark(close)?.is !== "comments-end") close++;
    close++;
  }
  const end = mark(close);
  return end?.is === "task-end" && isLast(lines, close) ? end.id : "";
}
const closedIn = (lines: readonly Line[]) => new Set(lines.flatMap((one, at) => one.text.startsWith("<!-- orbit-content:end -->") ? closing(lines, at) || [] : []));
function isStructure(lines: readonly Line[], mark: Mark): boolean {
  if (mark.is !== "task") return mark.is === "section" || mark.is === "end";
  const next = markOf(lines[mark.at + 1]?.text ?? "", mark.at + 1);
  return next?.is === "line" && next.id === idIn(mark.json);
}
function isLast(lines: readonly Line[], end: number): boolean {
  let next = end + 1;
  while (next < lines.length && !lines[next]!.text.trim()) next++;
  return next >= lines.length || ["task", "end", "section"].includes(markOf(lines[next]!.text, next)?.is ?? "");
}
const idIn = (json: string) => /"id":"([0-9a-f-]{36})"/.exec(json)?.[1] ?? "";

function *marksOf(lines: readonly Line[]): Generator<void, Mark[]> {
  const marks: Mark[] = [], ignored = new Set<number>(), fence = fenceTracker();
  const starts = lines.findIndex(one => one.text.trimEnd() === "<!-- orbit-tasks:begin -->"), ends = lines.findLastIndex(one => one.text.trimEnd() === "<!-- orbit-tasks:end -->"), isProse = (at: number) => starts >= 0 && ends > starts && (at < starts || at > ends);
  let inside = false, inRegion = false, isExample = false, isWhole = true, whole: Set<string> | null = null, id = "", opened = -1, kept = 0, state = { inside, inRegion, id };
  for (let at = 0; at <= lines.length; at++) {
    if (at % 8 === 0) yield;
    const hidden = fence.open ? markOf(lines[at]?.text ?? "", at) : null;
    if (hidden?.is === "begin") isExample = true;
    const isLoose = hidden !== null && (state.inside ? isWhole ? hidden.is === "task-end" && hidden.id === id && isLast(lines, at) : isStructure(lines, hidden)
      : !isExample && (isStructure(lines, hidden) || (state.inRegion && (hidden.is === "task" || hidden.is === "task-end"))));
    if (at === lines.length || isLoose) {
      if (!fence.open) break;
      ignored.add(opened);
      marks.length = kept;
      ({ inside, inRegion, id } = state);
      at = opened - 1;
      fence.reset();
      continue;
    }
    const { text } = lines[at]!, before = fence.open;
    const code = !ignored.has(at) && fence.line(text.startsWith("- [") && LINE.test(text.trimEnd()) ? text.slice(0, 6) : text);
    if (code && !before) { opened = at; isExample = false; isWhole = !inside || (whole ??= closedIn(lines)).has(id); kept = marks.length; state = { inside, inRegion, id }; }
    if (code) {
      if (!inside || !before || text.trimEnd() !== "<!-- orbit-content:end -->" || !id || closing(lines, at) !== id) continue;
      fence.reset();
    }
    const mark = markOf(text, at);
    if (!mark || (mark.is === "task" && mark.bent && (inside || isProse(at))) || (inside && mark.is === "meta")) continue;
    if (mark.is === "content") { inside = true; fence.reset(); }
    else if (mark.is === "content-end") { inside = false; fence.reset(); }
    else if (mark.is === "task") { inside = false; id = idIn(mark.json); }
    else if (mark.is === "begin" || mark.is === "section") inRegion = true;
    else if (mark.is === "end") inRegion = false;
    else if (mark.is === "task-end") id = "";
    else if (mark.is === "line" && !inside) id ||= mark.id;
    marks.push(mark);
  }
  return marks;
}

export const boxStatus = (box: string): Status => /x/i.test(box) ? "done" : box === "-" ? "canceled" : box === "/" ? "in-progress" : "todo";
const done = (status: string) => status === "done";
const DATES = /(?:\s+[✅❌]\uFE0F?\s*\d{4}-\d{2}-\d{2})+$/u;

const says = {
  json: { zh: "这项任务的数据已损坏，未导入。原文附在这里。", en: "The data of this task is damaged, so it wasn't taken over. Its text stands here word for word." },
  headless: { zh: "这段文字像是一项任务，但开头的数据缺失，未导入。原文附在这里。", en: "This looks like a task whose first line is lost, so it wasn't taken over. Its text stands here word for word." },
  newer: { zh: "这项任务由更新版本的 Orbit 写入，未导入。原文附在这里。", en: "A newer version of Orbit wrote this task, so it wasn't imported. Its text stands here word for word." },
  cut: { zh: "这项任务的结尾缺失，说明可能不完整。", en: "The end of this task is missing, so its description may be incomplete." },
  marks: { zh: "这项任务前后的标记有损坏，请核对它的说明。", en: "The marks around this task are damaged. Check its description." },
  words: { zh: "这些文字写在任务的说明之外，没有放进任务。", en: "These words stood in the task outside its description and aren't part of the task." },
  comments: { zh: "有人直接改过这里的评论副本。评论另行导入，修改过的文字附在这里。", en: "Somebody edited this copy of the comments directly. Comments are imported separately; the modified text is included below." },
  shown: { zh: "笔记里写的是另一个标题。", en: "The note shows another title." },
  box: { zh: "复选框与记录的状态不同，已按复选框处理。原状态附在这里。", en: "The checkbox and the recorded status differed. The checkbox counts; the recorded status stands here." },
  place: { zh: "复选框、分组和记录的状态互不相同，已按记录处理。", en: "Checkbox, section and recorded status differ. The recorded status counts." },
  conflict: { zh: "这篇笔记留有未解决的 Git 冲突，两个版本都已读取。", en: "This note holds an unsettled Git conflict. Both versions were read." },
} as const;

export const readTaskPage = uninterrupted(pageSteps);
export function *pageSteps(path: string, text: string, edition: Edition, all: readonly Line[] = linesOf(text)): Generator<void, TaskPage> {
  const versions = versionsOf(text, all), tasks: OldTask[] = [], remarks: Damaged[] = [], used = new Set<number>();
  let first = Infinity, last = -1;
  const seen = new Set<string>();
  for (const lines of versions) {
    const read = yield* readVersion(path, edition, lines, used);
    for (const one of read.tasks) {
      if (versions.length === 1) { tasks.push(one); continue; }
      const key = canonical(one);
      if (!seen.has(key)) { seen.add(key); tasks.push(one); }
    }
    for (const one of read.remarks) { const key = canonical(one); if (!seen.has(key)) { seen.add(key); remarks.push(one); } }
    if (read.first <= read.last) { first = Math.min(first, read.first); last = Math.max(last, read.last); }
  }
  if (last < 0) return { tasks: [], remarks: [], region: null, rest: text.trim() ? [{ from: 0, to: text.length }] : [] };
  if (versions.length > 1) remarks.push({ is: "version", says: says.conflict, path });
  const rest: { from: number; to: number }[] = [];
  let open = false;
  for (const one of all) {
    if (used.has(one.line)) { open = false; continue; }
    if (open) rest.at(-1)!.to = one.to;
    else if (one.text.trim()) { rest.push({ from: one.from, to: one.to }); open = true; }
  }
  return { tasks, remarks, region: { from: all[first]!.from, to: all[last]!.to }, rest };
}

function *readVersion(path: string, edition: Edition, lines: readonly Line[], used: Set<number>) {
  const marks = yield* marksOf(lines), tasks: OldTask[] = [], remarks: Damaged[] = [];
  if (!marks.some(one => one.is === "begin" || one.is === "end" || one.is === "section" || (one.is === "task" && PAGE.test(path)))) return { tasks, remarks, first: 0, last: -1 };
  let section = "", last = lines[marks.at(-1)!.at]!.line;
  for (let m = 0; m < marks.length; m++) {
    const mark = marks[m]!;
    if (mark.is === "section") section = mark.status;
    if (mark.is === "begin" || mark.is === "end" || mark.is === "section") { used.add(lines[mark.at]!.line); continue; }
    let next = m + 1;
    while (next < marks.length && !["task", "section", "begin", "end"].includes(marks[next]!.is) && marks[next - 1]!.is !== "task-end") next++;
    const own = marks.slice(m, next), closed = own.at(-1)!.is === "task-end";
    m = next - 1;
    let stop = closed ? own.at(-1)!.at + 1 : marks[next]?.at ?? lines.length;
    while (stop > mark.at + 1 && !lines[stop - 1]!.text.trim()) stop--;
    const twin = marks[next];
    if (mark.is === "task" && own.length === 1 && twin?.is === "task" && twin.json === mark.json) { used.add(lines[mark.at]!.line); continue; }
    yield;
    readBlock(path, edition, lines.slice(mark.at, stop), own.map(one => ({ ...one, at: one.at - mark.at })), section, closed, tasks, remarks);
    for (let at = mark.at; at < stop; at++) used.add(lines[at]!.line);
    last = Math.max(last, lines[stop - 1]!.line);
  }
  return { tasks, remarks, first: lines[marks[0]!.at]!.line, last };
}

function pieces(json: string): Given {
  const found: Record<string, unknown> = {};
  for (const [, name, value] of json.matchAll(/"([A-Za-z]+)":("(?:[^"\\]|\\.)*"|\[(?:"(?:[^"\\]|\\.)*",?)*\]|true|false|-?\d+(?:\.\d+)?)(?=[,}])/g)) {
    try { found[name!] ??= JSON.parse(value!); } catch { continue; }
  }
  return found;
}

function readBlock(path: string, edition: Edition, lines: readonly Line[], marks: readonly Mark[], section: string, closed: boolean, tasks: OldTask[], remarks: Damaged[]) {
  const head = marks[0]!, place = { path, line: lines[0]!.line, endLine: lines.at(-1)!.line };
  const find = <I extends Mark["is"]>(is: I) => marks.find((one): one is Extract<Mark, { is: I }> => one.is === is);
  const end = find("task-end"), content = find("content"), contentEnd = find("content-end"), comments = find("comments");
  const add = (one: Omit<Remark, "path" | "line" | "endLine">) => { remarks.push({ ...one, ...place }); };
  let given: Given | null = null;
  if (head.is === "task") try { const read: unknown = JSON.parse(head.json); if (isGiven(read)) given = read; } catch { given = null; }

  const from = content ? content.at + 1 : contentEnd ? Math.max(0, ...marks.filter(one => one.at < contentEnd.at).map(one => one.at + 1)) : 0;
  const to = !content && !contentEnd ? 0 : contentEnd && contentEnd.at >= from ? contentEnd.at : marks.find(one => one.at >= from && (one.is === "comments" || one.is === "task-end"))?.at ?? lines.length;
  const isText = (at: number) => at >= from && at < to;
  const boxes = marks.flatMap(one => one.is === "line" && !isText(one.at) ? [one] : []), line = boxes.find(one => one.id === end?.id) ?? boxes[0];
  const isOwn = new Set(marks.filter(one => one.is !== "line" ? !isText(one.at) || one.is !== "meta" : one === line || !isText(one.at) && one.id === line?.id && one.shown === line.shown).map(one => one.at));
  const description = wordsOf(lines.filter((_, at) => isText(at) && !isOwn.has(at)));
  const until = comments ? find("comments-end")?.at ?? marks.find(one => one.at > comments.at)?.at ?? lines.length : 0;
  const outside = lines.filter((one, at) => !isOwn.has(at) && !isText(at) && !(comments && at > comments.at && at < until) && one.text.trim());
  if (head.is !== "task" && !line && !outside.length && !description.trim()) return;

  const ids = [given?.id, line?.id, end?.id, head.is === "task" ? idIn(head.json) : ""].filter((one): one is string => typeof one === "string" && UUID.test(one));
  const id = ids[0], isNewer = typeof given?.version === "number" && given.version > 1;
  const build = (fields: Given, notes: Remark[]): OldTask => {
    const about = { ...place, id: id! };
    const read = readFields({ ...fields, ...(edition === "personal" && line?.shown ? { title: line.shown } : {}) }, about, notes, { rank: place.line, title: line?.shown ?? "" });
    const boxed = line ? boxStatus(line.box) : read.status;
    let { status } = read;
    if (done(boxed) !== done(status)) {
      if (edition === "personal" || section === status) {
        notes.push({ is: "decided", says: says.box, words: status, field: "status", ...about });
        status = edition === "personal" && !done(boxed) ? "todo" : boxed;
      } else notes.push({ is: "decided", says: says.place, words: `[${line!.box}] ${section}`, field: "status", ...about });
    }
    if (edition === "team" && line && line.shown.trim() !== read.title && line.shown.replace(DATES, "").trim() !== read.title)
      notes.push({ is: "version", says: says.shown, words: line.shown, field: "title", ...about });
    return { ...read, id: id!, edition, kind: "page", place, description, status };
  };
  if (!given || !id || isNewer) {
    const salvaged = head.is === "task" ? given ?? pieces(head.json) : {}, title = line?.shown ?? salvaged.title;
    const isWorth = !isNewer && id && typeof title === "string" && title.trim();
    const state = Object.hasOwn(salvaged, "status") ? {} : { status: line && done(boxStatus(line.box)) ? "done" : Object.hasOwn(statuses, section) ? section : "backlog" };
    const about = isNewer ? says.newer : head.is === "task" ? says.json : says.headless;
    remarks.push({ is: "damaged", says: about, words: wordsOf(lines), ...place, ...(id && { id }), ...(isWorth && { found: titled(build({ title, ...state, ...salvaged }, []), { id: id! }, []) }) });
    return;
  }
  const notes: Remark[] = [];
  tasks.push(build(given, notes));
  remarks.push(...notes);
  if (!closed) add({ is: "damaged", says: says.cut, words: wordsOf(lines), id });
  else if (Boolean(content) !== Boolean(contentEnd) || !line || (head.is === "task" && head.bent) || ids.some(one => one !== id) || given.id !== id)
    add({ is: "damaged", says: says.marks, words: wordsOf(lines), id });
  if (outside.length) add({ is: "words", says: says.words, words: wordsOf(outside), id });
  if (comments) {
    const copy = lines.slice(comments.at + 1, until).map(one => one.text + "\n").join("");
    if (sha256(copy) !== comments.sum) add({ is: "words", says: says.comments, words: copy, id });
  }
}
