import { projects } from "../../contracts/project.ts";
import { statuses, tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import { digest, Refusal, type Eye, type Words } from "../../kernel/index.ts";
import { writtenAt } from "../../shared/author.ts";
import { daysBetween, localDay } from "../../shared/day.ts";
import { closing } from "../../shared/markdown/close.ts";
import type { Change } from "../../shared/markdown/tree.ts";
import { DECISION } from "../../shared/task-signs.ts";
import { closed, TaskIndex } from "../../shared/tasks.ts";

export const path = "Orbit/Tasks.md";
const begin = "<!-- orbit-readable:begin -->", end = "<!-- orbit-readable:end -->";
const edited = { en: "Someone edited Orbit/Tasks.md. Review the marked section before replacing it.", zh: "有人修改过 Orbit/Tasks.md，请先核对标记内的文字再替换。" };
const reserved = { en: "The task text contains a mark reserved for the task page.", zh: "任务文字中含有任务页专用的标记。" };

export function marked(raw: string) {
  const from = raw.indexOf(begin), last = raw.indexOf(end);
  if (from < 0 && last < 0) return [];
  if (from < 0 || last < from || from !== raw.lastIndexOf(begin) || last !== raw.lastIndexOf(end)) return [{ from: 0, to: raw.length }];
  return [{ from, to: last + end.length }];
}

function inside(body: string, eol: string) {
  if (marked(body).length) throw new Refusal("reserved", reserved);
  const text = body.replace(/\r\n?/g, "\n").replaceAll("\n", eol) + eol;
  return eol + "<!-- " + digest(text.replaceAll("\r\n", "\n")) + " -->" + eol + text + eol;
}

export function firstPage(body: string) {
  return begin + inside(body, "\n") + end + "\n";
}

export function pageChange(raw: string, body: string, reviewed?: string): Change {
  const from = raw.indexOf(begin) + begin.length, to = raw.indexOf(end);
  if (from < begin.length || to <= from || raw.lastIndexOf(begin) + begin.length !== from || raw.lastIndexOf(end) !== to) throw new Refusal("edited", edited);
  const was = raw.slice(from, to), line = was.startsWith("\r\n") ? "\r\n" : "\n";
  const found = /^(\r?\n)<!-- ([a-z0-9]+) -->\1([\s\S]*)\1$/.exec(was);
  if (reviewed !== undefined ? reviewed !== digest(was) : !found || digest(found[3]!.replaceAll("\r\n", "\n")) !== found[2]) throw new Refusal("edited", edited, { review: digest(was) });
  return { from, to, insert: inside(body, line) };
}

function readOnlyMarkdown(text: string) {
  return text.replaceAll("@", "＠")
    .replaceAll("<!-- orbit-tasks:", "&lt;!-- orbit-tasks:")
    .replace(new RegExp(DECISION, "gm"), tag => tag.replace("#", "＃"))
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
