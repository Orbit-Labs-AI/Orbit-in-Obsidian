import { getMarkdown, noNotes } from "../../../contracts/export.ts";
import { Refusal } from "../../../kernel/index.ts";
import { folderKey } from "../../../shared/home.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { apply, areSafeChanges, FileText } from "../../../shared/markdown/text.ts";
import type { Span } from "../../../shared/markdown/tree.ts";
import { isWhole, listTaken, type Cut, type FileRef, type NoteRef, type Outgo, type Outgoing } from "../../../shared/outgoing.ts";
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
  select?(text: string): readonly Span[];
}

export function noNote(): never {
  throw new Refusal("no-note", getMarkdown.refuses["no-note"]!);
}

function unsafe(): never {
  throw new Refusal("unsafe", { zh: "无法确认导出内容可以分享，已停止导出。", en: "Orbit could not verify what would leave the vault. Nothing was exported." });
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

function checkText(text: string, vault: string, paths: Iterable<string>) {
  const unfolded = text.replace(/(?:%[\da-f]{2})+/gi, word => {
    try { return decodeURIComponent(word); } catch { return word; }
  }).replaceAll("\\", "/").normalize("NFC").toLowerCase();
  if (/\b(?:file|obsidian|app|vscode):\/|(?:^|[\s("'=])(?:[a-z]:|\/users|\/home)\//im.test(unfolded)) unsafe();
  if (vault && unfolded.includes(vault.normalize("NFC").toLowerCase())) unsafe();
  for (const path of paths) if (path.includes("/") && unfolded.includes(folderKey(path))) unsafe();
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
    const sections = tools.slugs(titles);
    const keep = new Set(choices.properties);
    for (const [index, path] of roots.entries()) {
      const note = loaded.get(path)!, to = names.notes.get(path)!;
      const text = source.select ? selected(note.text, source.select(note.text), tools.outgo) : note.text;
      const blocked = new Set<string>(), replies = new Map<string, string | null>();
      const tasks = new Map<string, () => Promise<string | null>>();
      const ask = (key: string, job: () => Promise<string | null>) => {
        if (!replies.has(key)) tasks.set(key, job);
        return replies.get(key) ?? null;
      };
      const destination = (ref: NoteRef | FileRef) => {
        const target = "target" in ref ? ref.target : ref.note;
        const resolved = target ? source.follow(target, path) : path;
        if (!resolved || !source.shared(resolved)) {
          blocked.add(target);
          if (!resolved && "target" in ref) missing.add(target.split("/").at(-1)!);
          return null;
        }
        return resolved;
      };
      const along = (ref: FileRef) => {
        const target = destination(ref);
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
      const link = (ref: NoteRef) => {
        const target = destination(ref);
        if (!target || !names.notes.has(target) || ref.block) return null;
        const file = target !== path && many ? relativeLink(to, names.notes.get(target)!) : "";
        if (!ref.heading) return file || (target !== path ? "#" + sections[roots.indexOf(target)] : null);
        const heads = parse(loaded.get(target)!.text).roots.flatMap(b => b.kind === "heading" ? [b.title] : []);
        const at = heads.indexOf(ref.heading);
        return at < 0 ? null : file + "#" + encodeURIComponent(tools.slugs(heads)[at]!);
      };
      const embed = (ref: NoteRef) => {
        const target = destination(ref);
        if (!target || target === path || !/\.md$/i.test(target)) return null;
        return ask(JSON.stringify([target, ref.heading, ref.block]), async () => {
          const part = excerpt((await read(target)).text, ref);
          if (part !== null) included.add(target);
          return part;
        });
      };
      const freeze = (block: string, info: string) => source.freeze
        ? ask(JSON.stringify([block, info]), () => source.freeze!(path, block, info, note.version)) : null;
      let result: Outgoing;
      for (;;) {
        signal.throwIfAborted();
        result = verified(text, tools.outgo(text, { along, embed, link, freeze, keep }));
        if (!tasks.size) break;
        if (tasks.size + replies.size > 5000) unsafe();
        for (const [key, job] of tasks) replies.set(key, await job());
        tasks.clear();
      }
      const changes = result.cuts.map((cut): Cut => {
        if (cut.inner) return cut;
        const ref = cut.ref;
        if (!ref || !blocked.has("target" in ref ? ref.target : ref.note)) return cut;
        return { from: cut.from, to: cut.to, kind: cut.kind, does: "out", what: "", insert: "" };
      });
      const clean = verified(text, { ...result, cuts: changes, text: apply(text, changes) });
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
    for (const output of texts) checkText(output.text, source.vault, touched);
    checkText([names.name, ...texts.map(t => t.to), ...[...files.values()].map(f => f.to)].join("\n"), source.vault, []);
    return { name: names.name, texts, files: [...files.values()], notes: [...included], addresses: [...addresses], missing: [...missing], stays: listTaken({ cuts }), check };
  };
}
