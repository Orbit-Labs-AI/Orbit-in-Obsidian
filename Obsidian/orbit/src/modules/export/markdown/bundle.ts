import { getMarkdown, noNotes } from "../../../contracts/export.ts";
import { Refusal } from "../../../kernel/index.ts";
import { folderKey } from "../../../shared/home.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { apply, areSafeChanges, FileText } from "../../../shared/markdown/text.ts";
import type { Span } from "../../../shared/markdown/tree.ts";
import { findCloseTag, htmlTagAt, URL_ATTRS, type HtmlLimits } from "../../../shared/outgoing/helpers.ts";
import { isWhole, listTaken, type Cut, type FileRef, type NoteRef, type Outgo, type Outgoing, type Ways } from "../../../shared/outgoing.ts";
import type { Diagram, Join, Slugs, Travel } from "../../../shared/travel.ts";
import { planNames, relativeLink } from "./names.ts";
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
  read(path: string): Promise<{ readonly text: string; readonly version: string }>;
  follow(target: string, from: string): string | null;
  asset(path: string): Omit<BundleFile, "to"> | null;
  freeze?(path: string, block: string, info: string, version: string): Promise<string | null>;
  draw?(diagram: Diagram, from: string): Promise<Uint8Array | null>;
  prepare?(path: string, text: string): Promise<string>;
  select?(text: string): readonly Span[];
}

export function noNote(): never {
  throw new Refusal("no-note", getMarkdown.refuses["no-note"]!);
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
  readonly vaultFolder: boolean;
  readonly localKeys: readonly string[];
}

const URL_ATTRS_WITH_SET = new Set<string>([...URL_ATTRS, "srcset"]);
const BARE_LOCAL_SCHEME = /\b(?:file|obsidian|app|vscode):\//;
const BARE_LOCAL_PATH = /(?:^|[\s("'=])(?:[a-z]:|\/users|\/home)\//m;

function unfold(raw: string): string {
  let current = raw;
  for (let round = 0; round < 4; round++) {
    const next = current.replace(/(?:%[\da-f]{2})+/gi, word => {
      try { return decodeURIComponent(word); } catch { return word; }
    });
    if (next === current) break;
    current = next;
  }
  return current.replaceAll("\\", "/").normalize("NFC").toLowerCase();
}

function bareUnsafe(text: string): boolean {
  const unfolded = unfold(text);
  return BARE_LOCAL_SCHEME.test(unfolded) || BARE_LOCAL_PATH.test(unfolded);
}

function destinationUnsafe(raw: string, context: CheckContext): boolean {
  const dest = unfold(raw);
  if (!dest) return false;
  if (/^(?:https?|ftps?):\/\//.test(dest) || /^(?:mailto|tel|doi):/.test(dest)) return false;
  if (/(?:^|[^a-z0-9+.-])(?:file|obsidian|app|vscode):/.test(dest)) return true;
  if (/^(?:[a-z]:\/|\/users\/|\/home\/)/.test(dest) || /(?:^|\/)[a-z]:\//.test(dest)) return true;
  const param = /[?&]vault=([^&#]*)/.exec(dest);
  if (param && context.vaultKey && folderKey(param[1]!) === context.vaultKey) return true;
  const folded = folderKey(dest);
  if (context.vaultKey && !context.vaultFolder && folded.split("/").includes(context.vaultKey)) return true;
  for (const key of context.localKeys) if (folded.includes(key)) return true;
  return false;
}

function contentUnsafe(raw: string, context: CheckContext): boolean {
  if (bareUnsafe(raw)) return true;
  const folded = folderKey(unfold(raw));
  for (const key of context.localKeys) if (folded.includes(key)) return true;
  return false;
}

function htmlUnsafe(text: string, from: number, to: number, skip: readonly Span[], context: CheckContext): boolean {
  const limits: HtmlLimits = { noDoubleQuote: Infinity, noSingleQuote: Infinity, noCloseTag: new Map() };
  let pos = from;
  while (pos < to) {
    const at = text.indexOf("<", pos);
    if (at < 0 || at >= to) break;
    if (skip.some(span => at >= span.from && at < span.to)) { pos = at + 1; continue; }
    const tag = htmlTagAt(text, at, to, limits);
    if (!tag) { pos = at + 1; continue; }
    for (const attr of tag.attrs) {
      if (attr.name === "srcset") {
        for (const part of attr.value.split(",")) {
          const url = part.trim().split(/\s+/)[0];
          if (url && destinationUnsafe(url, context)) return true;
        }
      } else if (URL_ATTRS_WITH_SET.has(attr.name) && destinationUnsafe(attr.value, context)) return true;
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
    const tag = htmlTagAt(text, at, to, limits);
    if (!tag) { pos = at + 1; continue; }
    if (!tag.close && (tag.name === "code" || tag.name === "pre")) {
      const closer = findCloseTag(text, tag.name, tag.end, to, limits);
      const end = closer ? closer.start : to;
      if (tag.end < end) spans.push({ from: tag.end, to: end });
      pos = closer ? closer.end : to;
      continue;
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

function checkText(text: string, context: CheckContext) {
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
      if (destinationUnsafe(block.address, context)) unsafe();
      continue;
    }
    if (block.kind === "html") {
      if (htmlUnsafe(text, loc.from, loc.to, [], context)) unsafe();
      skip.push(...htmlCodeSpans(text, loc.from, loc.to, []));
      continue;
    }
    if (block.kind === "paragraph" || block.kind === "cell" || block.kind === "heading" || block.kind === "callout") {
      const codeSpans: Span[] = [];
      for (const token of tree.inline(block)) {
        if (token.kind === "code" || token.kind === "formula") {
          codeSpans.push(token);
          skip.push(token);
        } else if (token.kind === "link" || token.kind === "address") {
          if (destinationUnsafe(token.address, context)) unsafe();
        } else if (token.kind === "wikilink") {
          if (destinationUnsafe(token.target, context)) unsafe();
        }
      }
      if (htmlUnsafe(text, loc.own.from, loc.own.to, codeSpans, context)) unsafe();
      skip.push(...htmlCodeSpans(text, loc.own.from, loc.own.to, codeSpans));
    }
  }
  let masked = "", at = 0;
  for (const span of mergedSpans(skip)) {
    if (span.from > at) masked += text.slice(at, span.from);
    masked += " ".repeat(span.to - Math.max(at, span.from));
    at = Math.max(at, span.to);
  }
  if (at < text.length) masked += text.slice(at);
  if (bareUnsafe(masked)) unsafe();
}

function checkPaths(name: string, tos: readonly string[], context: CheckContext) {
  for (const value of [name, ...tos]) {
    if (value.includes("\\") || /^(?:\/|[a-z]:[\\/])/i.test(value)) unsafe();
    if (value.split("/").some(part => part === ".." || part === ".")) unsafe();
    if (/(?:^|[^a-z0-9+.-])(?:file|obsidian|app|vscode):/.test(unfold(value))) unsafe();
  }
  if (!context.vaultKey) return;
  if (folderKey(name) === context.vaultKey) unsafe();
  if (context.vaultFolder) return;
  for (const to of tos) if (folderKey(to).split("/")[0] === context.vaultKey) unsafe();
}

function filterPrivate(out: Outgoing, from: string, resolved: ReadonlyMap<string, string | null>): Outgoing {
  const cuts = out.cuts.map((cut): Cut => {
    const ref = cut.ref;
    const target = ref && resolved.get(from + "\0" + ("target" in ref ? ref.target : ref.note));
    if (target === null) return { from: cut.from, to: cut.to, kind: cut.kind, does: "out", what: "", insert: "" };
    if (!cut.inner) return cut;
    const inner = filterPrivate(cut.inner, target ?? from, resolved);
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
    const fallback = source.language === "zh" ? "笔记" : "Notes";
    const names = planNames(roots, folderKey(title) === folderKey(source.vault) ? fallback : title, many);
    const { signal } = watch;
    const touched = new Set<string>(), missing = new Set<string>(), included = new Set<string>();
    const addresses = new Set<string>(), files = new Map<string, BundleFile>(), cuts: Cut[] = [];
    const texts: { to: string; text: string }[] = [];
    const loaded = new Map<string, Awaited<ReturnType<MarkdownSource["read"]>>>();
    const guard = (path: string) => {
      if (!source.shared(path)) noNote();
      touched.add(path);
    };
    const check = () => {
      signal.throwIfAborted();
      for (const path of touched) if (!source.shared(path)) noNote();
    };
    const read = async (path: string) => {
      signal.throwIfAborted();
      guard(path);
      const known = loaded.get(path);
      if (known) return known;
      const now = await source.read(path);
      guard(path);
      const note = { text: new FileText(now.text).text, version: now.version };
      loaded.set(path, note);
      return note;
    };
    for (const path of roots) await read(path);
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
      const resolved = new Map<string, string | null>(), replies = new Map<string, string | null>();
      const tasks = new Map<string, () => Promise<string | null>>();
      const ask = (key: string, job: () => Promise<string | null>) => {
        if (!replies.has(key)) tasks.set(key, job);
        return replies.get(key) ?? null;
      };
      const destination = (from: string, ref: NoteRef | FileRef) => {
        const target = "target" in ref ? ref.target : ref.note, key = from + "\0" + target;
        if (resolved.has(key)) return resolved.get(key)!;
        const found = target ? source.follow(target, from) : from;
        const allowed = found && source.shared(found) ? found : null;
        resolved.set(key, allowed);
        if (!found && "target" in ref) missing.add(target.split("/").at(-1)!);
        return allowed;
      };
      const along = (from: string, ref: FileRef) => {
        const target = destination(from, ref);
        if (!target || /\.(?:md|markdown|base|canvas)$/i.test(target)) return null;
        if (!files.has(target)) {
          guard(target);
          const asset = source.asset(target);
          if (!asset) { missing.add(target); return null; }
          const file = names.attachment(target, path);
          files.set(target, {
            path: target, to: file, bytes: asset.bytes,
            async read() {
              guard(target);
              const bytes = await asset.read();
              guard(target);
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
      const clean = filterPrivate(result, path, resolved);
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
    const vaultKey = folderKey(source.vault);
    const context: CheckContext = {
      vaultKey,
      vaultFolder: vaultKey !== "" && roots.some(path => folderKey(path).startsWith(vaultKey + "/")),
      localKeys: local.filter(path => path.includes("/")).map(folderKey),
    };
    for (const output of texts) checkText(output.text, context);
    checkPaths(names.name, [...texts.map(t => t.to), ...[...files.values()].map(f => f.to)], context);
    return { name: names.name, texts, files: [...files.values()], notes: [...included], addresses: [...addresses], missing: [...missing], stays: listTaken({ cuts }), check };
  };
}
