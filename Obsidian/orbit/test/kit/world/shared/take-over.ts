import type { Caller } from "../../../../src/kernel/index.ts";
import { takeOverTasks } from "../contracts/tasks.ts";
import { readOldPage } from "./old.ts";

export async function takeOver(caller: Caller, page: string, previous?: ReadonlyMap<string, string>, mine = false) {
  const { tasks, unread } = readOldPage(page);
  let taken = 0;
  for (const item of tasks) {
    const prior = previous?.get(item.id);
    taken += (await caller.call(takeOverTasks, { ...item, ...(mine && { private: true }), ...(prior && { previous: prior }) })).out.taken;
  }
  return { out: { taken, unread } };
}
