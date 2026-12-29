import { projects } from "../../contracts/project.ts";
import { statuses, tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import { digest, Refusal, type Eye, type Words } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { daysBetween, localDay } from "../../shared/day.ts";
import { closing } from "../../shared/markdown/close.ts";
import type { Change } from "../../shared/markdown/tree.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { taskPage } from "../../shared/orbit-root.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";

export const path = taskPage;
const begin = "<!-- orbit-readable:begin -->", end = "<!-- orbit-readable:end -->";
const edited = { en: `${path} needs one pair of task markers on separate lines.`, zh: `${path} 需要一对分别独占一行的任务标记。` };

function region(raw: string) {
  const tree = parse(raw);
  const marks = tree.roots.flatMap(block => {
    if (block.kind !== "html") return [];
    const { from, to } = tree.locate(block);
    const text = raw.slice(from, to).trim();
    if (text !== begin && text !== end) return [];
    const start = raw.indexOf(text, from);
    return [{ from: start, to: start + text.length, text }];
  });
  if (!marks.length) return null;
  const [first, last] = marks;
  return marks.length === 2 && first?.text === begin && last?.text === end ? { first, last } : "ambiguous";
}

export function marked(raw: string) {
  const pair = region(raw);
  if (!pair) return [];
  if (pair === "ambiguous") return [{ from: 0, to: raw.length }];
  return [{ from: pair.first.from, to: pair.last.to }];
}

function inside(body: string, eol: string) {
  const text = body.replace(/\r\n?/g, "\n").replaceAll("\n", eol) + eol;
  return eol + "<!-- " + digest(text.replaceAll("\r\n", "\n")) + " -->" + eol + text + eol;
}

export function firstPage(body: string) {
  return begin + inside(body, "\n") + end + "\n";
}

export function pageChange(raw: string, body: string, saved?: string): Change {
  const pair = region(raw);
  if (!pair || pair === "ambiguous") throw new Refusal("edited", edited);
  const from = pair.first.to, to = pair.last.from;
  const was = raw.slice(from, to), line = was.startsWith("\r\n") ? "\r\n" : "\n";
  const found = /^(\r?\n)<!-- ([a-z0-9]+) -->\1([\s\S]*)\1$/.exec(was);
  const insert = inside(body, line);
  if (found && digest(found[3]!.replaceAll("\r\n", "\n")) === found[2]) return { from, to, insert };
  if (!saved) throw new Refusal("edited", edited);
  return { from, to: pair.last.to, insert: insert + end + line + line + saved + line + was };
}

function readOnlyMarkdown(text: string) {
  return text.replaceAll("@", "＠")
    .replace(/[<^`]|~(?=~~)|!(?=\[)|\$(?=\$)|%(?=%)/g, char => "&#" + char.charCodeAt(0) + ";")
    .replace(/((?:[-*+]|\d+[.)])[^\S\r\n]+)\[([^\]\r\n])\](?=\s|$)/gu, (_, lead: string, mark: string) =>
      lead + (mark === " " ? "☐" : /x/i.test(mark) ? "☑" : "［" + mark + "］"));
}

interface Reading {
  readonly rows: Iterable<Task>;
  readonly eye: Eye;
  readonly today: string;
  readonly solo?: string;
  say(words: Words): string;
  comments(keys: readonly TaskKey[]): Promise<ReadonlyMap<TaskKey, string>>;
}

export async function readable({ rows, eye, today, solo, say, comments }: Reading) {
  const index = new TaskIndex([...rows].filter(row => !row.$.private && !row.archived), { today });
  const keys: TaskKey[] = [], done: string[] = [];
  for (const row of index.rows.values()) {
    if (!closed(row)) keys.push(row.key);
    else if (row.status === "done") {
      const when = writtenAt(eye.wrote(tasks, row.key, "status"));
      if (when && daysBetween(localDay(when), today) < 30) done.push(row.title);
    }
  }
  const [descriptions, remarks] = await Promise.all([eye.texts(tasks, keys, "description"), comments(keys)]);
  const groups = new Map<string, string[]>();
  const plain = (text: string) => text.replace(/[\r\n]+/g, " ");
  for (const key of keys) {
    const row = index.rows.get(key)!, project = index.project(key), group = project && eye.get(projects, project);
    const heading = group && !group.$.private ? group.name : say({ en: "Other tasks", zh: "其他任务" });
    const groupRows = groups.get(heading) ?? [];
    groups.set(heading, groupRows);
    const title = [...index.parents(key).map(parent => index.rows.get(parent)!.title), row.title].map(plain).join(" › ");
    const people = solo === undefined ? row.assignees : row.assignees.filter(one => one.to === "agent" && (one.person === "me" || one.person === solo));
    const details = [say(statuses[row.status]), ...people.map(one => one.to === "agent" ? one.agent : one.person)];
    if (row.due) details.push(row.due);
    for (const wait of index.waiting(key)) {
      const what = wait.on === "start" ? wait.day : wait.on === "prerequisite" ? wait.title : say({ en: "unresolved", zh: "未确定" });
      details.push(say({ en: "Waiting for ", zh: "等待：" }) + plain(what));
    }
    groupRows.push("- **" + title + "** · " + details.join(" · "));
    for (const section of [descriptions.get(key)?.slice(0, 2_000).toWellFormed(), remarks.get(key)]) {
      if (section) groupRows.push((section + (closing(section) ?? "")).split(/\r?\n/).map(line => "  " + line).join("\n"));
    }
  }
  const parts: string[] = [];
  if (!groups.size) parts.push(say({ en: "No open tasks.", zh: "暂无未完成的任务。" }));
  for (const [heading, lines] of groups) parts.push("## " + plain(heading), ...lines);
  if (done.length) parts.push("## " + say({ en: "Finished in the last 30 days", zh: "最近 30 天完成" }), ...done.map(title => "- **" + plain(title) + "**"));
  return readOnlyMarkdown(parts.join("\n\n"));
}
