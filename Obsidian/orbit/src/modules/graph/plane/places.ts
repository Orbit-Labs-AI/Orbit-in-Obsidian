import { cardOf, places, taskOf } from "../../../contracts/graph.ts";
import { tasks, type TaskKey } from "../../../contracts/task.ts";
import { Refusal, type Eye, type Tx } from "../../../kernel/index.ts";

export interface MoveCardInput {
  readonly task: TaskKey;
  readonly to: { readonly x: number; readonly y: number };
  readonly seen: { readonly x: number; readonly y: number } | null;
}

const samePoint = (a: { readonly x: number; readonly y: number } | null, b: { readonly x: number; readonly y: number } | null): boolean =>
  Boolean(a && b && a.x === b.x && a.y === b.y);

export function readPlaces(eye: Eye) {
  const cards: { readonly task: TaskKey; readonly x: number; readonly y: number }[] = [];
  for (const row of eye.all(places)) {
    const task = taskOf(row.card);
    if (!eye.get(tasks, task)) continue;
    cards.push({ task, x: row.at.x, y: row.at.y });
  }
  return { cards };
}

export function writePlaces(tx: Tx, cards: readonly MoveCardInput[]) {
  let sawPrivate = false;
  let sawShared = false;
  const entries: { readonly input: MoveCardInput; readonly isPrivate: boolean }[] = [];
  for (const input of cards) {
    const taskRow = tx.get(tasks, input.task);
    if (!taskRow) continue;
    const isPrivate = Boolean(taskRow.$.private);
    if (isPrivate) sawPrivate = true;
    else sawShared = true;
    entries.push({ input, isPrivate });
  }
  if (sawPrivate && sawShared) {
    throw new Refusal("private", {
      zh: "私密任务与团队任务的卡片位置必须分开保存",
      en: "Private and shared card positions must be saved separately",
    });
  }
  let moved = 0;
  const kept: TaskKey[] = [];
  for (const { input, isPrivate } of entries) {
    const key = cardOf(input.task);
    const existing = tx.get(places, key);
    if (existing) {
      if (!samePoint(existing.at, input.seen)) {
        kept.push(input.task);
        continue;
      }
      if (!samePoint(existing.at, input.to)) {
        tx.change(places, key, { at: input.to });
        moved += 1;
      }
    } else {
      if (input.seen !== null) {
        kept.push(input.task);
        continue;
      }
      tx.create(places, { at: input.to }, { key, private: isPrivate });
      moved += 1;
    }
  }
  return { moved, kept };
}
