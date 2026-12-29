import { commentToTask, posted } from "../kit/world/contracts/comments.ts";
import { changeTask, createTask, taskPart, tasks } from "../kit/world/contracts/tasks.ts";
import { implement, type Context, type Rec, type Speaker } from "../../src/kernel/index.ts";

// Read by tsc, never run: each line below a "@ts-expect-error" has to be refused by the compiler.
export async function calls(me: Speaker): Promise<void> {
  const { out } = await me.call(createTask, { title: "x", due: "2027-01-01" });
  const id: string = out.id;
  await me.call(changeTask, { id, status: "done" });
  // @ts-expect-error a wrong word for the state
  await me.call(changeTask, { id, status: "finished" });
  // @ts-expect-error a name that the operation does not know
  await me.call(createTask, { titel: "x" });
  // @ts-expect-error what comes back is a task, not a comment
  (await me.call(commentToTask, { id })).out.comment;
}
export function reads(context: Context, task: Rec<typeof tasks>): void {
  context.live(tasks, { where: one => one.status === "open", order: (a, b) => a.title.localeCompare(b.title) }, rows => rows[0]?.people.join());
  const text: string = posted.of.id + task.title + task.$.made.by?.person;
  void text;
  // @ts-expect-error a field that the records do not have
  void task.owner;
  // @ts-expect-error a record is not changed in place
  task.title = "y";
}
// @ts-expect-error a part has to do every operation that it declares
export const forgetful = implement(taskPart, () => ({ operations: {} }));
