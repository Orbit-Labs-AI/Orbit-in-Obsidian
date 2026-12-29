import type { Block, MarkdownTree, Span } from "../../../shared/markdown/tree.ts";

/** One block, or all from one to another. */
export interface Chosen { readonly first: Block; readonly last: Block }
export type Step = "next" | "before" | "first" | "last" | "out" | "in";

const STOPS: ReadonlySet<Block["kind"]> = new Set(["heading", "paragraph", "item", "code", "formula", "table", "callout", "quote", "footnote", "html", "comment", "rule"] as const);
/** They are read as a whole, so nobody stops inside. */
const WHOLE: ReadonlySet<Block["kind"]> = new Set(["table", "callout", "quote", "footnote"] as const);

function* stopsIn(blocks: readonly Block[], ofItem = false): Iterable<Block> {
  for (const [at, block] of blocks.entries()) {
    const wordsOfItem = ofItem && at === 0 && block.kind === "paragraph";
    if (STOPS.has(block.kind) && !wordsOfItem) yield block;
    if (!WHOLE.has(block.kind)) yield* stopsIn(block.children, block.kind === "item");
  }
}
const one = (block: Block | null | undefined): Chosen | null => block ? { first: block, last: block } : null;
const covers = (outer: Span, inner: Span) => outer.from <= inner.from && outer.to >= inner.to;
const alike = (one: Span, other: Span) => one.from === other.from && one.to === other.to;

/** The blocks of a note as somebody walks through them who wants to say something about one. */
export class Blocks {
  readonly tree: MarkdownTree;
  readonly stops: readonly Block[];
  readonly #order: ReadonlyMap<Block, number>;

  constructor(tree: MarkdownTree) {
    this.tree = tree;
    this.stops = [...stopsIn(tree.roots)];
    this.#order = new Map(this.stops.map((block, at) => [block, at]));
  }

  /** A heading stands for its whole section. */
  extent(block: Block): Span {
    const { from, to } = block.kind === "heading" ? this.tree.section(block) : this.tree.locate(block);
    return { from, to: from + this.tree.text.slice(from, to).trimEnd().length };
  }
  span({ first, last }: Chosen): Span {
    const a = this.extent(first), b = first === last ? a : this.extent(last);
    return { from: Math.min(a.from, b.from), to: Math.max(a.to, b.to) };
  }

  /** The block in which this character stands, also right behind its last one; null between two blocks. */
  at(offset: number): Block | null {
    const stop = (at: number) => {
      let block = this.tree.blockAt(at);
      while (block && !this.#order.has(block)) block = this.tree.locate(block).parent;
      return block;
    };
    return stop(offset) ?? (offset > 0 && this.tree.text[offset - 1] !== "\n" ? stop(offset - 1) : null);
  }
  /** Where somebody begins whose cursor stands here. */
  near(offset: number): Chosen | null {
    return one(this.at(offset) ?? this.stops.find(block => this.tree.locate(block).from >= offset) ?? this.stops.at(-1));
  }
  /** What was chosen before the text changed, now that it stands here; null when nothing of it is left. */
  again({ from, to }: Span): Chosen | null {
    if (to <= from) return null;
    const first = this.at(from) ?? this.stops.find(block => { const at = this.tree.locate(block).from; return at >= from && at < to; });
    if (!first) return null;
    let outer: Block | null = first;
    while (outer && !alike(this.extent(outer), { from, to })) outer = this.tree.locate(outer).parent;
    return outer ? one(outer) : { first, last: this.at(to - 1) ?? first };
  }

  /** `more`: what was chosen first stays, and the choice grows or shrinks at its other end. */
  step(now: Chosen | null, step: Step, more = false): Chosen | null {
    const { stops } = this;
    if (step === "first" || step === "last" || !now) return one(step === "last" || step === "before" ? stops.at(-1) : stops[0]);
    const span = this.span(now);
    if (step === "out") return one(this.#around(now, span));
    if (step === "in") return one(this.#inside(span).find(block => !alike(this.extent(block), span)));
    const by = step === "next" ? 1 : -1, held = this.#order.get(now.last);
    const from = held ?? (by > 0 ? this.#order.get(this.#inside(span).at(-1)!)! : this.#order.get(this.#inside(span)[0]!)!);
    if (!more) return one(stops[from + by]);
    for (let at = from + by; stops[at]; at += by) {
      const next = { first: now.first, last: stops[at]! };
      if (!alike(this.span(next), span)) return next;
    }
    return null;
  }

  /** From the upper end to the lower one, whichever was chosen first. */
  ordered({ first, last }: Chosen): Chosen { return this.extent(first).from <= this.extent(last).from ? { first, last } : { first: last, last: first }; }

  /** The headings below which it stands, from the outermost. */
  trail(chosen: Chosen): readonly string[] {
    const span = this.span(chosen);
    return this.#headingsOver(chosen, span).map(({ title }) => title).reverse();
  }
  /** How many blocks stand side by side in it. */
  count(chosen: Chosen): number {
    let to = -1, count = 0;
    for (const block of this.#inside(this.span(chosen))) {
      const at = this.extent(block);
      if (at.to > to) { count += 1; to = at.to; }
    }
    return count;
  }

  #inside(span: Span): readonly Block[] {
    const from = this.stops.findIndex(block => this.tree.locate(block).from >= span.from), all: Block[] = [];
    for (let at = from; at >= 0 && at < this.stops.length && this.tree.locate(this.stops[at]!).from < span.to; at += 1) if (covers(span, this.extent(this.stops[at]!))) all.push(this.stops[at]!);
    return all;
  }
  /** From the innermost. */
  #headingsOver({ first }: Chosen, span: Span) {
    const all: Extract<Block, { kind: "heading" }>[] = [], start = this.tree.locate(first).from;
    let level = Infinity;
    for (let at = this.stops.findLastIndex(block => this.tree.locate(block).from <= start); at >= 0; at -= 1) {
      const block = this.stops[at]!;
      if (block.kind !== "heading" || block.level >= level) continue;
      const over = this.extent(block);
      if (!covers(over, span) || alike(over, span)) continue;
      level = block.level;
      all.push(block);
    }
    return all;
  }
  #around(now: Chosen, span: Span): Block | undefined {
    for (let up = this.tree.locate(now.first).parent; up; up = this.tree.locate(up).parent) {
      const over = this.extent(up);
      if (covers(over, span) && !alike(over, span)) return up;
    }
    return this.#headingsOver(now, span)[0];
  }
}
