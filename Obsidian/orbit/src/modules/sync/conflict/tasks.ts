import { generatedTasks } from "../../../contracts/store-pages.ts";
export { taskPage } from "../../../shared/orbit-root.ts";

export function taskVersions(base: string, first: string, second: string) {
  const original = generatedTasks(base), a = generatedTasks(first), b = generatedTasks(second);
  if (!original || !a || !b) return;
  const chosen = a.body === original.body || b.body !== original.body && b.body < a.body ? b.body : a.body;
  return { base: original.put(chosen), ours: a.put(chosen), theirs: b.put(chosen) };
}
