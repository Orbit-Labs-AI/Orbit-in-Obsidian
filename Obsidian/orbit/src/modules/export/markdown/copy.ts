import { noteMoments } from "../../../contracts/docmodel.ts";
import { canExportSource, canIncludeExportTarget, exportPathPrivacy, fileRegister, teamPrivateExportWords, type FileKey } from "../../../contracts/document.ts";
import { copyMarkdown, getMarkdown } from "../../../contracts/export.ts";
import { noteLinks } from "../../../contracts/lifecycle.ts";
import { clipboard } from "../../../contracts/services.ts";
import { files, Refusal, type Context, type Eye, type Item, type Of, type Operation, type Point, type Speaker } from "../../../kernel/index.ts";
import type { ExportHostAdapter } from "../../../platform/export-adapter.ts";
import type { WordHostAdapter } from "../../../platform/word-adapter.ts";
import { localDay } from "../../../shared/day.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { find, nameOf, read, spanOf, type Place } from "../../../shared/markdown/place.ts";
import type { Block } from "../../../shared/markdown/tree.ts";
import { taken } from "../../../shared/outgoing.ts";
import type { Picked } from "../../../ui/host.ts";
import { escapeXml } from "../../../shared/diagram/svg.ts";
import { archive } from "./archive.ts";
import { makeBundle, noNote, type MarkdownSource, type MarkdownTools } from "./bundle.ts";
import type { MakeBundle } from "./parts.ts";

type Live = Operation<{ file: string; at: string; since?: string }, { markdown: string }, unknown>;
export interface MarkdownHost extends Pick<ExportHostAdapter, "getVaultName" | "getVaultConfig" | "markdownPlace">,
  Pick<WordHostAdapter, "drawDiagram"> {
  language(): "zh" | "en";
  picked(): Picked | null;
  readonly stay?: Speaker;
  readonly getBlock?: Live;
  readonly prepare?: (path: string, text: string) => Promise<string>;
}

function html(text: string) {
  const tree = parse(text);
  const draw = (block: Block): string => {
    const children = () => block.children.map(draw).join("");
    const words = () => escapeXml(tree.plainText(block)).replaceAll("\n", "<br>");
    switch (block.kind) {
      case "heading": return `<h${block.level} style="line-height:1.3;margin:1em 0 .45em;font-weight:bold">${escapeXml(block.title)}</h${block.level}>`;
      case "table": return `<table style="border-collapse:collapse;margin:1em 0">${children()}</table>`;
      case "row": {
        const tag = block.header ? "th" : "td";
        return "<tr>" + block.children.map(cell => `<${tag} style="border:1px solid #bbb;padding:5px 10px;text-align:left">${escapeXml(tree.plainText(cell))}</${tag}>`).join("") + "</tr>";
      }
      case "code": return `<pre style="white-space:pre-wrap;font-family:monospace">${escapeXml(tree.source(block))}</pre>`;
      case "list": return block.ordered ? "<ol>" + children() + "</ol>" : "<ul>" + children() + "</ul>";
      case "item": return "<li>" + (children() || words()) + "</li>";
      case "quote": case "callout": return `<blockquote style="border-left:3px solid #aaa;margin:1em 0;padding-left:1em">${children()}</blockquote>`;
      case "rule": return "<hr>";
      case "properties": case "comment": case "linkDefinition": return "";
      default: return `<p style="margin:0 0 .8em">${words()}</p>`;
    }
  };
  return '<div style="font-family:sans-serif;line-height:1.5">' + tree.roots.map(draw).join("") + "</div>";
}

function provider<D, T>(context: Context, point: Point<D, T>) {
  const ready = Promise.withResolvers<void>();
  let first: Item<D, T> | undefined;
  context.defer(context.items(point, items => { first = items[0]; ready.resolve(); }));
  return async () => {
    await ready.promise;
    if (!first) return noNote();
    return first.code ?? first.load();
  };
}

async function liveText(context: Context, op: Live, turn: Speaker, path: string, block: string, info: string, version: string, text: string) {
  const tree = parse(text);
  const candidates = [...tree.blocks()].filter(b => b.kind === "code" && b.info === info && tree.source(b).includes(block));
  if (candidates.length !== 1 || turn.by.agent) return null;
  const input = { file: path, at: nameOf(tree, candidates[0]!), since: version };
  if (!turn.may(op, input).yes) return null;
  const answer = Promise.withResolvers<string | null>();
  turn.signal.throwIfAborted();
  const watch = AbortSignal.any([turn.signal]);
  watch.onabort = () => answer.reject(turn.signal.reason);
  const stop = context.answer(op, input, output => answer.resolve(output.markdown),
    error => error instanceof Refusal ? answer.resolve(null) : answer.reject(error));
  try {
    const body = await answer.promise;
    return body && !body.includes(localDay(context.now())) ? localDay(context.now()) + "\n\n" + body : body;
  } finally {
    stop();
    watch.onabort = null;
  }
}

function gone(): never {
  throw new Refusal("gone", getMarkdown.refuses["gone"]!);
}

export function markdownFor(context: Context, host: MarkdownHost, tools: MarkdownTools) {
  const getRegister = provider(context, fileRegister), getNotes = provider(context, noteMoments);
  async function access(turn: Speaker) {
    const [register, notes] = await Promise.all([getRegister(), getNotes()]);
    const vault = context.use(files, turn), look = context.look(turn);
    const links = context.use(noteLinks, turn);
    const resolve = (file: string) => {
      if (!file.startsWith("file:")) return file;
      const row = register.about(file as FileKey, look);
      return row.is === "here" ? row.path : noNote();
    };
    const scopeOf = (path: string) => exportPathPrivacy(context.workspace, path, register, look);
    const active = () => !context.signal.aborted && !turn.signal.aborted;
    const shared = (path: string) => active() && canExportSource(context.workspace, path, scopeOf(path), look.readPrivate());
    const sharedTarget = (path: string) => active() && canIncludeExportTarget(path, scopeOf(path));
    const privatePath = (path: string) => shared(path) && scopeOf(path) === "private";
    const source: MarkdownSource = {
      vault: host.getVaultName(), language: host.language(),
      breaks: host.getVaultConfig("strictLineBreaks") !== true,
      shared, sharedTarget, privatePath,
      rootRefusalWords: (path: string) => teamPrivateExportWords(context.workspace, path, scopeOf(path), look.readPrivate()),
      follow: (target, from) => links.follow(target, from, () => true)?.path ?? null,
      async read(path) {
        try {
          const current = await notes.read({ file: path }, turn);
          if (current.path !== path) noNote();
          return current;
        } catch (error) {
          if (error instanceof Refusal && ["no-note", "private", "gone", "on-its-way"].includes(error.code)) noNote();
          throw error;
        }
      },
      asset(path) {
        const info = vault.get(path);
        if (!info || info.folder || info.path !== path) return null;
        const check = () => {
          const now = vault.get(path);
          if (!now || now.path !== path || now.changed !== info.changed || now.bytes !== info.bytes) noNote();
        };
        return { bytes: info.bytes, async read() {
          check();
          const content = await vault.bytes(path);
          check();
          return content;
        } };
      },
      ...host.getBlock && { async freeze(path, block, info, version) {
        const now = await source.read(path);
        if (now.version !== version) return null;
        return liveText(context, host.getBlock!, turn, path, block, info, version, now.text);
      } },
      ...host.prepare && { prepare: host.prepare },
      ...host.drawDiagram && { async draw(diagram, path) {
        return (await host.drawDiagram!(diagram.info, diagram.source, path))?.png ?? null;
      } },
    };
    return { source, resolve };
  }

  const bundle: MakeBundle = async (...args) => {
    if (!host.stay) throw new Refusal("off", getMarkdown.refuses["no-note"]!);
    return makeBundle((await access(host.stay)).source, tools)(...args);
  };

  async function one(input: Of<typeof getMarkdown.input>, turn: Speaker, destination: "read" | "clipboard", picked?: Picked | null) {
    const { source, resolve } = await access(turn);
    const path = resolve(input.file);
    if (!/\.md$/i.test(path) || !source.shared(path)) noNote(source.rootRefusalWords?.(path));
    const basename = path.split("/").at(-1)!.slice(0, -3);
    const at = input.at as Place | undefined;
    const select: MarkdownSource["select"] = picked ? text => {
      if (text !== picked.text) gone();
      return picked.spans;
    } : at ? text => {
      const named = read(at);
      if (!named?.first || named.file && resolve(named.file) !== path) gone();
      const tree = parse(text), found = find(tree, at, true);
      if (found.state !== "same") gone();
      return [spanOf(tree, found.at)];
    } : undefined;
    const prepare = makeBundle({ ...source, ...select && { select } }, tools);
    return prepare([{ path, basename, kind: "note", extension: "md" }], basename, {
      reader: input.reader ?? "github", properties: input.properties ?? [], as: "folder", several: "separate",
      includeEmbeds: destination === "read",
    }, { signal: turn.signal, onProgress() {} });
  }

  const operations = {
    getMarkdown(input: Of<typeof getMarkdown.input>, eye: Eye): Promise<Of<typeof getMarkdown.output>> {
      return context.work.run({ signal: eye.signal, lane: "now" }, async turn => {
        if (eye.by.person !== turn.by.person || eye.by.agent?.id !== turn.by.agent?.id) noNote();
        const out = await one(input, turn, "read");
        out.check?.();
        return {
          text: out.texts[0]!.text, notes: out.notes, addresses: out.addresses,
          files: out.files.flatMap(file => file.path ? [{ path: file.path, to: file.to }] : []),
          stays: out.stays.map(({ kind, what }) => ({ kind, says: context.say(taken[kind]), what: turn.by.agent ? [] : what.filter(Boolean) })),
        };
      });
    },
    copyMarkdown: { async run({ path }: Of<typeof copyMarkdown.input>, turn: Speaker): Promise<Of<typeof copyMarkdown.output>> {
      const selection = host.picked(), picked = selection?.path === path ? selection : null;
      const out = await one({ file: path, reader: "plain" }, turn, "clipboard", picked);
      const text = out.texts[0]!.text;
      out.check?.();
      await context.use(clipboard, turn).write({ text, html: html(text) });
      return { copied: picked ? "selection" : "note", left: out.stays.map(line => line.kind) };
    } },
  };
  return { operations, bundle, place: host.markdownPlace?.(archive) };
}
