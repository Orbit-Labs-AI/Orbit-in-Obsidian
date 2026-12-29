import { addressKey, type Address, type MentionReads } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { readYaml } from "../../shared/markdown/yaml.ts";
import { nowhere, read, type Names } from "./names.ts";

const LIMIT = 250_000;

type Audience = Exclude<Address, { to: "agent" }>;
interface Mentions { readonly target: Audience; readonly passages: string[] }

export function propertiesOf(tree: MarkdownTree) {
  const body = tree.properties?.body;
  return body ? readYaml(tree.text.slice(body.from, body.to)).values : {};
}

function mentions(tree: MarkdownTree, names: Names, by: string | null): Map<string, Mentions> {
  const result = new Map<string, Mentions>();
  for (const { target, block, quoted } of read(tree, names, nowhere).names) {
    if (quoted || target.to !== "person" && target.to !== "group" && target.to !== "everyone") continue;
    if (target.to === "person" && target.person === by) continue;
    const key = addressKey(target), entry = result.get(key) ?? { target, passages: [] };
    entry.passages.push(tree.source(block).replace(/\s+/g, " ").trim());
    result.set(key, entry);
  }
  return result;
}

function pairs(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (let at = 1; at < text.length; at++) {
    const pair = text.slice(at - 1, at + 1);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

function similar(a: string, b: string, cache: Map<string, Map<string, number>>): boolean {
  if (a === b) return true;
  if (a.length < 2 || b.length < 2) return false;
  const total = a.length + b.length - 2;
  if (2 * (Math.min(a.length, b.length) - 1) < 0.8 * total) return false;
  const x = cache.get(a) ?? pairs(a), y = cache.get(b) ?? pairs(b);
  cache.set(a, x);
  cache.set(b, y);
  let shared = 0;
  for (const [pair, count] of x) shared += Math.min(count, y.get(pair) ?? 0);
  return 2 * shared / total >= 0.8;
}

export function matchedPassages(before: readonly string[], after: readonly string[], again: boolean): readonly (number | undefined)[] {
  const exact = new Map<string, number[]>(), free = new Set(before.keys());
  for (let at = before.length - 1; at >= 0; at--) {
    const words = before[at]!, positions = exact.get(words) ?? [];
    positions.push(at);
    exact.set(words, positions);
  }
  const matched = after.map(words => {
    const at = exact.get(words)?.pop();
    if (at !== undefined) free.delete(at);
    return at;
  });
  const compare = again && free.size * matched.filter(at => at === undefined).length <= LIMIT;
  const cache = new Map<string, Map<string, number>>();
  for (const [i, words] of after.entries()) {
    if (matched[i] !== undefined) continue;
    for (const at of free) {
      if (compare && !similar(before[at]!, words, cache)) continue;
      matched[i] = at;
      free.delete(at);
      break;
    }
  }
  return matched;
}

export function called(names: Names, before: string, after: string, by: string | null, opts?: Parameters<MentionReads["called"]>[3]): readonly Audience[] {
  if (!names.team || before === after || !after.includes("@") && !after.includes("obsidian://orbit?")) return [];
  const tree = parse(after), now = mentions(tree, names, by);
  if (!now.size) return [];
  const previous = mentions(parse(before), names, by);
  const again = opts?.again !== false && propertiesOf(tree)?.orbit_notify_rewrites !== false;
  let left = LIMIT;
  return [...now].flatMap(([key, { target, passages }]) => {
    const old = previous.get(key)?.passages ?? [];
    if (passages.length > old.length) return [target];
    const before = new Set(old);
    left -= old.length * passages.filter(words => !before.has(words)).length;
    return again && left >= 0 && matchedPassages(old, passages, true).includes(undefined) ? [target] : [];
  });
}
