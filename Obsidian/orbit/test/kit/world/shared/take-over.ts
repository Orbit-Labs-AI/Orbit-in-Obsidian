import type { Caller } from "../../../../src/kernel/index.ts";
import { takeOverTasks } from "../contracts/tasks.ts";
import { readOldPage } from "../modules/tasks/old.ts";

export async function takeOver(caller: Caller, page: string) {
  const { tasks, unread } = readOldPage(page);
  let taken = 0;
  for (const item of tasks) taken += (await caller.call(takeOverTasks, item)).out.taken;
  return { out: { taken, unread } };
}
