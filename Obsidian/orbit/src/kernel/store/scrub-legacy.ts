import { readLine, type Act, type Seal } from "./act.ts";

export type Keep = (act: Act) => Act | undefined;
export interface Rewritten { readonly text: string; readonly sums: readonly string[]; readonly dropped: number }

export const withoutCollections = (never: ReadonlySet<string>): Keep => act => {
  const kept = act.do.filter(change => !never.has(change.in));
  if (kept.length === act.do.length) return act;
  return kept.length ? { ...act, do: kept } : undefined;
};

export async function rewriteLog(
  text: string,
  keep: Keep,
  hash: (text: string) => Promise<string>,
  seal: (body: string, of: number, sum: string) => Promise<Seal>,
): Promise<Rewritten | "unchanged" | "invalid"> {
  const lines = text.split("\n"), parsed = lines.map(readLine), groups: string[] = [], sums: string[] = [];
  let start = 0, dropped = 0, changed = false;
  for (const [i, entry] of parsed.entries()) {
    if (typeof entry !== "object" || !("seal" in entry)) continue;
    const begin = i - entry.of, body = lines.slice(begin, i).join("\n") + "\n";
    if (begin !== start || await hash(body) !== entry.sum) return "invalid";
    const acts: Act[] = [];
    let touched = false;
    for (const line of parsed.slice(begin, i)) {
      if (typeof line !== "object" || !("act" in line)) return "invalid";
      const next = keep(line);
      if (next !== line) touched = true;
      if (next) acts.push(next); else dropped++;
    }
    changed ||= touched;
    if (!touched) groups.push(body + lines[i] + "\n");
    else if (acts.length) {
      const next = acts.map(act => JSON.stringify(act) + "\n");
      if (next.some(line => typeof readLine(line) === "string")) return "invalid";
      const nextBody = next.join(""), sum = await hash(nextBody);
      groups.push(nextBody + JSON.stringify(await seal(nextBody, acts.length, sum)) + "\n");
      sums.push(sum);
    }
    start = i + 1;
  }
  if (start !== lines.length - Number(text.endsWith("\n"))) return "invalid";
  return changed ? { text: groups.join(""), sums, dropped } : "unchanged";
}
