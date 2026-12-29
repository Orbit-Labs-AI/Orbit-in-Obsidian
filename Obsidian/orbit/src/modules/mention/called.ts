import { addressKey, type Address, type MentionReads } from "../../contracts/mention.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { MarkdownTree } from "../../shared/markdown/tree.ts";
import { readYaml } from "../../shared/markdown/yaml.ts";
import { nowhere, read, type Names } from "./names.ts";

const LIMIT = 250_000;

type Audience = Exclude<Address, { to: "agent" }>;
interface Mentions { readonly target: Audience; readonly passages: string[] }
interface Previous { readonly count: number; readonly passages: readonly string[] }

export function propertiesOf(tree: MarkdownTree) {
  const body = tree.properties?.body;
  return body ? readYaml(tree.text.slice(body.from, body.to)).values : {};
}

export function mentions(tree: MarkdownTree, names: Names, by: string | null): Map<string, Mentions> {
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

export function called(names: Names, before: string, after: string, by: string | null, opts?: Parameters<MentionReads["called"]>[3]): readonly Audience[] {
  if (!names.team || before === after || !after.includes("@") && !after.includes("obsidian://orbit?")) return [];
  const tree = parse(after), now = mentions(tree, names, by);
  if (!now.size) return [];
  const previous = new Map([...mentions(parse(before), names, by)].map(([key, { passages }]) => [key, { passages, count: passages.length }]));
  return changed(previous, now, opts?.again !== false && propertiesOf(tree)?.orbit_notify_rewrites !== false);
}

export function changed(previous: ReadonlyMap<string, Previous>, now: ReadonlyMap<string, Mentions>, again: boolean): readonly Audience[] {
  let budget = LIMIT;
  const changes = [...now].map(([key, { target, passages }]) => {
    const prior = previous.get(key), old = prior?.passages ?? [];
    const added = passages.length > (prior?.count ?? 0);
    const was = new Set(old), fresh = added || !again || !old.length ? [] : passages.filter(text => !was.has(text));
    budget -= old.length * fresh.length;
    return { target, added, old, fresh };
  });
  const cache = new Map<string, Map<string, number>>();
  return changes.flatMap(({ target, added, old, fresh }) =>
    added || budget >= 0 && fresh.some(text => !old.some(prior => similar(prior, text, cache))) ? [target] : []);
}
