import { digest } from "../../../kernel/index.ts";

export const taskPage = "Orbit/Tasks.md";
const begin = "<!-- orbit-readable:begin -->", end = "<!-- orbit-readable:end -->";

function generated(text: string) {
  const left = text.indexOf(begin), right = text.indexOf(end), from = left + begin.length;
  if (left === -1 || right <= from || text.lastIndexOf(begin) !== left || text.lastIndexOf(end) !== right) return;
  const body = text.slice(from, right);
  const match = /^(\r?\n)<!-- ([a-z0-9]+) -->\1([\s\S]*)\1$/.exec(body);
  if (!match || digest(match[3]!.replaceAll("\r\n", "\n")) !== match[2]) return;
  return { body, put: (chosen: string) => text.slice(0, from) + chosen + text.slice(right) };
}

export function taskVersions(base: string, first: string, second: string) {
  const original = generated(base), a = generated(first), b = generated(second);
  if (!original || !a || !b) return;
  const chosen = a.body === original.body || b.body !== original.body && b.body < a.body ? b.body : a.body;
  return { base: original.put(chosen), ours: a.put(chosen), theirs: b.put(chosen) };
}
