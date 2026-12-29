import { noteTitle } from "../../shared/path.ts";
import { contextLimits, type InclusionReason } from "../../contracts/context.ts";
import { getBlocks } from "../../contracts/docmodel.ts";
import { Refusal, type Speaker } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, placeOf, read, spanOf, type FileKey, type Place, type Spot } from "../../shared/markdown/place.ts";
import type { Block, Heading, MarkdownTree } from "../../shared/markdown/tree.ts";
import type { Citation, GroupBatch, OrderedPart, Packet } from "./budget.ts";

export interface Picked {
  readonly address: string;
  readonly why: InclusionReason;
  readonly seen: string | null;
  readonly words: string | null;
}

export const titleOf = (path: string) => noteTitle(path) || path;

interface CutBlock {
  readonly at: string;
  readonly key: string | null;
  readonly kind: string;
  readonly chars: number;
}

interface HeadingEntry {
  readonly from: number;
  readonly stack: readonly Heading[];
}

function headingIndex(tree: MarkdownTree): HeadingEntry[] {
  const index: HeadingEntry[] = [];
  const stack: Heading[] = [];
  for (const block of tree.roots) {
    if (block.kind !== "heading") continue;
    while (stack.length && stack.at(-1)!.level >= block.level) stack.pop();
    stack.push(block);
    index.push({ from: tree.locate(block).from, stack: [...stack] });
  }
  return index;
}

function headingsAbove(index: readonly HeadingEntry[], from: number, level: number): readonly Heading[] {
  let low = 0, high = index.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index[mid]!.from < from) low = mid + 1;
    else high = mid;
  }
  const entry = index[low - 1];
  if (!entry) return [];
  return level < 7 ? entry.stack.filter(h => h.level < level) : entry.stack;
}

function above(tree: MarkdownTree, spot: Spot): Heading[] {
  const stack: Heading[] = [], first = spot.blocks[0], level = first.kind === "heading" ? first.level : 7;
  for (const block of tree.roots) {
    if (tree.locate(block).from >= tree.locate(first).from) break;
    if (block.kind !== "heading") continue;
    while (stack.length && stack.at(-1)!.level >= block.level) stack.pop();
    if (block.level < level) stack.push(block);
  }
  return stack;
}

function* nearby(tree: MarkdownTree, first: Block, last: Block): Generator<Block> {
  for (;;) {
    const { index, parent } = tree.locate(first), end = tree.locate(last).index;
    const siblings = parent ? parent.children : tree.roots;
    for (let i = 1; index >= i || end + i < siblings.length; i++) {
      if (index >= i) yield siblings[index - i]!;
      if (end + i < siblings.length) yield siblings[end + i]!;
    }
    if (!parent) break;
    first = last = parent;
  }
}

function* rows(tree: MarkdownTree, table: Block, picked: readonly Block[]) {
  const header = table.children[0]!, first = table.children[1];
  yield first ? tree.text.slice(tree.locate(header).from, tree.locate(first).from).trimEnd() : tree.source(header);
  for (const row of picked) if (row !== header) yield tree.source(row);
}

export class Note {
  readonly #tree: MarkdownTree;
  readonly #version: string;
  readonly #file: FileKey;
  readonly #title: string;
  readonly #private: boolean;
  readonly #cut: readonly CutBlock[];
  readonly #reportedCut = new Set<CutBlock>();
  readonly #used = new Set<Block>();
  readonly #neighbours: Generator<Block>[] = [];
  readonly #headings = new Set<Heading>();
  readonly #emittedHeadings = new Set<Heading>();
  readonly #picks: { readonly from: number; readonly to: number }[] = [];
  #whole = false;

  static async read(call: Speaker["call"], file: FileKey, path: string, privateNote: boolean): Promise<Note> {
    const parts: string[] = [];
    const cut: CutBlock[] = [];
    const page = (after?: string) => call(getBlocks, { file, budget: 200_000, ...(after && { after }) });
    let { out } = await page();
    const version = out.version;
    let prevKind: string | null = null;
    for (;;) {
      if (out.path !== path || version !== out.version) throw new Refusal("changed", "Note changed");
      for (const block of out.blocks) {
        if (block.cut) {
          const parsed = read((file + block.at) as Place);
          cut.push({ at: block.at, key: parsed?.first?.key ?? null, kind: block.kind, chars: block.text.length + block.cut });
          continue;
        }
        if (block.kind === "row") {
          if (prevKind === "row") {
            parts.push("\n" + block.text);
          } else {
            const cols = parse(block.text + "\n| - |").roots[0]?.children[0]?.children.length || 1;
            parts.push((parts.length ? "\n\n" : "") + block.text + "\n| " + Array(cols).fill("---").join(" | ") + " |");
          }
        } else {
          parts.push((parts.length ? "\n\n" : "") + block.text);
        }
        prevKind = block.kind;
      }
      if (!out.next) break;
      out = (await page(out.next)).out;
    }
    return new Note(file, path, version, parts.join(""), privateNote, cut);
  }

  private constructor(file: FileKey, path: string, version: string, text: string, privateNote: boolean, cut: readonly CutBlock[]) {
    this.#file = file;
    this.#tree = parse(text);
    this.#version = version;
    this.#title = titleOf(path);
    this.#private = privateNote;
    this.#cut = cut;
  }

  add(packet: Packet, { address, why, seen, words }: Picked, focus?: Place) {
    const tree = this.#tree, revision = this.#version;
    const base = { address, why, seen, title: this.#title, private: this.#private, revision };
    if (address === this.#file) {
      const changed = (!!seen && seen !== revision) || (!!words && !tree.text.includes(words));
      if (focus && tree.text.length > packet.remaining) {
        const found = find(tree, focus, false);
        if (found.state === "same" || found.state === "changed") {
          const { blocks } = found.at;
          packet.add({ ...base, kind: "note", changed }, blocks.map(block => tree.source(block)));
          this.#select(found.at, blocks[0], blocks.at(-1)!);
          return;
        }
      }
      this.#whole = true;
      packet.add({ ...base, kind: "note", changed }, tree.roots.map(b => tree.source(b)));
      for (const block of this.#cut) this.#omitCut(packet, block);
      return;
    }
    const found = find(tree, address as Place, seen === revision);
    if (found.state === "gone" || found.state === "unsure") {
      const written = read(address as Place);
      const key = written?.first?.key ?? null;
      const cut = this.#cut.find(entry => this.#file + entry.at === address || (key !== null && entry.key === key));
      if (cut) {
        this.#reportedCut.add(cut);
        packet.omit("passage", address, "too-long", `${cut.kind} block (${cut.chars} chars)`, seen);
        return;
      }
      packet.omit("passage", address, found.state === "gone" ? "gone" : "changed", found.state, seen);
      return;
    }
    const spot = found.at;
    const { from, to } = spanOf(tree, spot), text = tree.text.slice(from, to);
    const first = spot.blocks[0], last = spot.blocks.at(-1)!;
    const changed = found.state === "changed" || (!!seen && seen !== revision)
      || (!!words && words !== text && words !== tree.plainText(first));
    const at = { ...base, address: found.state === "same" ? address : placeOf(tree, this.#file, spot), changed };
    const start = first.kind === "cell" ? tree.locate(first).parent! : first;
    const end = last.kind === "cell" ? tree.locate(last).parent! : last;
    if (start.kind === "table" || start.kind === "row") {
      const table = start.kind === "row" ? tree.locate(start).parent! : start;
      this.#used.add(table.children[0]!);
      const picked = start === table ? table.children : first.kind === "cell" ? [start] : spot.blocks;
      packet.add({ ...at, kind: "table" }, rows(tree, table, picked), "\n", "table rows");
    } else {
      const block = tree.source(first);
      const selected = spot.words && block !== text && block.includes(text) ? `Selected: ${text}\n\n${block}` : text;
      packet.add({ ...at, kind: "passage" }, [selected]);
    }
    this.#select(spot, start, end);
  }

  #select(spot: Spot, start: Block, end: Block) {
    const tree = this.#tree;
    for (const block of spot.blocks) {
      for (let current: Block | null = block; current; current = tree.locate(current).parent) this.#used.add(current);
    }
    for (const h of above(tree, spot)) this.#headings.add(h);
    this.#picks.push({ from: tree.locate(start).from, to: tree.locate(end).to });
    this.#neighbours.push(nearby(tree, start, end));
  }

  headings(packet: Packet) {
    if (this.#whole) return;
    const headings = [...this.#headings].filter(h => !this.#used.has(h));
    for (const h of headings) this.#emittedHeadings.add(h);
    if (headings.length) {
      headings.sort((a, b) => this.#tree.locate(a).from - this.#tree.locate(b).from);
      packet.add(this.#citation("headings"), headings.map(h => this.#tree.source(h)), "\n");
    }
  }

  around(packet: Packet) {
    if (this.#whole) return;
    if (this.#picks.length) {
      const picks: { from: number; to: number }[] = [];
      for (const pick of [...this.#picks].sort((a, b) => a.from - b.from || a.to - b.to)) {
        const last = picks.at(-1);
        if (last && pick.from <= last.to) last.to = Math.max(last.to, pick.to);
        else picks.push({ from: pick.from, to: pick.to });
      }
      const slotCount = picks.length + 1;
      const groups = Array.from({ length: slotCount }, (_, slot) => {
        const suffix = slot === 0 ? " (before)" : slot === slotCount - 1 ? " (after)" : " (between)";
        const label = this.#title + suffix;
        const title = label.length <= contextLimits.maxTitle ? label : this.#title;
        return { citation: this.#citation("around", title) };
      });
      const headings = headingIndex(this.#tree);
      const slotAdded = Array.from({ length: slotCount }, () => new Set<Block>());
      const slotOf = (from: number) => {
        let slot = 0;
        while (slot < picks.length && from >= picks[slot]!.from) slot += 1;
        return slot;
      };
      packet.addGroups(
        groups,
        this.#nearbyBatches(headings, slotAdded, slotOf),
        { kind: "around", address: this.#file, seen: null },
        "around remainder",
      );
    }
    for (const block of this.#cut) this.#omitCut(packet, block);
  }

  #omitCut(packet: Packet, block: CutBlock) {
    if (this.#reportedCut.has(block)) return;
    this.#reportedCut.add(block);
    packet.omit("passage", this.#file + block.at, "too-long", `${block.kind} block (${block.chars} chars)`);
  }

  #citation(kind: "headings" | "around", title = this.#title): Citation {
    return { kind, address: this.#file, title, private: this.#private, revision: this.#version,
      seen: null, changed: false, why: kind === "headings" ? "parent" : "around" };
  }

  *#nearbyBatches(
    headings: readonly HeadingEntry[],
    slotAdded: readonly Set<Block>[],
    slotOf: (from: number) => number,
  ): Generator<GroupBatch> {
    const active = new Set(this.#neighbours);
    while (active.size) {
      for (const iter of active) {
        const next = iter.next();
        if (next.done) {
          active.delete(iter);
          continue;
        }
        const block = next.value;
        if (this.#used.has(block) || this.#emittedHeadings.has(block as Heading)) continue;
        const from = this.#tree.locate(block).from;
        const group = slotOf(from);
        const added = slotAdded[group]!;
        if (added.has(block)) continue;
        const parts: OrderedPart[] = [];
        for (const h of headingsAbove(headings, from, block.kind === "heading" ? block.level : 7)) {
          if (added.has(h)) continue;
          added.add(h);
          parts.push({ order: this.#tree.locate(h).from, text: this.#tree.source(h) });
        }
        added.add(block);
        if (block.kind !== "heading") this.#used.add(block);
        parts.push({ order: from, text: this.#tree.source(block) });
        yield { group, parts };
      }
    }
  }
}
