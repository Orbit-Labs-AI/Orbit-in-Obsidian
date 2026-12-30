import type { Repeat } from "../../contracts/repeat.ts";
import { tasks, type Task, type TaskKey } from "../../contracts/task.ts";
import { digest, Refusal, type Eye, type Tx } from "../../kernel/index.ts";
import { nextRepeat, repeatKey } from "../../shared/days/repeat.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { proofWho } from "../../shared/record-credit.ts";
import { rights, stored } from "./rights.ts";
import { changed, need, type Work } from "./work.ts";

export function checkRepeat(repeat: Repeat) {
  try {
    return repeatKey(repeat);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new Refusal("invalid", { zh: "请检查重复间隔、星期和每月的日期。", en: "Check the repeat interval, weekdays and day of the month." });
  }
}

function unchecked(text: string): string {
  if (!/\[[xX]\]/.test(text)) return text;
  const tree = parse(text), parts: string[] = [];
  let at = 0;
  for (const block of tree.blocks()) {
    if (block.kind !== "item" || block.checkbox?.toLowerCase() !== "x") continue;
    const { from } = tree.locate(block);
    const box = text.indexOf("[", from);
    if (box < at || !/^\[[xX]\]/.test(text.slice(box, box + 3))) continue;
    const end = text.indexOf("\n", box);
    if (text.slice(box, end < 0 ? undefined : end).includes("🔁")) continue;
    parts.push(text.slice(at, box + 1), " ");
    at = box + 2;
  }
  return parts.join("") + text.slice(at);
}

export type Repeating = ReadonlyMap<TaskKey, { readonly revision: string; readonly description: string }>;

const successor = (key: TaskKey): TaskKey => `task:repeat-${digest(key)}`;

export async function repeating(work: Work, eye: Eye, keys: readonly TaskKey[]): Promise<Repeating> {
  const due = () => keys.map(key => need(eye, key)).filter(row => row.repeat && eye.fate(tasks, successor(row.key)) === "unknown");
  if (due().some(row => !work.knowsPeople(row))) await work.identified();
  const rows = due();
  const texts = rows.length ? await eye.texts(tasks, rows.map(row => row.key), "description") : null;
  return new Map(rows.map(row => {
    const text = texts?.get(row.key);
    if (text === undefined && row.description.length) throw changed();
    return [row.key, { revision: row.$.revision, description: unchecked(text ?? "") }];
  }));
}

export function follow(work: Work, tx: Tx, row: Task, seen: Repeating) {
  const key = successor(row.key);
  if (!row.repeat || tx.fate(tasks, key) !== "unknown") return;
  const source = seen.get(row.key);
  if (source?.revision !== row.$.revision) throw changed();
  const { following } = nextRepeat(row.repeat, row.due, work.today);
  if (!following?.position) return;
  if (!work.knowsPeople(row)) throw changed();
  const { context } = work;
  const { held } = rights(context, tx, tx.by, row, false, work.identity);
  const who = proofWho(context.workspace.kind, context.me, context.device, work.identity, { old: true, private: Boolean(row.$.private) });
  return tx.create(tasks, {
    title: row.title, description: source.description, names: row.names, status: "todo", archived: false,
    priority: row.priority, tags: row.tags, parent: row.parent, project: row.project, rank: row.rank, estimate: row.estimate,
    editing: held.editing, editors: held.editors, askedBy: held.askedBy, acceptor: held.acceptor,
    assignees: held.assignees.map(one => stored(one, context.device, who, context.workspace.kind === "solo")),
    repeat: following, due: following.position.due, repeatedFrom: { task: row.key, maker: held.madeBy },
  }, { key, private: row.$.private });
}
