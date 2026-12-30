import { getMarkdown, noNotes } from "../../../contracts/export.ts";
import { Refusal, type Words } from "../../../kernel/index.ts";
import { folderKey } from "../../../shared/home.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { apply, areSafeChanges, FileText } from "../../../shared/markdown/text.ts";
import type { Span } from "../../../shared/markdown/tree.ts";
import { decodeEntities, findCloseTag, htmlTagAt, URL_ATTRS, type HtmlLimits } from "../../../shared/outgoing/helpers.ts";
import { safePrivateLinkWords } from "../note/flow.ts";
import { isWhole, listTaken, type Cut, type FileRef, type NoteRef, type Outgo, type Outgoing, type Ways } from "../../../shared/outgoing.ts";
import type { Diagram, Join, Slugs, Travel } from "../../../shared/travel.ts";
import { planNames, relativeLink, safeName } from "./names.ts";
import type { BundleFile, MakeBundle } from "./parts.ts";

export interface MarkdownTools {
  readonly outgo: Outgo;
  readonly travel: Travel;
  readonly join: Join;
  readonly slugs: Slugs;
}

export interface MarkdownSource {
  readonly language: "en" | "zh";
  readonly vault: string;
  readonly breaks: boolean;
  shared(path: string): boolean;
  sharedTarget?(path: string): boolean;
  privatePath?(path: string): boolean;
  rootRefusalWords?(path: string): Words | undefined;
  read(path: string): Promise<{ readonly text: string; readonly version: string }>;
  follow(target: string, from: string): string | null;
  asset(path: string): Omit<BundleFile, "to"> | null;
  freeze?(path: string, block: string, info: string, version: string): Promise<string | null>;
  draw?(diagram: Diagram, from: string): Promise<Uint8Array | null>;
  prepare?(path: string, text: string): Promise<string>;
  select?(text: string): readonly Span[];
}

export function noNote(words: Words = getMarkdown.refuses["no-note"]!): never {
  throw new Refusal("no-note", words);
}

function unsafe(): never {
  throw new Refusal("unsafe", getMarkdown.refuses["unsafe"]!);
}

function verified(text: string, out: Outgoing): Outgoing {
  if (text !== out.source || !isWhole(out)) unsafe();
  return out;
}

function selected(text: string, spans: readonly Span[], outgo: Outgo): string {
  const ranges = spans.map(({ from, to }) => ({ from, to, insert: "" })).sort((a, b) => a.from - b.from);
  if (!ranges.length || !areSafeChanges(text, ranges)) throw new Refusal("gone", getMarkdown.refuses["gone"]!);
  const { cuts } = verified(text, outgo(text));
  return ranges.map(({ from, to }) => {
    for (const cut of cuts) {
      if (cut.from < from && from < cut.to) from = cut.to;
      if (cut.from < to && to < cut.to) to = cut.from;
    }
    return text.slice(from, to);
  }).join("\n\n");
}

function excerpt(text: string, ref: NoteRef): string | null {
  if (!ref.block && !ref.heading) return text;
  const tree = parse(text);
  if (ref.block) {
    const blocks = tree.named(ref.block);
    return blocks.length === 1 ? tree.source(blocks[0]!) : null;
  }
  const headings = tree.roots.filter(block => block.kind === "heading" && block.title === ref.heading);
  const heading = headings[0];
  if (headings.length !== 1 || heading?.kind !== "heading") return null;
  const { from, to } = tree.section(heading);
  return text.slice(from, to);
}

interface CheckContext {
  readonly vaultKey: string;
  readonly localKeys: readonly string[];
  readonly planned: ReadonlySet<string>;
}

const URL_ATTRS_WITH_SET = new Set<string>([...URL_ATTRS, "srcset"]);
const LOCAL_SCHEME = /\b(?:file|obsidian|app|vscode(?:-insiders)?|cursor|zotero):/;
const OBSIDIAN_SCHEME = /\bobsidian:/;
const ADDRESS_TOKEN = /[^\s<>"()\]]+/g;
const COLON_SOURCE = /[:&%]/;
const PATH_SOURCE = /[\/\\?&%]/;
const AUTOLINK = /<([a-z][a-z0-9+.-]*:[^<>\s]*)>/gi;
const BARE_LOCAL_PATH = /(?:^|[\s("'=])(?:[a-z]:|\/users|\/home)\//m;
const UNC_PATH = /(?:^|[\s("'=])(?:\\\\|\/\/)[a-z0-9._-]+(?:\\|\/)[^\s\\/"'<>]+/;
const MD_ESCAPE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_\x60{|}~])/g;
const TEXT_CONTROL = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]+/g;
const URL_CONTROL = /[\u0000-\u001f\u007f]+/g;
const WEB_URL = /\b(?:https?|ftps?):\/\/[^\s"'<>)\]}]+/g;

function decodeValue(raw: string, markdown: boolean, control: RegExp): string {
  let current = raw;
  for (let round = 0; round < 5; round++) {
    let next = decodeEntities(current);
    next = next.replace(/(?:%[\da-f]{2})+/gi, word => {
      try { return decodeURIComponent(word); } catch { return word; }
    });
    if (markdown) next = next.replace(MD_ESCAPE, "$1");
    next = next.replace(control, "");
    if (next === current) break;
    current = next;
  }
  return current;
}

function unfold(raw: string, control: RegExp = TEXT_CONTROL, markdown = true): string {
  return decodeValue(raw, markdown, control).replaceAll("\\", "/").normalize("NFC").toLowerCase();
}

function uncUnsafe(raw: string): boolean {
  const clean = decodeValue(raw, false, TEXT_CONTROL).normalize("NFC").toLowerCase().replace(WEB_URL, " ");
  return UNC_PATH.test(clean);
}

function schemeUnsafe(text: string, markdown: boolean): boolean {
  if (!PATH_SOURCE.test(text)) return false;
  for (const token of text.matchAll(ADDRESS_TOKEN)) {
    const raw = token[0]!;
    if (!COLON_SOURCE.test(raw) || !PATH_SOURCE.test(raw)) continue;
    const decoded = unfold(raw, TEXT_CONTROL, markdown).replace(WEB_URL, " ");
    const slash = decoded.lastIndexOf("/");
    if (slash > 0 && LOCAL_SCHEME.test(decoded.slice(0, slash))) return true;
    const query = decoded.lastIndexOf("?");
    if (query > 0 && OBSIDIAN_SCHEME.test(decoded.slice(0, query))) return true;
  }
  return false;
}

function bareUnsafe(text: string, markdown: boolean): boolean {
  if (uncUnsafe(text)) return true;
  const withoutWeb = unfold(text, TEXT_CONTROL, markdown).replace(WEB_URL, " ");
  return BARE_LOCAL_PATH.test(withoutWeb) || schemeUnsafe(text, markdown);
}

function resolveEmitted(from: string, path: string): string | null {
  if (!path || path.startsWith("/")) return null;
  const base = from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!base.length) return null;
      base.pop();
      continue;
    }
    base.push(part);
  }
  return base.join("/");
}

function destinationUnsafe(raw: string, context: CheckContext, from: string): boolean {
  if (uncUnsafe(raw)) return true;
  const dest = unfold(raw, URL_CONTROL).trim();
  if (!dest) return false;
  if (dest.startsWith("//")) return true;
  if (/^(?:https?|ftps?):\/\//.test(dest) || /^(?:mailto|tel|doi):/.test(dest)) return false;
  if (/(?:^|[^a-z0-9+.-])(?:file|obsidian|app|vscode(?:-insiders)?|cursor|zotero):/.test(dest)) return true;
  if (/^(?:[a-z]:\/|\/users\/|\/home\/)/.test(dest) || /(?:^|\/)[a-z]:\//.test(dest)) return true;
  const param = /[?&]vault=([^&#]*)/.exec(dest);
  if (param && context.vaultKey && folderKey(param[1]!) === context.vaultKey) return true;
  if (dest.startsWith("#")) return false;
  const path = dest.split(/[?#]/, 1)[0]!;
  const resolved = resolveEmitted(from, path);
  if (resolved && context.planned.has(folderKey(resolved))) return false;
  const folded = folderKey(dest);
  for (const key of context.localKeys) if (folded.includes(key)) return true;
  if (context.vaultKey && folderKey(path).split("/").includes(context.vaultKey)) return true;
  return false;
}

function contentUnsafe(raw: string, context: CheckContext): boolean {
  if (bareUnsafe(raw, false)) return true;
  const folded = folderKey(unfold(raw).replace(WEB_URL, " "));
  for (const key of context.localKeys) if (folded.includes(key)) return true;
  return false;
}

function htmlUnsafe(text: string, from: number, to: number, skip: readonly Span[], context: CheckContext, output: string): boolean {
  const limits: HtmlLimits = { noDoubleQuote: Infinity, noSingleQuote: Infinity, noCloseTag: new Map() };
  let pos = from;
  while (pos < to) {
    const at = text.indexOf("<", pos);
    if (at < 0 || at >= to) break;
    if (skip.some(span => at >= span.from && at < span.to)) { pos = at + 1; continue; }
    if (text.startsWith("<!--", at)) {
      const close = text.indexOf("-->", at + 4);
      pos = close < 0 || close + 3 > to ? to : close + 3;
      continue;
    }
    const tag = htmlTagAt(text, at, to, limits);
    if (!tag) { pos = at + 1; continue; }
    for (const attr of tag.attrs) {
      if (attr.name === "srcset") {
        for (const part of attr.value.split(",")) {
          const url = part.trim().split(/\s+/)[0];
          if (url && destinationUnsafe(url, context, output)) return true;
        }
      } else if (URL_ATTRS_WITH_SET.has(attr.name) && destinationUnsafe(attr.value, context, output)) return true;
    }
    pos = tag.end;
  }
  return false;
}

function htmlCodeSpans(text: string, from: number, to: number, skip: readonly Span[]): Span[] {
  const limits: HtmlLimits = { noDoubleQuote: Infinity, noSingleQuote: Infinity, noCloseTag: new Map() };
  const spans: Span[] = [];
  let pos = from;
  while (pos < to) {
    const at = text.indexOf("<", pos);
    if (at < 0 || at >= to) break;
    if (skip.some(span => at >= span.from && at < span.to)) { pos = at + 1; continue; }
    if (text.startsWith("<!--", at)) {
      const close = text.indexOf("-->", at + 4);
      pos = close < 0 || close + 3 > to ? to : close + 3;
      continue;
    }
    const tag = htmlTagAt(text, at, to, limits);
    if (!tag) { pos = at + 1; continue; }
    if (!tag.close && !tag.selfClosing && (tag.name === "code" || tag.name === "pre")) {
      const closer = findCloseTag(text, tag.name, tag.end, to, limits);
      if (closer) {
        if (tag.end < closer.start) spans.push({ from: tag.end, to: closer.start });
        pos = closer.end;
        continue;
      }
    }
    pos = tag.end;
  }
  return spans;
}

function mergedSpans(spans: readonly Span[]): Span[] {
  const sorted = spans.filter(span => span.to > span.from).sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: { from: number; to: number }[] = [];
  for (const span of sorted) {
    const last = merged.at(-1);
    if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
    else merged.push({ from: span.from, to: span.to });
  }
  return merged;
}

function checkText(text: string, context: CheckContext, to: string) {
  const tree = parse(text);
  if (tree.properties && contentUnsafe(text.slice(tree.properties.from, tree.properties.to), context)) unsafe();
  const skip: Span[] = [];
  for (const block of tree.blocks()) {
    const loc = tree.locate(block);
    if (block.kind === "code" || block.kind === "formula" || block.kind === "properties") {
      skip.push({ from: loc.from, to: loc.to });
      continue;
    }
    if (block.kind === "linkDefinition") {
      if (destinationUnsafe(block.address, context, to)) unsafe();
      continue;
    }
    if (block.kind === "html") {
      const codeSpans = htmlCodeSpans(text, loc.from, loc.to, []);
      if (htmlUnsafe(text, loc.from, loc.to, codeSpans, context, to)) unsafe();
      skip.push(...codeSpans);
      continue;
    }
    if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading" || block.kind === "callout") {
      const codeSpans: Span[] = [];
      for (const token of tree.inline(block)) {
        if (token.kind === "code" || token.kind === "formula") {
          codeSpans.push(token);
          skip.push(token);
        } else if (token.kind === "link" || token.kind === "address") {
          if (destinationUnsafe(token.address, context, to)) unsafe();
        } else if (token.kind === "wikilink") {
          if (destinationUnsafe(token.target, context, to)) unsafe();
        }
      }
      const htmlSpans = htmlCodeSpans(text, loc.own.from, loc.own.to, codeSpans);
      if (htmlUnsafe(text, loc.own.from, loc.own.to, [...codeSpans, ...htmlSpans], context, to)) unsafe();
      skip.push(...htmlSpans);
    }
  }
  let masked = "", at = 0;
  for (const span of mergedSpans(skip)) {
    if (span.from > at) masked += text.slice(at, span.from);
    masked += " ".repeat(span.to - Math.max(at, span.from));
    at = Math.max(at, span.to);
  }
  if (at < text.length) masked += text.slice(at);
  if (bareUnsafe(masked, true)) unsafe();
  for (const autolink of masked.matchAll(AUTOLINK)) if (destinationUnsafe(autolink[1]!, context, to)) unsafe();
}

function checkPaths(name: string, tos: readonly string[], context: CheckContext) {
  for (const value of [name, ...tos]) {
    if (value.includes("\\") || /^(?:\/|[a-z]:[\\/])/i.test(value)) unsafe();
    if (value.split("/").some(part => part === ".." || part === ".")) unsafe();
    if (/(?:^|[^a-z0-9+.-])(?:file|obsidian|app|vscode):/.test(unfold(value))) unsafe();
  }
  if (context.vaultKey && folderKey(name) === context.vaultKey) unsafe();
}

interface LeftOut {
  readonly private: boolean;
  readonly raw: string;
}

function filterPrivate(out: Outgoing, from: string, resolved: ReadonlyMap<string, string | null>, leftOut: ReadonlyMap<string, LeftOut>): Outgoing {
  const cuts = out.cuts.map((cut): Cut => {
    const ref = cut.ref, rawTarget = ref ? ("target" in ref ? ref.target : ref.note) : "";
    const info = ref ? leftOut.get(from + "\0" + rawTarget) : undefined;
    if (info) {
      const span = out.source.slice(cut.from, cut.to);
      if (/^\s*\[[^\]]*\]:/.test(span)) return { from: cut.from, to: cut.to, kind: cut.kind, does: "out", what: "", insert: "" };
      if (info.private && cut.kind === "vault-link") {
        const words = safePrivateLinkWords(cut.insert, info.raw);
        return { from: cut.from, to: cut.to, kind: cut.kind, does: words ? "changed" : "out", what: "", insert: words };
      }
      if (!info.private && cut.kind === "vault-link") {
        return { from: cut.from, to: cut.to, kind: cut.kind, does: cut.insert ? "changed" : "out", what: "", insert: cut.insert };
      }
      return { from: cut.from, to: cut.to, kind: cut.kind, does: "out", what: "", insert: "" };
    }
    const target = ref && resolved.get(from + "\0" + rawTarget);
    if (!cut.inner) return cut;
    const inner = filterPrivate(cut.inner, target ?? from, resolved, leftOut);
    if (inner.text === cut.inner.text) return { ...cut, inner };
    const previous = cut.inner.text.split("\n"), lines = cut.insert.split("\n");
    const insert = inner.text.split("\n").map((line, i) => {
      const at = Math.min(i, lines.length - 1);
      return lines[at]!.slice(0, lines[at]!.length - previous[at]!.length) + line;
    }).join("\n");
    return { ...cut, inner, insert };
  });
  return verified(out.source, { ...out, cuts, text: apply(out.source, cuts) });
}

export function makeBundle(source: MarkdownSource, tools: MarkdownTools): MakeBundle {
  return async (notes, title, choices, watch) => {
    if (!notes.length) throw new Refusal("no-notes", noNotes);
    const roots = [...new Set(notes.map(note => note.path))];
    const many = choices.several === "separate" && roots.length > 1;
    const vaultKey = folderKey(source.vault);
    const fallback = source.language === "zh" ? "笔记" : "Notes";
    const alternative = source.language === "zh" ? "导出" : "Export";
    const leaf = safeName(title.split(/[\\/]/).at(-1) || "export");
    const chosen = folderKey(leaf) === vaultKey ? (folderKey(fallback) === vaultKey ? alternative : fallback) : title;
    const names = planNames(roots, chosen, many);
    const { signal } = watch;
    const touched = new Set<string>(), missing = new Set<string>(), included = new Set<string>();
    const addresses = new Set<string>(), files = new Map<string, BundleFile>(), cuts: Cut[] = [];
    const texts: { to: string; text: string }[] = [];
    const loaded = new Map<string, Awaited<ReturnType<MarkdownSource["read"]>>>();
    const rootInitial = new Map<string, boolean>(), deps = new Set<string>();
    const targetOk = (path: string) => (source.sharedTarget ?? source.shared)(path);
    const rootOk = (path: string) => rootInitial.get(path) ? source.shared(path) : targetOk(path);
    const guardRoot = (path: string) => {
      if (!rootInitial.has(path)) rootInitial.set(path, source.privatePath?.(path) ?? false);
      if (!rootOk(path)) noNote(source.rootRefusalWords?.(path));
      touched.add(path);
    };
    const guardDep = (path: string) => {
      if (!targetOk(path)) noNote();
      deps.add(path);
      touched.add(path);
    };
    const check = () => {
      signal.throwIfAborted();
      for (const path of rootInitial.keys()) if (!rootOk(path)) noNote(source.rootRefusalWords?.(path));
      for (const path of deps) if (!targetOk(path)) noNote();
    };
    const readRoot = async (path: string) => {
      signal.throwIfAborted();
      guardRoot(path);
      const now = await source.read(path);
      guardRoot(path);
      const note = { text: new FileText(now.text).text, version: now.version };
      loaded.set(path, note);
      return note;
    };
    const read = async (path: string) => {
      signal.throwIfAborted();
      guardDep(path);
      const known = loaded.get(path);
      if (known) return known;
      const now = await source.read(path);
      guardDep(path);
      const note = { text: new FileText(now.text).text, version: now.version };
      loaded.set(path, note);
      return note;
    };
    for (const path of roots) await readRoot(path);
    const parts: { title: string; text: string }[] = [];
    const titles = roots.map(path => path.split("/").at(-1)!.replace(/\.md$/i, ""));
    const headingsOf = (path: string) => parse(loaded.get(path)!.text).roots.flatMap(b => b.kind === "heading" ? [b.title] : []);
    const merged = !many && roots.length > 1;
    const titleSlugs = new Map<string, string>();
    const headingSlugs = new Map<string, { readonly heads: readonly string[]; readonly slugs: readonly string[] }>();
    if (merged) {
      const combined: string[] = [];
      const offsets: { readonly path: string; readonly titleAt: number; readonly start: number; readonly heads: readonly string[] }[] = [];
      for (const [i, rootPath] of roots.entries()) {
        const heads = headingsOf(rootPath);
        const titleAt = combined.length;
        combined.push(titles[i]!);
        const start = combined.length;
        combined.push(...heads);
        offsets.push({ path: rootPath, titleAt, start, heads });
      }
      const allSlugs = tools.slugs(combined);
      for (const entry of offsets) {
        titleSlugs.set(entry.path, allSlugs[entry.titleAt]!);
        headingSlugs.set(entry.path, { heads: entry.heads, slugs: allSlugs.slice(entry.start, entry.start + entry.heads.length) });
      }
    } else {
      const slugs = tools.slugs(titles);
      for (const [i, rootPath] of roots.entries()) {
        titleSlugs.set(rootPath, slugs[i]!);
        const heads = headingsOf(rootPath);
        headingSlugs.set(rootPath, { heads, slugs: tools.slugs(heads) });
      }
    }
    const keep = new Set(choices.properties);
    for (const [index, path] of roots.entries()) {
      const note = loaded.get(path)!, to = names.notes.get(path)!;
      const base = source.select ? selected(note.text, source.select(note.text), tools.outgo) : note.text;
      const text = source.prepare ? await source.prepare(path, base) : base;
      const resolved = new Map<string, string | null>(), leftOut = new Map<string, LeftOut>(), replies = new Map<string, string | null>();
      const tasks = new Map<string, () => Promise<string | null>>();
      const ask = (key: string, job: () => Promise<string | null>) => {
        if (!replies.has(key)) tasks.set(key, job);
        return replies.get(key) ?? null;
      };
      const destination = (from: string, ref: NoteRef | FileRef) => {
        const target = "target" in ref ? ref.target : ref.note, key = from + "\0" + target;
        if (resolved.has(key)) return resolved.get(key)!;
        const found = target ? source.follow(target, from) : from;
        const allowed = !target ? from : found && targetOk(found) ? found : null;
        resolved.set(key, allowed);
        if (!allowed && target) {
          leftOut.set(key, { private: Boolean(found), raw: target });
          if (!found && "target" in ref) missing.add(target.split("/").at(-1)!);
        }
        return allowed;
      };
      const along = (from: string, ref: FileRef) => {
        const target = destination(from, ref);
        if (!target || /\.(?:md|markdown|base|canvas)$/i.test(target)) return null;
        if (!files.has(target)) {
          guardDep(target);
          const asset = source.asset(target);
          if (!asset) { missing.add(target); return null; }
          const file = names.attachment(target, path);
          files.set(target, {
            path: target, to: file, bytes: asset.bytes,
            async read() {
              guardDep(target);
              const bytes = await asset.read();
              guardDep(target);
              if (bytes.length !== asset.bytes) unsafe();
              return bytes;
            },
          });
        }
        return relativeLink(to, files.get(target)!.to);
      };
      const link = (from: string, ref: NoteRef) => {
        const target = destination(from, ref);
        if (!target || !names.notes.has(target) || ref.block) return null;
        const file = target !== path && many ? relativeLink(to, names.notes.get(target)!) : "";
        if (!ref.heading) return file || (target !== path ? "#" + encodeURIComponent(titleSlugs.get(target)!) : null);
        const info = headingSlugs.get(target);
        if (!info) return null;
        let at = info.heads.indexOf(ref.heading);
        if (at < 0 && ref.heading.includes("#")) at = info.heads.indexOf(ref.heading.split("#").at(-1)!.trim());
        return at < 0 ? null : file + "#" + encodeURIComponent(info.slugs[at]!);
      };
      const waysFor = (from: string, parents: readonly string[]): Ways => ({
        ...parents.length === 1 && { keep },
        along: ref => along(from, ref),
        link: ref => link(from, ref),
        embed(ref) {
          const target = destination(from, ref);
          if (!target || choices.includeEmbeds === false || parents.includes(target) || !/\.md$/i.test(target)) return null;
          return ask(JSON.stringify([target, ref.heading, ref.block]), async () => {
            const part = excerpt((await read(target)).text, ref);
            if (part === null) return null;
            included.add(target);
            return source.prepare ? source.prepare(target, part) : part;
          });
        },
        inside(ref) {
          const target = destination(from, ref);
          return target ? waysFor(target, [...parents, target]) : {};
        },
        freeze: (block, info) => source.freeze
          ? ask(JSON.stringify(["block", from, block, info]), () => source.freeze!(from, block, info, loaded.get(from)!.version)) : null,
      });
      const ways = waysFor(path, [path]);
      let result: Outgoing;
      for (;;) {
        signal.throwIfAborted();
        result = verified(text, tools.outgo(text, ways));
        if (!tasks.size) break;
        if (tasks.size + replies.size > 5000) unsafe();
        for (const [key, job] of tasks) replies.set(key, await job());
        tasks.clear();
      }
      const clean = filterPrivate(result, path, resolved, leftOut);
      cuts.push(...clean.cuts);
      for (const address of clean.addresses) addresses.add(address);
      const options = { reader: choices.reader, language: source.language, breaks: source.breaks };
      let travelling = tools.travel(clean.text, options);
      if (source.draw && travelling.diagrams.length) {
        const drawings = new Map<string, string>();
        for (const diagram of travelling.diagrams) {
          signal.throwIfAborted();
          const image = await source.draw(diagram, path);
          if (!image) continue;
          const name = names.attachment("diagram/" + path + "/" + drawings.size + "/Pasted image 1.png", path);
          drawings.set(diagram.source, relativeLink(to, name));
          files.set(name, { to: name, bytes: image.length, read: async () => image });
        }
        travelling = tools.travel(clean.text, { ...options, drawn: diagram => drawings.get(diagram.source) ?? null });
      }
      if (!areSafeChanges(clean.text, travelling.changes) || apply(clean.text, travelling.changes) !== travelling.text) unsafe();
      if (many || roots.length === 1) texts.push({ to, text: travelling.text });
      else parts.push({ title: titles[index]!, text: travelling.text });
      watch.onProgress(index + 1, roots.length);
    }
    if (parts.length) texts.push({ to: names.name + ".md", text: tools.join(parts) });
    check();
    const destinations = new Set([...texts, ...files.values()].map(entry => folderKey(entry.to)));
    const local = [...touched].filter(source => !destinations.has(folderKey(source)));
    const context: CheckContext = {
      vaultKey,
      localKeys: local.filter(path => path.includes("/")).map(folderKey),
      planned: destinations,
    };
    for (const output of texts) checkText(output.text, context, output.to);
    checkPaths(names.name, [...texts.map(t => t.to), ...[...files.values()].map(f => f.to)], context);
    return { name: names.name, texts, files: [...files.values()], notes: [...included], addresses: [...addresses], missing: [...missing], stays: listTaken({ cuts }), private: roots.some(path => source.privatePath?.(path) ?? false), check };
  };
}
