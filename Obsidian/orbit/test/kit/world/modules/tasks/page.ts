import type { tasks } from "../../contracts/tasks.ts";
import type { Rec } from "../../../../../src/kernel/index.ts";

type Task = Rec<typeof tasks>;
const HEADS = { open: "## Open", doing: "## In progress", done: "## Done", dropped: "## Dropped" } as const;
const MARK = / \^t-[A-Za-z0-9-]+$/;
export const INTRO = "Written by Orbit from its records. Change tasks on the board; lines you add here stay at the end.";
export const isTaskLine = (line: string): boolean => MARK.test(line) || line.startsWith("      ");

export function taskPage(rows: readonly Task[], texts: ReadonlyMap<string, string>): string[] {
  const lines = ["# Tasks", "", INTRO];
  for (const [status, head] of Object.entries(HEADS)) {
    const some = rows.filter(task => task.status === status).sort((a, b) => a.title < b.title ? -1 : a.title > b.title ? 1 : a.id < b.id ? -1 : 1);
    if (some.length) lines.push("", head, "");
    for (const task of some) {
      const more = [task.due && `due ${task.due}`, task.people.join(", ")].filter(Boolean).join("; ");
      lines.push(`- [${status === "done" ? "x" : " "}] ${task.title.replace(/\s+/g, " ")}${more ? ` (${more})` : ""} ^t-${task.id}`);
      for (const line of texts.get(task.id)?.split(/\r?\n/) ?? []) lines.push(`      ${line}`);
    }
  }
  return lines;
}
