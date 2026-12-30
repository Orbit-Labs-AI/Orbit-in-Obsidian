import type { EraseDependentResolver, EraseOwnStaying } from "../../contracts/erase.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import type { Context } from "../../kernel/index.ts";

export function createTaskEraseStaying(context: Context): EraseDependentResolver {
  return {
    dependents() {
      return [];
    },
    staying(keys, erasing, allowPrivate = true) {
      const keySet = new Set(keys);
      if (!keySet.size) return [];
      const visible = (row: { readonly $: { readonly private?: boolean } } | undefined) => !!row && (allowPrivate || !row.$.private);
      const subtasks = new Set<string>();
      const linkedTasks = new Set<string>();
      const notes = new Set<string>();

      for (const row of context.all(tasks)) {
        if (!visible(row) || erasing.has(tasks.id + "/" + row.key)) continue;
        if (row.parent && keySet.has(row.parent)) {
          subtasks.add(row.key);
        }
      }

      for (const key of keySet) {
        const row = context.get(tasks, key as TaskKey) ?? context.deleted(tasks, key as TaskKey);
        if (!visible(row)) continue;
        if (row!.home?.file && !erasing.has("document.files/" + row!.home.file)) notes.add(row!.home.file);
        for (const file of row!.files) {
          if (!erasing.has("document.files/" + file)) notes.add(file);
        }
        for (const pre of row!.prerequisites) {
          if (pre.startsWith("task:") && !erasing.has(tasks.id + "/" + pre) && !subtasks.has(pre) && visible(context.get(tasks, pre as TaskKey))) {
            linkedTasks.add(pre);
          }
        }
        for (const rel of row!.related) {
          if (rel.startsWith("task:") && !erasing.has(tasks.id + "/" + rel) && !subtasks.has(rel) && visible(context.get(tasks, rel as TaskKey))) {
            linkedTasks.add(rel);
          }
        }
      }

      for (const row of context.all(tasks)) {
        if (!visible(row) || erasing.has(tasks.id + "/" + row.key) || subtasks.has(row.key)) continue;
        if (row.prerequisites.some(pre => keySet.has(pre)) || row.related.some(rel => keySet.has(rel))) {
          linkedTasks.add(row.key);
        }
      }

      const out: EraseOwnStaying[] = [];
      if (subtasks.size > 0) out.push({ kind: "subtasks", count: subtasks.size });
      if (linkedTasks.size > 0) out.push({ kind: "linked-tasks", count: linkedTasks.size });
      if (notes.size > 0) out.push({ kind: "notes", count: notes.size });
      return out;
    },
  };
}
