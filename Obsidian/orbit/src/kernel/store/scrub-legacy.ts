import { readLine, type Act, type Seal } from "./act.ts";

export const SCRUBBED = "store.scrubbed";
export type Keep = (act: Act) => Act;
export interface Group { readonly body: string; readonly seal: Seal; readonly acts: readonly Act[] }
export type Reseal = (body: string, of: number, sum: string, acts: readonly Act[], was: Group) => Promise<Seal | undefined>;
export interface Rewritten { readonly text: string; readonly sums: readonly string[] }

export const withoutCollections = (never: ReadonlySet<string>): Keep => act => {
  const kept = act.do.filter(change => !never.has(change.in));
  if (kept.length === act.do.length) return act;
  if (kept.length) return { ...act, do: kept };
  const { v, act: id, n, at, by, device, via, after, solo, link } = act;
  return { v, act: id, n, at, by, device, via, op: SCRUBBED, ...(after && { after }), ...(solo && { solo }), ...(link && { link }), do: [] };
};

export async function rewriteLog(text: string, keep: Keep, hash: (text: string) => Promise<string>, reseal: Reseal): Promise<Rewritten | "unchanged" | "invalid" | "signed"> {
  const lines = text.split("\n"), parsed = lines.map(readLine), groups: string[] = [], sums: string[] = [];
  let start = 0, changed = false;
  for (const [i, entry] of parsed.entries()) {
    if (typeof entry !== "object" || !("seal" in entry)) continue;
    const begin = i - entry.of, body = lines.slice(begin, i).join("\n") + "\n";
    if (begin !== start || await hash(body) !== entry.sum) return "invalid";
    const acts: Act[] = [], old: Act[] = [];
    let touched = false;
    for (const line of parsed.slice(begin, i)) {
      if (typeof line !== "object" || !("act" in line)) return "invalid";
      const next = keep(line);
      touched ||= next !== line;
      acts.push(next);
      old.push(line);
    }
    start = i + 1;
    if (!touched) { groups.push(body + lines[i] + "\n"); continue; }
    changed = true;
    const next = acts.map(act => JSON.stringify(act) + "\n");
    if (next.some(line => typeof readLine(line) === "string")) return "invalid";
    const nextBody = next.join(""), sum = await hash(nextBody), seal = await reseal(nextBody, acts.length, sum, acts, { body, seal: entry, acts: old });
    if (!seal) return "signed";
    groups.push(nextBody + JSON.stringify(seal) + "\n");
    sums.push(sum);
  }
  if (start !== lines.length - Number(text.endsWith("\n"))) return "invalid";
  return changed ? { text: groups.join(""), sums } : "unchanged";
}
