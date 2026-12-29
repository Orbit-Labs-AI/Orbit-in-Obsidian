import type { FileRegister } from "../../contracts/document.ts";
import type { NoteLinks } from "../../contracts/lifecycle.ts";
import { countedText, reviewLimits, versionOf, type ShownPart } from "../../contracts/review.ts";
import { digest, type FileInfo, type Files, type Look } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { notePrivacy, readVaultFile, type ReadNote } from "./state.ts";

const BYTE_LIMIT = 50_000_000;
const live = /^(?:orbit(?:-[\w-]+)?|dataview(?:js)?|query|tasks|clock)$/i;
const embedded = /!\[|(?:~{3,}|\x60{3,})[ \t]*(?:orbit|dataview|query|tasks|clock)/i;
export const stampOf = (info: FileInfo | undefined) => info && !info.folder ? info.bytes + "/" + info.changed : null;

export interface Shown extends ReadNote {
  readonly textVersion: string;
  readonly parts: readonly ShownPart[];
  readonly unchecked: readonly string[];
  readonly depends: ReadonlyMap<string, string | null>;
}

export const withParts = (version: string, parts: readonly ShownPart[]) =>
  parts.length ? digest(JSON.stringify([version, ...parts.map(one => [one.at, one.version])])) : version;

interface Source {
  readonly from: string;
  readonly name: string;
  readonly target: string | null;
  readonly section: string;
}

function* sources(from: string, raw: string): Iterable<Source> {
  if (!embedded.test(raw)) return;
  const tree = parse(raw);
  for (const block of tree.blocks()) {
    if (block.kind === "code") {
      const name = block.info.trim().split(/\s+/)[0]!;
      if (live.test(name)) yield { from, name, target: null, section: "" };
      continue;
    }
    for (const link of tree.inline(block)) {
      if (!("embed" in link) || !link.embed) continue;
      if (link.kind === "reference") {
        yield { from, name: link.reference || link.label, target: null, section: "" };
        continue;
      }
      const target = link.kind === "wikilink" ? link.target : link.address.split("#")[0]!;
      const section = link.kind === "wikilink" ? link.block ? "^" + link.block : link.heading ?? "" : link.address.slice(target.length + 1);
      yield { from, name: target + (section ? "#" + section : ""), target, section };
    }
  }
}

function passage(text: string, section: string): string | undefined {
  if (!section) return text;
  const tree = parse(text);
  if (section.startsWith("^")) {
    const matches = tree.named(section.slice(1));
    return matches.length === 1 ? tree.source(matches[0]!) : undefined;
  }
  const title = section.trim().normalize("NFC").toLowerCase();
  for (const block of tree.blocks()) if (block.kind === "heading" && block.title.trim().normalize("NFC").toLowerCase() === title) {
    const { from, to } = tree.section(block);
    return text.slice(from, to);
  }
}

function candidates(from: string, target: string, links?: NoteLinks): readonly string[] {
  if (!target) return [from];
  if (/^(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(target)) return [];
  const resolved = links?.leads(target, from);
  if (resolved) return [resolved];
  const dirs = target.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const bit of target.replaceAll("\\", "/").split("/")) {
    if (bit === "..") { if (!dirs.pop()) return []; }
    else if (bit && bit !== ".") dirs.push(bit);
  }
  const paths = new Set([dirs.join("/"), target.replace(/^\/+/, "")]);
  return [...paths].flatMap(path => /\.[^/]+$/.test(path) ? [path] : [path + ".md", path]);
}

type Content = { readonly text: string } | { readonly hash: string };
export type PartCache = Map<string, { readonly stamp: string; readonly pending: Promise<Content | null> }>;

async function read(vault: Files, path: string, eye: Look, register: FileRegister | undefined): Promise<Content | null> {
  if (notePrivacy(path, eye, register) !== "shared") return null;
  try {
    if (/\.md$/i.test(path)) {
      const found = await readVaultFile(path, eye, register, vault);
      return found.is === "ok" && !found.private ? { text: found.note.raw } : null;
    }
    const bytes = await vault.bytes(path);
    const chunks: string[] = [];
    for (let at = 0; at < bytes.length; at += 8192) chunks.push(digest(String.fromCharCode(...bytes.subarray(at, at + 8192))));
    return { hash: digest(chunks.join("")) };
  } catch {
    return null;
  }
}

export async function shownIn(note: ReadNote, eye: Look, register: FileRegister | undefined, vault: Files, links?: NoteLinks, cache: PartCache = new Map()): Promise<Shown> {
  const parts: ShownPart[] = [], unchecked: string[] = [], depends = new Map<string, string | null>();
  const seen = new Set<string>(), ancestors = new Set([note.path + "#"]), readHere = new Set<string>();
  let left = BYTE_LIMIT;
  const visible = (path: string) => notePrivacy(path, eye, register) === "shared";
  const resolve = (source: Source): FileInfo | undefined => {
    if (source.target === null) return;
    for (const path of candidates(source.from, source.target, links)) {
      const info = visible(path) ? vault.get(path) : undefined;
      depends.set(path, stampOf(info));
      if (info && !info.folder && visible(info.path)) return info;
    }
  };
  const visit = async (group: Iterable<Source>): Promise<void> => {
    for (const source of group) {
      const at = source.name.slice(0, reviewLimits.path);
      if (parts.length >= reviewLimits.parts || source.name.length > reviewLimits.path || !at) {
        if (unchecked.length < reviewLimits.parts) unchecked.push(at || "…");
        continue;
      }
      const info = resolve(source);
      let version = "", children: Iterable<Source> | null = null, childKey = "";
      if (info) {
        const { path, bytes } = info;
        const section = source.section.startsWith("^") ? source.section : source.section.trim().normalize("NFC").toLowerCase();
        const key = path + "#" + section;
        if (!ancestors.has(key)) {
          if (seen.has(key)) continue;
          seen.add(key);
          if (readHere.has(path) || bytes <= left) {
            if (!readHere.has(path)) { left -= bytes; readHere.add(path); }
            const stamp = stampOf(info)!, prior = cache.get(path);
            const pending = prior?.stamp === stamp ? prior.pending : read(vault, path, eye, register);
            cache.set(path, { stamp, pending });
            const content = await pending;
            if (content && visible(path) && stampOf(vault.get(path)) === stamp) {
              if ("hash" in content) version = content.hash;
              else {
                const text = passage(content.text, source.section);
                if (text !== undefined) {
                  version = versionOf(text);
                  children = sources(path, countedText(text));
                  childKey = key;
                }
              }
            } else cache.delete(path);
          }
        }
      }
      if (!version && unchecked.length < reviewLimits.parts) unchecked.push(at);
      parts.push({ at, version });
      if (children) {
        ancestors.add(childKey);
        await visit(children);
        ancestors.delete(childKey);
      }
    }
  };
  await visit(sources(note.path, note.raw));
  return { ...note, textVersion: note.version, version: withParts(note.version, parts), parts, unchecked, depends };
}
