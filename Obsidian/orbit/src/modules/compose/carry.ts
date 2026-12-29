import { spanOf, type Spot } from "../../shared/markdown/place.ts";
import type { Block, Change, Inline, MarkdownTree, Span } from "../../shared/markdown/tree.ts";
import { dress, undress } from "../../shared/markdown/units.ts";

type Definition = Extract<Block, { kind: "footnote" | "linkDefinition" }>;
type LinkKind = "wiki" | "address";
/** How links between the two notes and to other files are written. */
export interface Leads {
  /** A target as it stands in the old note: `old` when it is that note itself, else how the new note writes the same file. Null leads nowhere and stays as it is. */
  of(target: string, as: LinkKind): "old" | { readonly there: string } | null;
  /** The old note, as the new one writes it. */
  old(as: LinkKind): string;
  /** The new note, as the old one writes it. */
  now(as: LinkKind): string;
}
/** What can be linked to in the blocks that moved. An ID has its name in the new note as value. */
export interface Parts { readonly whole?: string; readonly headings: ReadonlySet<string>; readonly ids: ReadonlyMap<string, string> }
export interface Carried {
  readonly starts: readonly number[];
  /** The blocks as they read in the new note. */
  readonly text: string;
  /** Footnotes and link definitions for its end; empty if it needs none. */
  readonly definitions: string;
  /** Everything that changes in the old note, the blocks themselves included. */
  readonly old: readonly Change[];
  readonly parts: Parts;
  readonly footnotes: number;
  readonly links: number;
}

const fold = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();
const heading = (title: string) => title.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const keyOf = (one: Pick<Definition, "kind" | "label">) => `${one.kind}:${fold(one.label)}`;
const isDefinition = (block: Block): block is Definition => block.kind === "footnote" || block.kind === "linkDefinition";
const within = (spans: readonly Span[], { from, to }: Span) => spans.some(span => span.from <= from && to <= span.to);

const usedBy = (one: Inline): string | null =>
  one.kind === "footnote" && !one.inline ? `footnote:${fold(one.label)}` : one.kind === "reference" ? `linkDefinition:${fold(one.reference)}` : null;

function definitionsOf(tree: MarkdownTree): Map<string, Definition> {
  const all = new Map<string, Definition>();
  for (const block of tree.blocks()) if (isDefinition(block) && !all.has(keyOf(block))) all.set(keyOf(block), block);
  return all;
}
function around(tree: MarkdownTree, block: Block): Definition | null {
  for (let at: Block | null = block; at; at = tree.locate(at).parent) if (isDefinition(at)) return at;
  return null;
}
/** The definitions that these blocks need, and those that the definitions need in turn. */
function needed(tree: MarkdownTree, blocks: Iterable<Block>, known: ReadonlyMap<string, Definition>): Set<string> {
  const found = new Set<string>(), waiting = [...blocks];
  for (let block = waiting.pop(); block; block = waiting.pop()) for (const one of tree.inline(block)) {
    const key = usedBy(one), definition = key ? known.get(key) : undefined;
    if (!key || found.has(key)) continue;
    found.add(key);
    if (definition) { const { from, to } = tree.locate(definition); waiting.push(...tree.blocks(from, to)); }
  }
  return found;
}
const saysOf = (tree: MarkdownTree, block: Definition) =>
  block.kind === "linkDefinition" ? JSON.stringify([block.address, block.title]) : tree.source(block).replace(/^[^\]]*\]:/, "").replace(/\s+/g, " ").trim();
/** A link definition right below a footnote would become a part of it. */
const together = (all: readonly Definition[], textOf: (one: Definition) => string) =>
  all.reduce((done, one, index) => `${done}${!index ? "" : one.kind === all[index - 1]!.kind ? "\n" : "\n\n"}${textOf(one)}`, "");
function free(label: string, taken: (label: string) => boolean): string {
  const isNumber = /^\d+$/.test(label);
  for (let n = isNumber ? 1 : 2; ; n++) { const next = isNumber ? String(n) : `${label}-${n}`; if (!taken(next)) return next; }
}

const outside = /^(?:[a-z][\w+.-]*:|\/\/)/i;
const readable = (address: string) => { try { return decodeURI(address); } catch { return address; } };
interface Target { readonly span: Span; readonly as: LinkKind; readonly to: string; readonly part: { readonly span: Span; readonly block: string | null; readonly heading: string | null } | null; write(target: string): string }
/** The target of a link to a file, with the place of its words. Null for an address of the web and for what isn't written plainly. */
function targetOf(text: string, one: Inline): Target | null {
  if (one.kind === "wikilink") {
    const open = one.from + (one.embed ? 3 : 2), to = /^[^#|\]\\]*/.exec(text.slice(open, one.to))![0], hash = open + to.length;
    const words = /^#[^|\]\\]*/.exec(text.slice(hash, one.to))?.[0] ?? "";
    return { span: { from: open, to: hash }, as: "wiki", to: to.trim(), part: words ? { span: { from: hash, to: hash + words.length }, block: one.block, heading: one.heading } : null, write: target => target };
  }
  if (one.kind !== "link" || outside.test(one.address)) return null;
  const raw = text.slice(one.from, one.to), start = raw.lastIndexOf("](") + 2, isBare = raw[start] !== "<", from = one.from + start + (isBare ? 0 : 1);
  const whole = (isBare ? /^[^\s)]*/ : /^[^>]*/).exec(text.slice(from, one.to))![0], cut = whole.indexOf("#"), path = cut < 0 ? whole : whole.slice(0, cut), words = whole.slice(path.length);
  if (start < 2 || !whole) return null;
  const name = readable(words.slice(1)), block = name.startsWith("^") ? name.slice(1) : null;
  return {
    span: { from, to: from + path.length }, as: "address", to: readable(path),
    part: words.length > 1 ? { span: { from: from + path.length, to: from + whole.length }, block, heading: block === null ? name : null } : null,
    write: target => isBare ? encodeURI(target).replace(/[()]/g, sign => sign === "(" ? "%28" : "%29") : target,
  };
}
const holds = ({ headings, ids }: Parts, part: NonNullable<Target["part"]>) => part.block !== null ? ids.has(part.block) : headings.has(heading(part.heading!.split("#").at(-1)!));
const renamed = ({ ids }: Parts, part: NonNullable<Target["part"]>): Change[] => {
  const now = part.block === null ? undefined : ids.get(part.block);
  return now === undefined || now === part.block ? [] : [{ ...part.span, insert: `#^${now}` }];
};

/** Links in a note that stays, to parts that moved away. `isOld` says whether a target is the note they left. */
export function relead(tree: MarkdownTree, isOld: (target: string, as: LinkKind) => boolean, parts: Parts, now: (as: LinkKind) => string, among: Iterable<Block> = tree.blocks()): Change[] {
  const changes: Change[] = [];
  for (const block of among) for (const one of tree.inline(block)) {
    const target = targetOf(tree.text, one);
    if (!target || !isOld(target.to, target.as)) continue;
    if (target.part && holds(parts, target.part)) changes.push({ ...target.span, insert: target.write(now(target.as)) }, ...renamed(parts, target.part));
    else if (!target.part && parts.whole !== undefined) changes.push({ ...target.span, insert: target.write(now(target.as) + (parts.whole ? "#" + parts.whole : "")) });
  }
  return changes;
}

function changed(text: string, { from, to }: Span, changes: readonly Change[]): string {
  let out = "", at = from;
  for (const one of changes.filter(one => from <= one.from && one.to <= to).sort((a, b) => a.from - b.from || a.to - b.to)) { out += text.slice(at, one.from) + one.insert; at = one.to; }
  return out + text.slice(at, to);
}
/** Whole lines, and one of the two empty lines that would stand together afterwards. */
function linesOf(text: string, { from, to }: Span): Span {
  const start = text.lastIndexOf("\n", from - 1) + 1, next = text.indexOf("\n", Math.max(to - 1, from)), end = next < 0 ? text.length : next + 1;
  const isFirst = !text.slice(0, start).trim(), isParted = isFirst || /\n[ \t>]*\n$/.test(text.slice(0, start)), blank = /^[ \t>]*\n/.exec(text.slice(end));
  return { from: start, to: isParted && blank ? end + blank[0].length : end };
}

/** Removals that touch become one, and what goes to the end of the note takes the empty lines before it along. */
function merged(text: string, removals: readonly Change[]): Change[] {
  const all: Change[] = [];
  for (const one of [...removals].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = all.at(-1);
    if (last && !last.insert && !one.insert && one.from <= last.to) all[all.length - 1] = { ...last, to: Math.max(last.to, one.to) };
    else all.push(one);
  }
  const end = all.at(-1);
  if (end && !end.insert && end.to === text.length) {
    const before = text.slice(all.at(-2)?.to ?? 0, end.from), blank = /\n((?:[ \t]*\n)+)$/.exec(before)?.[1]?.length ?? 0;
    all[all.length - 1] = { ...end, from: end.from - blank };
  }
  return all;
}

/**
 * What blocks need to read the same in another note, and what the old note needs to read the same without them.
 * `leave` is what stands in their place. The spots come from one note, in its order, and don't overlap.
 */
export function carry(source: MarkdownTree, spots: readonly Spot[], target: MarkdownTree, leads: Leads, leave: string | readonly string[] = ""): Carried {
  const { text } = source, spans = spots.map(spot => spanOf(source, spot)), blocks = [...source.blocks()], known = definitionsOf(source), there = definitionsOf(target);
  const moving = blocks.filter(block => within(spans, source.locate(block))), staying = blocks.filter(block => !within(spans, source.locate(block)));
  const wanted = needed(source, moving, known), kept = needed(source, staying.filter(block => !around(source, block)), known);
  const isMoving = (one: Definition) => within(spans, source.locate(one));
  const along = [...wanted].flatMap(key => known.get(key) ?? []).filter(one => !isMoving(one)).sort((a, b) => source.locate(a).from - source.locate(b).from);
  const carried = [...along, ...[...known.values()].filter(isMoving)];

  const labels = new Map<string, string>(), same = new Set<string>(), taken = new Set([...there.keys(), ...carried.map(keyOf)]);
  for (const key of new Set([...wanted, ...carried.map(keyOf)])) {
    const mine = known.get(key), theirs = there.get(key);
    if (!theirs) continue;
    if (mine && saysOf(source, mine) === saysOf(target, theirs)) { same.add(key); continue; }
    const kind = key.slice(0, key.indexOf(":")), label = free(mine?.label ?? key.slice(kind.length + 1), next => taken.has(`${kind}:${fold(next)}`));
    labels.set(key, label); taken.add(`${kind}:${fold(label)}`);
  }

  const headings = new Set<string>(), ids = new Map<string, string>(), edits: Change[] = [];
  for (const block of moving) {
    if (block.kind === "heading") headings.add(heading(block.title));
    for (const mark of source.marks(block)) if (mark.kind === "id" && !ids.has(mark.value)) {
      const now = target.named(mark.value).length ? free(mark.value, next => target.named(next).length > 0 || source.named(next).length > 0) : mark.value;
      ids.set(mark.value, now);
      if (now !== mark.value) edits.push({ from: mark.from, to: mark.to, insert: text.slice(mark.from, mark.to).replace(`^${mark.value}`, `^${now}`) });
    }
  }
  const parts: Parts = { headings, ids };

  let links = 0;
  const travelling = new Set([...moving, ...along.flatMap(one => { const { from, to } = source.locate(one); return [...source.blocks(from, to)]; })]);
  for (const block of travelling) {
    if (isDefinition(block)) {
      const at = source.locate(block).from, label = labels.get(keyOf(block)), head = /^\[\^?[^\]]*\]:[ \t]*/.exec(text.slice(at))?.[0];
      if (label && head) edits.push({ from: at, to: at + head.length, insert: head.replace(/^\[\^?[^\]]*\]/, block.kind === "footnote" ? `[^${label}]` : `[${label}]`) });
      if (block.kind === "linkDefinition" && head && !outside.test(block.address)) {
        const from = at + head.length, isBare = text[from] !== "<", raw = (isBare ? /^\S*/ : /^<[^>]*>/).exec(text.slice(from))![0], address = isBare ? raw : raw.slice(1, -1), cut = address.indexOf("#");
        const path = readable(cut < 0 ? address : address.slice(0, cut)), led = path ? leads.of(path, "address") : null, now = led === "old" ? leads.old("address") : led?.there;
        if (now !== undefined && now !== path) { links++; edits.push({ from, to: from + raw.length, insert: `${isBare ? encodeURI(now) : `<${now}`}${cut < 0 ? "" : address.slice(cut)}${isBare ? "" : ">"}` }); }
      }
    }
    for (const one of source.inline(block)) {
      const key = usedBy(one), label = key ? labels.get(key) : undefined, raw = text.slice(one.from, one.to);
      if (label && one.kind === "footnote") edits.push({ from: one.from, to: one.to, insert: `[^${label}]` });
      if (label && one.kind === "reference") edits.push({ from: one.from, to: one.to, insert: `${raw.replace(/\[[^\[\]]*\]$/, last => last === "[]" || raw === last || raw === `!${last}` ? last === "[]" ? "" : last : "")}[${label}]` });
      const link = targetOf(text, one);
      if (!link) continue;
      const led = link.to ? leads.of(link.to, link.as) : "old";
      if (led === null) continue;
      if (led === "old" && link.part && holds(parts, link.part)) {
        edits.push(...link.to ? [{ ...link.span, insert: "" }] : [], ...renamed(parts, link.part));
        continue;
      }
      const now = led === "old" ? leads.old(link.as) : led.there;
      if (now !== link.to) { links++; edits.push({ ...link.span, insert: link.write(now) }); }
    }
  }

  const dropped = carried.filter(one => isMoving(one) && same.has(keyOf(one)));
  const cut = dropped.map(one => ({ ...linesOf(text, source.locate(one)), insert: "" }));
  const inside = (changes: readonly Change[], span: Span) => changes.filter(one => !cut.some(gone => gone.from <= one.from && one.to <= gone.to) || !within([span], one));
  const pieces = spots.map((spot, index) => {
    const span = spans[index]!, own = cut.flatMap(one => { const from = Math.max(one.from, span.from), to = Math.min(one.to, span.to); return from < to ? [{ from, to, insert: "" }] : []; });
    return undress(changed(text, span, [...inside(edits, span), ...own]), source.prefix(spot.blocks[0])).replace(/^\n+|\s+$/g, "");
  });
  const isTight = (index: number) => { const gap = text.slice(spans[index - 1]!.to, spans[index]!.from); return !gap.replace(/\n/, "").trim() && gap.split("\n").length < 3; };
  const starts: number[] = [];
  const moved = pieces.reduce((all, piece, index) => {
    const before = !all || !piece ? all : all + (isTight(index) ? "\n" : "\n\n");
    starts.push(before.length);
    return before + piece;
  }, "");
  const added = along.filter(one => !same.has(keyOf(one)));
  const definitions = together(added, one => undress(changed(text, source.locate(one), edits), source.prefix(one)).trimEnd());

  const isGone = along.filter(one => !kept.has(keyOf(one))), left = carried.filter(one => isMoving(one) && kept.has(keyOf(one)));
  const isTold = (to: string, as: LinkKind) => !to || leads.of(to, as) === "old";
  const removed = merged(text, [
    ...spots.map((spot, index) => {
      const mark = typeof leave === "string" ? (!index && leave) : leave[index];
      return mark ? { ...spans[index]!, insert: dress(mark, source.prefix(spot.blocks[0])) } : { ...linesOf(text, spans[index]!), insert: "" };
    }),
    ...isGone.map(one => ({ ...linesOf(text, source.locate(one)), insert: "" })),
  ]);
  const told = relead(source, isTold, parts, leads.now, staying.filter(block => !isGone.some(one => within([source.locate(one)], source.locate(block)))));
  const tail = together(left, one => source.source(one).trimEnd()), rest = changed(text, { from: 0, to: text.length }, removed);
  return {
    text: moved, starts, definitions, parts,
    old: [...removed, ...told, ...tail ? [{ from: text.length, to: text.length, insert: `${!rest || rest.endsWith("\n\n") ? "" : rest.endsWith("\n") ? "\n" : "\n\n"}${tail}\n` }] : []].sort((a, b) => a.from - b.from || a.to - b.to),
    footnotes: along.filter(one => one.kind === "footnote").length, links: links + told.filter(one => !one.insert.startsWith("#^")).length,
  };
}
