import type { NoteFinding, NoteRepair } from "../../../contracts/lint.ts";
import { createMatchIndex } from "../../../shared/match/index.ts";
import type { MarkdownTree, Span } from "../../../shared/markdown/tree.ts";
import type { Surroundings } from "../parts.ts";

const picture = /\.(?:png|jpe?g|svg|gif|webp|bmp|avif)(?:[?#]|$)/i;
const remote = /^(?:[a-z][a-z\d+.-]*:|\/\/|www\.)/i;
const short = (s: string) => s.slice(0, 170).toWellFormed();

interface Link extends Span {
  readonly target: string;
  readonly embed: boolean;
  readonly wiki: boolean;
  readonly label: string;
  readonly at: number;
}

function* linksIn(tree: MarkdownTree): Iterable<Link> {
  for (const block of tree.blocks()) {
    if (block.kind === "linkDefinition") {
      const { from, to } = tree.locate(block);
      const at = tree.text.indexOf(block.address, from + block.label.length + 2);
      yield { from, to, target: block.address, embed: false, wiki: false, label: block.label, at };
      continue;
    }
    if (block.kind !== "paragraph" && block.kind !== "heading" && block.kind !== "cell" && block.kind !== "callout") continue;
    if (!tree.source(block).includes("[")) continue;
    for (const part of tree.inline(block)) {
      const { from, to } = part;
      if (part.kind === "wikilink") {
        const first = from + (part.embed ? 3 : 2), raw = tree.text.slice(first, to - 2);
        const target = raw.split("|", 1)[0]!.replace(/\\$/, "").trim();
        yield { from, to, target, at: first + raw.indexOf(target), label: part.alias ?? "", embed: part.embed, wiki: true };
      } else if (part.kind === "link") {
        const at = tree.text.indexOf(part.address, from + part.label.length + 3 + Number(part.embed));
        yield { from, to, target: part.address, embed: part.embed, wiki: false, label: part.label, at };
      }
    }
  }
}

function places(names: readonly string[]) {
  const all = [...new Set(names)], index = createMatchIndex(all.map(name => ({ id: name, name })));
  return (wanted: string) => {
    if (all.includes(wanted)) return [wanted];
    const found = new Set<string>();
    for (const query of [wanted, ...(wanted.length > 3 ? [wanted.slice(0, -1), wanted.slice(1)] : [])]) {
      for (const hit of index.search(query, { limit: 3 })) {
        if (hit.id.startsWith("^") === wanted.startsWith("^")) found.add(hit.id);
        if (found.size === 3) return [...found];
      }
    }
    return [...found];
  };
}

function localPlaces(tree: MarkdownTree): string[] {
  const names: string[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "heading") names.push(block.title);
    for (const mark of tree.marks(block)) if (mark.kind === "id") names.push("^" + mark.value);
  }
  return names;
}

function decoded(target: string): string {
  if (!target.includes("%")) return target;
  try { return decodeURIComponent(target); }
  catch (error) { if (error instanceof URIError) return target; throw error; }
}

interface Destination { readonly missing: boolean; readonly names: readonly string[] }

export async function links(tree: MarkdownTree, path: string, around: Surroundings): Promise<NoteFinding[]> {
  if (!tree.text.includes("[")) return [];
  const findings: NoteFinding[] = [];
  const checked = new Map<string, Destination | null>();
  const byNote = new Map<string, ReturnType<typeof places>>();

  async function follow(target: string): Promise<Destination | null> {
    const hash = target.indexOf("#"), name = hash < 0 ? target : target.slice(0, hash), part = hash < 0 ? "" : target.slice(hash + 1);
    const local = !name && !!part;
    const hit = local ? { path, found: false } : around.follow(target, path);
    if (hit?.found) return null;
    if (!hit) {
      const candidates = [...new Set(around.near(name, path))].slice(0, 3);
      return { missing: true, names: candidates.map(file => around.write(file, path) + (part ? "#" + part : "")) };
    }
    if (!byNote.has(hit.path)) byNote.set(hit.path, places(local || hit.path === path ? localPlaces(tree) : await around.places(hit.path)));
    const best = byNote.get(hit.path)!(part);
    if (local && best.includes(part)) return null;
    const file = local ? "" : around.write(hit.path, path);
    return { missing: false, names: best.map(near => file + "#" + near) };
  }

  for (const link of linksIn(tree)) {
    const { target, label, embed, wiki, from, to, at } = link;
    if (embed && (picture.test(target) || (!wiki && !label)) && (!label.trim() || (wiki && /^\d+(?:x\d+)?$/i.test(label.trim())))) {
      const caret = wiki ? to - 2 : from + 2;
      findings.push({ rule: "lint.picture-words", from: caret, to: caret, level: "hint",
        says: { en: `Describe the picture “${short(target)}” for readers who cannot see it.`, zh: `请给图片“${short(target)}”写一段说明，方便看不到图片的读者。` } });
    }
    const address = wiki ? target : decoded(target);
    if (remote.test(address)) {
      if (address.startsWith("//") || /^www\./i.test(address) || (/^(?:https?|mailto|obsidian|ftp):/i.test(address) && URL.canParse(address))) continue;
      findings.push({ rule: embed ? "lint.dead-embed" : "lint.dead-link", from, to,
        says: { en: `“${short(address)}” is not a usable address.`, zh: `“${short(address)}”不是可用的地址。` } });
      continue;
    }
    if (!checked.has(address)) checked.set(address, await follow(address));
    const result = checked.get(address);
    if (!result) continue;
    const hint = !embed && result.missing && !result.names.length && wiki && !/\.[^/]+$/.test(address);
    const name = short(address);
    const repairs: NoteRepair[] = [];
    for (const proposed of result.names) {
      if (!proposed || proposed === target || at < from || at + target.length > to || /[\r\n]/.test(proposed)) continue;
      const insert = wiki ? proposed : encodeURI(proposed.toWellFormed()).replaceAll("(", "%28").replaceAll(")", "%29");
      repairs.push({ says: { en: `Link to “${short(proposed)}”`, zh: `改为指向“${short(proposed)}”` }, changes: [{ from: at, to: at + target.length, insert }] });
    }
    const says = !result.missing ? { en: `No heading or block matches “${name}”.`, zh: `找不到“${name}”指向的小标题或块。` }
      : embed ? { en: `There is no file to embed at “${name}”.`, zh: `找不到要嵌入的文件“${name}”。` }
      : { en: `There is no note or file called “${name}”.`, zh: `没有叫“${name}”的笔记或文件。` };
    findings.push({ rule: embed ? "lint.dead-embed" : hint ? "lint.no-note" : "lint.dead-link", from, to,
      level: hint ? "hint" : "wrong", says, ...(repairs.length && { repairs }) });
  }
  return findings;
}
