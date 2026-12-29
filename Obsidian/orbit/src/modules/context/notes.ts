import type { InclusionReason } from "../../contracts/context.ts";
import { getBlocks } from "../../contracts/docmodel.ts";
import { Refusal, type Speaker } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, placeOf, spanOf, type FileKey, type Place, type Spot } from "../../shared/markdown/place.ts";
import type { Block, Heading, MarkdownTree } from "../../shared/markdown/tree.ts";
import type { Citation, Packet } from "./budget.ts";

export interface Picked {
  readonly address: string;
  readonly why: InclusionReason;
  readonly seen: string | null;
  readonly words: string | null;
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
  readonly #used = new Set<Block>();
  readonly #neighbours: Generator<Block>[] = [];
  readonly #headings = new Set<Heading>();
  #whole = false;

  static async read(as: Speaker, file: FileKey, path: string, privateNote: boolean): Promise<Note> {
    const blocks: string[] = [];
    const page = (after?: string) => as.call(getBlocks, { file, budget: 200_000, ...(after && { after }) });
    let { out } = await page();
    const version = out.version;
    for (;;) {
      if (out.path !== path || version !== out.version) throw new Refusal("changed", "Note changed");
      for (const block of out.blocks) {
        if (block.cut) throw new Refusal("too-long", "The block is incomplete");
        blocks.push(block.text);
      }
      if (!out.next) break;
      out = (await page(out.next)).out;
    }
    return new Note(file, path, version, blocks.join("\n\n"), privateNote);
  }

  private constructor(file: FileKey, path: string, version: string, text: string, privateNote: boolean) {
    this.#file = file;
    this.#tree = parse(text);
    this.#version = version;
    this.#title = path.split("/").at(-1)!.replace(/\.md$/i, "") || path;
    this.#private = privateNote;
  }

  add(packet: Packet, { address, why, seen, words }: Picked) {
    const tree = this.#tree, revision = this.#version;
    const base = { address, why, seen, title: this.#title, private: this.#private, revision };
    if (address === this.#file) {
      this.#whole = true;
      const changed = (!!seen && seen !== revision) || (!!words && !tree.text.includes(words));
      packet.add({ ...base, kind: "note", changed }, tree.roots.map(b => tree.source(b)));
      return;
    }
    const found = find(tree, address as Place, seen === revision);
    if (found.state === "gone" || found.state === "unsure") {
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
    for (const block of spot.blocks) {
      for (let at: Block | null = block; at; at = tree.locate(at).parent) this.#used.add(at);
    }
    for (const h of above(tree, spot)) this.#headings.add(h);
    this.#neighbours.push(nearby(tree, start, end));
  }

  headings(packet: Packet) {
    if (this.#whole) return;
    const headings = [...this.#headings].filter(h => !this.#used.has(h));
    for (const h of headings) this.#used.add(h);
    if (headings.length) packet.add(this.#citation("headings"), headings.map(h => this.#tree.source(h)), "\n");
  }

  around(packet: Packet) {
    if (!this.#whole) packet.add(this.#citation("around"), this.#nearby());
  }

  #citation(kind: "headings" | "around"): Citation {
    return { kind, address: this.#file, title: this.#title, private: this.#private, revision: this.#version,
      seen: null, changed: false, why: kind === "headings" ? "parent" : "around" };
  }

  *#nearby(): Generator<string> {
    const active = new Set(this.#neighbours);
    while (active.size) {
      for (const iter of active) {
        const next = iter.next();
        if (next.done) active.delete(iter);
        else if (!this.#used.has(next.value)) {
          this.#used.add(next.value);
          yield this.#tree.source(next.value);
        }
      }
    }
  }
}
