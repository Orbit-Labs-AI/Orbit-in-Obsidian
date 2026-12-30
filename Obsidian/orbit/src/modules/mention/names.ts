import { BEFORE_NAME, CJK, mentionLink, placeLink, MORE_OF_NAME, sameAddress, type Address, type Name, type Reference, type Span, type Target, type Unclear, type UnclearWhy as Why } from "../../contracts/mention.ts";
import { itemLink } from "../../contracts/detail.ts";
import { linkAddress, readLink } from "../../contracts/links.ts";
import { Refusal, type Key } from "../../kernel/index.ts";
import { isOpaqueId } from "../../shared/author.ts";
import { diffHunks } from "../../shared/hunks.ts";
import { parse, reparse } from "../../shared/markdown/parser.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";

export interface Listed {
  readonly address: Address;
  readonly names: readonly string[];
  readonly was?: readonly string[];
}

export const fold = (name: string): string => name.trim().normalize("NFKC").toLowerCase();
export const EVERYONE = ["all", "everyone", "所有人"];
const HAS_CJK = new RegExp(CJK, "u");
const LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;

export class Names {
  readonly known: readonly Listed[];
  readonly team: boolean;
  readonly here: { readonly vault: string; readonly person: string } | undefined;
  readonly longest: number;
  readonly #by = new Map<string, Listed[]>();
  constructor(known: readonly Listed[], team: boolean, here?: Names["here"]) {
    this.here = here;
    this.known = known;
    this.team = team;
    for (const one of known) for (const key of new Set(one.names.map(fold))) this.#by.set(key, [...(this.#by.get(key) ?? []), one]);
    this.longest = Math.max(3, ...known.flatMap(({ names }) => names.map(name => Math.max(name.length, fold(name).length))));
  }
  all(name: string): readonly Address[] {
    const key = fold(name);
    if (EVERYONE.includes(key)) return this.team ? [{ to: "everyone" }] : [];
    const all = this.#by.get(key) ?? [], who = all.filter(({ address }) => address.to !== "agent");
    return (who.length ? who : all).map(({ address }) => address);
  }
  agentsOf(person: string, agent: string): readonly Address[] {
    const owners = this.all(person), key = fold(agent);
    return this.known.filter(({ address, names }) => address.to === "agent" && owners.some(owner => owner.to === "person" && owner.person === address.person) && names.some(name => fold(name) === key)).map(({ address }) => address);
  }
  byId(address: Address): Address | null {
    if (address.to === "everyone") return this.team ? address : null;
    if (!this.team && address.to !== "agent") return null;
    const person = "person" in address ? this.known.find(({ address: one, was }) => one.to === "person" && was?.includes(address.person))?.address : undefined;
    const now = person?.to === "person" && "person" in address ? { ...address, person: person.person } : address;
    return this.known.find(({ address: one }) => sameAddress(one, now))?.address ?? null;
  }
}

export interface Found { readonly names: readonly Name[]; readonly unclear: readonly Unclear[] }

const AT = new RegExp(String.raw`(?<=${BEFORE_NAME})@(?:\{([^{}\r\n]+)\}|([\p{L}\p{N}_-]+)(?!${MORE_OF_NAME}))`, "gu");
const LATIN_THEN_CJK = new RegExp(`^([A-Za-z0-9_-]+)(?=${CJK})`, "u");

interface Beginning { readonly could: readonly Address[]; readonly length: number }
type Saved = ReadonlyMap<string, readonly Address[]>;
function beginning(token: string, names: Names, saved?: Saved): Beginning | null {
  const latin = LATIN_THEN_CJK.exec(token)?.[1];
  if (latin) { const could = saved?.get("@" + latin) ?? names.all(latin); if (could.length || (names.team && LOGIN.test(latin.toLowerCase()))) return { could, length: latin.length }; }
  if (!HAS_CJK.test(token)) return null;
  for (let length = Math.min(token.length - 1, saved?.size ? Math.max(200, names.longest) : names.longest); length > 0; length--) {
    const start = token.slice(0, length), could = HAS_CJK.test(start) ? saved?.get("@" + start) ?? names.all(start) : [];
    if (could.length) return { could, length };
  }
  return null;
}

export function namesIn(text: string, literal: readonly Span[], names: Names, saved?: Saved): Found {
  const found: Name[] = [], unclear: Unclear[] = [], add = (from: number, to: number, could: readonly Address[]): void => {
    if (could.length === 1) found.push({ from, to, target: could[0]! });
    else unclear.push({ from, to, words: text.slice(from, to), why: could.length ? "several" : "unknown", could });
  };
  AT.lastIndex = 0;
  for (let hit: RegExpExecArray | null; (hit = AT.exec(text)); ) {
    const from = hit.index, to = from + hit[0].length, braced = hit[1], token = braced ?? hit[2]!;
    if (literal.some(span => span.from < to && from < span.to)) continue;
    const pair = braced?.split("@"), could = saved?.get(hit[0]) ?? (pair && pair.length > 1 ? (pair.length === 2 ? names.agentsOf(pair[0]!, pair[1]!) : []) : names.all(token));
    if (could.length) { add(from, to, could); continue; }
    const start = braced === undefined ? beginning(token, names, saved) : null;
    if (start) { add(from, from + 1 + start.length, start.could); AT.lastIndex = from + 1 + start.length; }
    else if (names.team && (pair?.length === 2 ? names.all(pair[0]!).length > 0 : LOGIN.test(fold(token)))) add(from, to, []);
  }
  return { names: found, unclear };
}

export type Standing = "here" | "gone" | "coming" | "unknown";
export interface Look {
  place(link: string): { readonly place: string; readonly is: Standing } | null;
  is(thing: Exclude<Reference, { to: "place" }>): Standing;
}
const LINK = /^obsidian:\/\/orbit\?(person|agent|group|task|decision|project|thread|comment|message|review|issue|file|block|tool)=([^&]*)$/;
function decoded(text: string): string | null { try { return decodeURIComponent(text); } catch (error) { if (error instanceof URIError) return null; throw error; } }

export function linked(link: string, names: Names, look: Look): Target | Why | null {
  const current = readLink(mentionLink, link);
  if (current) return names.byId(current.target) ?? (names.team ? "unknown" : null);
  const item = readLink(itemLink, link);
  if (item) {
    const target = { to: "item" as const, item: item.item }, is = look.is(target);
    return is === "here" ? target : is;
  }
  const place = readLink(placeLink, link);
  const hit = place ? [link, "block", encodeURIComponent(place.block)] : LINK.exec(link);
  if (!hit) return null;
  const [, kind, raw] = hit, id = decoded(raw!);
  if (!id) return "broken";
  const who = (address: Address): Target | "unknown" | null => names.byId(address) ?? (names.team ? "unknown" : null);
  const thing = (target: Exclude<Reference, { to: "place" }>): Target | Why => { const is = look.is(target); return is === "here" ? target : is; };
  switch (kind) {
    case "person": return who({ to: "person", person: id });
    case "group": return who({ to: "group", group: id });
    case "agent": { const at = id.lastIndexOf("/"); return at < 1 || at === id.length - 1 ? "broken" : who({ to: "agent", person: id.slice(0, at), agent: id.slice(at + 1) }); }
    case "tool": return thing({ to: "tool", tool: id });
    case "file": return /^file:\w+$/.test(id) ? thing({ to: "file", file: id as Key<"file"> }) : "broken";
    case "block": { const found = look.place(link); return !found ? "broken" : found.is === "here" ? { to: "place", place: found.place } : found.is; }
    default: return /^[\w-]+$/.test(id) ? thing({ to: "item", item: `${kind!}:${id}` }) : "broken";
  }
}

export interface Read extends Name { readonly block: Block; readonly quoted: boolean }

const leaf = (block: Block): boolean => !block.children.length;
export function fieldTree(): (text: string) => MarkdownTree {
  let last: MarkdownTree | undefined;
  return text => {
    if (last?.text === text) return last;
    last = last ? reparse(last, diffHunks(last.text, text)) : parse(text);
    return last;
  };
}

export const nowhere: Look = { place: () => null, is: () => "unknown" };

export function read(tree: MarkdownTree, names: Names, look: Look, saved?: Saved, ranges?: readonly Span[]) {
  return scan(tree, names, look, block => [tree.locate(block).own], saved, ranges);
}

function scan(tree: MarkdownTree, names: Names, look: Look, spans: (block: Block) => readonly Span[], saved?: Saved, ranges?: readonly Span[]): { readonly names: readonly Read[]; readonly unclear: readonly Unclear[] } {
  const found: Read[] = [], unclear: Unclear[] = [];
  const seen = new Set<Block>();
  const visit = (index: number): void => {
    const block = tree.blockAt(index);
    if (!block || seen.has(block)) return;
    seen.add(block);
    let quoted = false;
    for (let parent = tree.locate(block).parent; parent; parent = tree.locate(parent).parent) {
      if (parent.kind === "quote") quoted = true;
    }
    if (block.kind === "properties" || block.kind === "code" || block.kind === "formula" || block.kind === "comment") return;
    if (leaf(block) || block.kind === "heading" || block.kind === "callout") {
      const parts = tree.inline(block), links = parts.filter(part => part.kind === "link");
      const literal = [...tree.literals(block), ...links, ...parts.filter(part => part.kind === "wikilink" || part.kind === "reference" || part.kind === "address")];
      for (const { from, to } of spans(block)) {
        const text = tree.text.slice(from, to);
        if (!text.includes("@")) continue;
        const here = namesIn(text, literal.map(span => ({ from: span.from - from, to: span.to - from })), names, saved);
        for (const name of here.names) found.push({ ...name, from: name.from + from, to: name.to + from, block, quoted });
        for (const one of here.unclear) unclear.push({ ...one, from: one.from + from, to: one.to + from });
      }
      for (const link of links) {
        const target = link.kind === "link" && !link.embed ? linked(link.address, names, look) : null, { from, to } = link;
        if (typeof target === "string") unclear.push({ from, to, words: tree.text.slice(from, to), why: target, could: [] });
        else if (target) found.push({ from, to, target, block, quoted });
      }
    }
  };
  if (ranges) {
    for (const range of ranges) {
      const slice = tree.text.slice(range.from, range.to);
      for (const match of slice.matchAll(/@|obsidian:\/\/orbit\?/g)) visit(range.from + match.index!);
    }
  } else {
    for (const match of tree.text.matchAll(/@|obsidian:\/\/orbit\?/g)) visit(match.index!);
  }
  return { names: found.sort((a, b) => a.from - b.from), unclear: unclear.sort((a, b) => a.from - b.from) };
}

export function touched(tree: MarkdownTree, spans: readonly Span[]): readonly Span[] {
  const length = tree.text.length, ranges: Span[] = [];
  if (!length) return ranges;
  for (const span of spans) {
    const from = Math.max(0, Math.min(span.from, length)), to = Math.max(from, Math.min(span.to, length));
    for (const at of [from - 1, from, to - 1, to]) {
      if (at < 0 || at >= length) continue;
      const block = tree.blockAt(at);
      if (!block) continue;
      const { from: start, to: end } = tree.locate(block);
      ranges.push({ from: start, to: end });
    }
  }
  const merged: { from: number; to: number }[] = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else merged.push({ from: range.from, to: range.to });
  }
  return merged;
}

const MARKUP = /[\\`$%<>[\]*~=#^|]|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])|(?<=www)\.|:(?=\/\/)|(?<=mailto):/giu;

export const isAddress = (one: Target): one is Address => one.to === "agent" || one.to === "person" || one.to === "group" || one.to === "everyone";

export function display(names: Names, target: Address, everyone: string): string | null {
  if (target.to === "everyone") return names.team ? everyone : null;
  const name = (who: Address) => names.known.find(one => sameAddress(one.address, who))?.names.find(value => !isOpaqueId(value));
  const label = name(target);
  if (!label || !names.byId(target)) return null;
  if (target.to !== "agent" || !names.team) return label;
  const owner = name({ to: "person", person: target.person });
  return owner && !label.startsWith(owner + "/") ? owner + "/" + label : label;
}

export function withDisplayNames(text: string, names: Names, everyone: string): string {
  const tree = parse(text);
  let out = "", start = 0;
  for (const { from, to, target } of scan(tree, names, nowhere, block => tree.shown(block)).names) {
    const label = isAddress(target) && display(names, target, everyone);
    if (!label) continue;
    out += text.slice(start, from) + "@" + label.replace(MARKUP, "\\$&");
    start = to;
  }
  return out + text.slice(start);
}

export function written(target: Address, names: Names, everyone = "所有人"): string {
  if (target.to === "everyone") return `@${everyone}`;
  const mine = names.known.find(({ address }) => sameAddress(address, target)), own = mine?.names ?? [];
  const plain = (name: string): string => (/^[\p{L}\p{N}_-]+$/u.test(name) ? `@${name}` : `@{${name}}`);
  const owners = target.to === "agent" ? names.known.find(({ address }) => address.to === "person" && address.person === target.person)?.names ?? [] : [];
  const id = target.to === "agent" ? String(target.agent) : "", spelled = own.find(name => fold(name) === fold(id) && !isOpaqueId(name)) ?? own[0] ?? "";
  const tries = target.to === "agent" ? (names.team && owners.length ? owners.map(owner => `@{${owner}@${spelled}}`) : [plain(spelled)]) : own.map(plain);
  const good = tries.find(text => { if (text.search(MARKUP) >= 0) return false; const { names: back } = namesIn(`${text} `, [], names); return back.length === 1 && back[0]!.to === text.length && sameAddress(back[0]!.target as Address, target); });
  if (good) return good;
  return linkOf(target, names);
}
export function linkOf(target: Exclude<Address, { to: "everyone" }>, names: Names): string {
  const first = (address: Address): string | undefined => names.known.find(one => sameAddress(one.address, address))?.names[0];
  const owner = target.to === "agent" && names.team ? first({ to: "person", person: target.person }) : undefined;
  const label = `@${owner ? owner + "@" : ""}${first(target) ?? "?"}`.replace(MARKUP, "\\$&");
  const here = names.here;
  if (here?.vault && target.to !== "group" && target.person === here.person && names.byId(target)) {
    try {
      const link = linkAddress(mentionLink, { target }, here.vault).replaceAll("(", "%28").replaceAll(")", "%29");
      return `[${label}](${link})`;
    } catch (error) {
      if (!(error instanceof Refusal && error.code === "invalid") && !(error instanceof URIError)) throw error;
    }
  }
  return label.replaceAll("@", "\\@");
}
