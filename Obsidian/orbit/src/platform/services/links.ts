import type { EventRef } from "obsidian";
import type { NoteLinks } from "../../contracts/lifecycle.ts";
import type { Clock, Stop } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Span } from "../../shared/markdown/tree.ts";
import { normalizeVaultPath } from "./files.ts";

export interface LinkFileLike {
  readonly path: string;
  readonly extension?: string;
}

export interface LinksAppLike {
  readonly fileManager: { generateMarkdownLink(file: LinkFileLike, from: string): string };
  readonly vault: {
    getFiles(): readonly LinkFileLike[];
    getAbstractFileByPath(path: string): { readonly path: string; readonly extension?: string } | null;
    cachedRead?(file: LinkFileLike): Promise<string>;
    read?(file: LinkFileLike): Promise<string>;
    on(name: "create", callback: (file: LinkFileLike) => void): EventRef;
    on(name: "modify", callback: (file: LinkFileLike) => void): EventRef;
    on(name: "delete", callback: (file: LinkFileLike) => void): EventRef;
    on(name: "rename", callback: (file: LinkFileLike, oldPath: string) => void): EventRef;
    offref(ref: EventRef): void;
  };
  readonly metadataCache: {
    readonly resolvedLinks: Readonly<Record<string, Readonly<Record<string, number>>>>;
    readonly unresolvedLinks?: Readonly<Record<string, Readonly<Record<string, number>>>>;
    getFirstLinkpathDest(linkpath: string, sourcePath: string): LinkFileLike | null;
    on(name: "resolve", callback: (file: LinkFileLike) => void): EventRef;
    on(name: "resolved", callback: () => void): EventRef;
    on(name: "changed", callback: (file: LinkFileLike) => void): EventRef;
    on(name: "deleted", callback: (file: LinkFileLike) => void): EventRef;
    offref(ref: EventRef): void;
  };
  readonly workspace?: {
    readonly layoutReady?: boolean;
    onLayoutReady?(callback: () => void): void;
  };
}

export interface ObsidianLinksController {
  readonly service: NoteLinks;
  ready(): Promise<void>;
  dispose(): void;
}

const EXTERNAL_SCHEME = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const TRACKED_EXT = /\.(?:md|canvas)$/i;
const MD_EXT = /\.md$/i;
const CANVAS_EXT = /\.canvas$/i;
const SKIP_HTML_TAGS = new Set(["code", "pre", "script", "style"]);
const LINK_ATTRS: Readonly<Record<string, readonly string[]>> = {
  img: ["src", "srcset"],
  source: ["src", "srcset"],
  a: ["href"],
  video: ["src", "poster"],
  audio: ["src"],
  embed: ["src"],
  iframe: ["src"],
  object: ["data"],
  track: ["src"],
};

const isWs = (ch: string | undefined): boolean =>
  ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
const isAsciiLetter = (ch: string | undefined): boolean =>
  ch !== undefined && ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z"));
const isTagChar = (ch: string | undefined): boolean =>
  isAsciiLetter(ch) || (ch !== undefined && ((ch >= "0" && ch <= "9") || ch === "-" || ch === ":"));
const isAttrChar = (ch: string | undefined): boolean =>
  ch !== undefined && !isWs(ch) && ch !== "=" && ch !== ">" && ch !== "/" && ch !== '"' && ch !== "'" && ch !== "<";

function normalizeLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

function decodeHtmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&#x27;", "'")
    .replaceAll("&#x2F;", "/");
}

function safeDecode(raw: string): string {
  if (!raw.includes("%")) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function cleanTarget(raw: string): string {
  let s = decodeHtmlEntities(raw).trim();
  if (s.length >= 2 && s.startsWith("<") && s.endsWith(">")) s = s.slice(1, -1).trim();
  if (!s || s.startsWith("#") || EXTERNAL_SCHEME.test(s)) return "";
  return s;
}

function splitSrcset(raw: string): string[] {
  const out: string[] = [];
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && (isWs(raw[i]) || raw[i] === ",")) i++;
    if (i >= len) break;
    const start = i;
    while (i < len && !isWs(raw[i]) && raw[i] !== ",") i++;
    let url = raw.slice(start, i);
    while (url.endsWith(",") && i < len) {
      url = url.slice(0, -1);
      i--;
    }
    const cleaned = cleanTarget(url);
    if (cleaned) out.push(cleaned);
    while (i < len && raw[i] !== ",") i++;
    if (i < len && raw[i] === ",") i++;
  }
  return out;
}

function findClosingTag(text: string, from: number, tagName: string): number {
  const needle = "</" + tagName;
  const lower = text.toLowerCase();
  let pos = from;
  while (pos < text.length) {
    const idx = lower.indexOf(needle, pos);
    if (idx < 0) return text.length;
    let j = idx + needle.length;
    while (j < text.length && isWs(text[j])) j++;
    if (text[j] === ">") return j + 1;
    pos = idx + 2;
  }
  return text.length;
}

export function findHtmlCodeSpans(text: string, baseOffset = 0): Span[] {
  if (!text.includes("<")) return [];
  const spans: Span[] = [];
  const len = text.length;
  let i = 0;
  while (i < len) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (!isAsciiLetter(text[lt + 1])) {
      i = lt + 1;
      continue;
    }
    let j = lt + 2;
    while (j < len && isTagChar(text[j])) j++;
    const tag = text.slice(lt + 1, j).toLowerCase();
    let selfClosing = false;
    let closed = false;
    while (j < len) {
      const ch = text[j];
      if (ch === '"' || ch === "'") {
        const endQuote = text.indexOf(ch, j + 1);
        if (endQuote < 0) {
          j = len;
          break;
        }
        j = endQuote + 1;
        continue;
      }
      if (ch === "/" && text[j + 1] === ">") {
        selfClosing = true;
        closed = true;
        j += 2;
        break;
      }
      if (ch === ">") {
        closed = true;
        j++;
        break;
      }
      j++;
    }
    if (!closed) break;
    if (!selfClosing && (tag === "code" || tag === "pre")) {
      const closeEnd = findClosingTag(text, j, tag);
      spans.push({ from: baseOffset + lt, to: baseOffset + closeEnd });
      i = closeEnd;
      continue;
    }
    i = j;
  }
  return spans;
}

function scanHtmlLinks(text: string, out: Set<string>): void {
  if (!text.includes("<")) return;
  const len = text.length;
  let i = 0;
  while (i < len) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (!isAsciiLetter(text[lt + 1])) {
      i = lt + 1;
      continue;
    }
    let j = lt + 2;
    while (j < len && isTagChar(text[j])) j++;
    const tag = text.slice(lt + 1, j).toLowerCase();
    const wanted = LINK_ATTRS[tag];
    let selfClosing = false;
    let closed = false;
    const found: Array<readonly [string, string]> = [];
    while (j < len) {
      while (j < len && isWs(text[j])) j++;
      if (j >= len) break;
      const ch = text[j];
      if (ch === ">") {
        closed = true;
        j++;
        break;
      }
      if (ch === "/" && text[j + 1] === ">") {
        selfClosing = true;
        closed = true;
        j += 2;
        break;
      }
      if (!isAttrChar(ch)) {
        j++;
        continue;
      }
      const nameStart = j;
      while (j < len && isAttrChar(text[j])) j++;
      const attrName = text.slice(nameStart, j).toLowerCase();
      while (j < len && isWs(text[j])) j++;
      let value = "";
      if (text[j] === "=") {
        j++;
        while (j < len && isWs(text[j])) j++;
        const q = text[j];
        if (q === '"' || q === "'") {
          const close = text.indexOf(q, j + 1);
          if (close < 0) {
            j = len;
            break;
          }
          value = text.slice(j + 1, close);
          j = close + 1;
        } else {
          const valStart = j;
          while (j < len && !isWs(text[j]) && text[j] !== ">" && text[j] !== "<") j++;
          value = text.slice(valStart, j);
        }
      }
      if (wanted && wanted.includes(attrName) && value) found.push([attrName, value]);
    }
    if (!closed) break;
    if (!selfClosing && SKIP_HTML_TAGS.has(tag)) {
      i = findClosingTag(text, j, tag);
      continue;
    }
    for (const [attrName, value] of found) {
      if (attrName === "srcset") {
        for (const item of splitSrcset(value)) out.add(item);
      } else {
        const target = cleanTarget(value);
        if (target) out.add(target);
      }
    }
    i = j;
  }
}

function insideAny(from: number, to: number, spans: readonly Span[]): boolean {
  for (const span of spans) {
    if (from >= span.from && to <= span.to) return true;
  }
  return false;
}

function maskSpans(text: string, baseOffset: number, spans: readonly Span[]): string {
  if (!spans.length) return text;
  const sorted = [...spans].sort((a, b) => a.from - b.from);
  const parts: string[] = [];
  let cursor = 0;
  for (const span of sorted) {
    const start = Math.max(cursor, span.from - baseOffset);
    const end = Math.min(text.length, span.to - baseOffset);
    if (end <= start) continue;
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(" ");
    cursor = end;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.join("");
}

function extractMarkdownLinks(text: string, includeStandard: boolean): string[] {
  const out = new Set<string>();
  const tree = parse(text);
  const defs = new Map<string, string>();
  const blocks = [...tree.blocks()];
  for (const block of blocks) {
    if (block.kind === "linkDefinition") {
      const label = normalizeLabel(block.label);
      if (label && !defs.has(label)) defs.set(label, block.address);
    }
  }
  for (const block of blocks) {
    if (block.kind === "code" || block.kind === "formula" || block.kind === "comment" || block.kind === "properties" || block.kind === "linkDefinition") {
      continue;
    }
    if (block.kind === "html") {
      scanHtmlLinks(tree.source(block), out);
      continue;
    }
    if (block.kind !== "paragraph" && block.kind !== "cell" && block.kind !== "heading" && block.kind !== "callout") {
      continue;
    }
    const loc = tree.locate(block);
    const blockText = text.slice(loc.from, loc.to);
    const inlines = tree.inline(block);
    const ignored: Span[] = [];
    for (const part of inlines) {
      if (part.kind === "code" || part.kind === "formula" || part.kind === "comment") {
        ignored.push({ from: part.from, to: part.to });
      }
    }
    const unmasked = maskSpans(blockText, loc.from, ignored);
    const htmlCode = findHtmlCodeSpans(unmasked, loc.from);
    for (const part of inlines) {
      if (part.kind === "reference") {
        if (insideAny(part.from, part.to, htmlCode)) continue;
        const addr = defs.get(normalizeLabel(part.reference));
        if (addr) {
          const cleaned = cleanTarget(addr);
          if (cleaned) out.add(cleaned);
        }
      } else if (includeStandard && part.kind === "wikilink") {
        if (insideAny(part.from, part.to, htmlCode)) continue;
        const cleaned = cleanTarget(part.target);
        if (cleaned) out.add(cleaned);
      } else if (includeStandard && part.kind === "link") {
        if (insideAny(part.from, part.to, htmlCode)) continue;
        const cleaned = cleanTarget(part.address);
        if (cleaned) out.add(cleaned);
      }
    }
    if (unmasked.includes("<")) scanHtmlLinks(unmasked, out);
  }
  return [...out];
}

export function extractExtraLinks(markdown: string): readonly string[] {
  if (!markdown.includes("[") && !markdown.includes("<")) return [];
  return extractMarkdownLinks(markdown, false);
}

export function extractCanvasLinks(jsonText: string): readonly string[] {
  const parsed: unknown = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Canvas JSON root must be an object");
  }
  const nodes = (parsed as { nodes?: unknown }).nodes;
  if (nodes !== undefined && !Array.isArray(nodes)) {
    throw new Error("Canvas nodes must be an array");
  }
  const out = new Set<string>();
  for (const node of (nodes ?? []) as readonly unknown[]) {
    if (!node || typeof node !== "object") continue;
    const record = node as { type?: unknown; file?: unknown; text?: unknown };
    if (record.type === "file" && typeof record.file === "string") {
      const cleaned = cleanTarget(record.file);
      if (cleaned) out.add(cleaned);
    } else if (record.type === "text" && typeof record.text === "string") {
      for (const target of extractMarkdownLinks(record.text, true)) out.add(target);
    }
  }
  return [...out];
}

function isFileLike(entry: { readonly path: string; readonly extension?: string } | null): entry is LinkFileLike {
  return entry !== null && typeof entry.extension === "string";
}

function resolveRelativePath(fromPath: string, relative: string): string | null {
  const dirParts = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")).split("/") : [];
  const stack = [...dirParts];
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!stack.length) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.length ? stack.join("/") : null;
}

function stripSubpath(raw: string): string {
  const pipe = raw.indexOf("|");
  const noAlias = pipe < 0 ? raw : raw.slice(0, pipe).replace(/\\$/, "");
  const hash = noAlias.indexOf("#");
  return (hash < 0 ? noAlias : noAlias.slice(0, hash)).trim();
}

export function resolveLinkPath(rawLink: string, fromPath: string, app: LinksAppLike): string | null {
  let trimmed = decodeHtmlEntities(rawLink).trim();
  if (trimmed.length >= 2 && trimmed.startsWith("<") && trimmed.endsWith(">")) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || trimmed.startsWith("#") || EXTERNAL_SCHEME.test(trimmed)) return null;
  const base = stripSubpath(trimmed);
  if (!base || EXTERNAL_SCHEME.test(base)) return null;

  const normalizedFrom = normalizeVaultPath(fromPath);
  const existing = (candidate: string): string | null => {
    const clean = normalizeVaultPath(candidate);
    if (!clean || typeof app.vault?.getAbstractFileByPath !== "function") return null;
    const hit = app.vault.getAbstractFileByPath(clean);
    if (isFileLike(hit)) return hit.path;
    if (!/\.[^/.]+$/.test(clean)) {
      const withMd = app.vault.getAbstractFileByPath(clean + ".md");
      if (isFileLike(withMd)) return withMd.path;
    }
    return null;
  };

  const candidates = [safeDecode(base).replaceAll("\\", "/")];
  const rawSlash = base.replaceAll("\\", "/");
  if (rawSlash !== candidates[0]) candidates.push(rawSlash);
  const qIdx = candidates[0]!.indexOf("?");
  if (qIdx > 0) candidates.push(candidates[0]!.slice(0, qIdx));

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.startsWith("./") || candidate.startsWith("../")) {
      const resolved = resolveRelativePath(normalizedFrom, candidate);
      if (resolved) {
        const hit = existing(resolved);
        if (hit) return hit;
      }
      continue;
    }
    if (candidate.startsWith("/")) {
      const hit = existing(candidate.slice(1));
      if (hit) return hit;
      continue;
    }
    const viaMeta = typeof app.metadataCache?.getFirstLinkpathDest === "function"
      ? app.metadataCache.getFirstLinkpathDest(candidate, normalizedFrom)
      : null;
    if (viaMeta) return viaMeta.path;
    const direct = existing(candidate);
    if (direct) return direct;
    const rel = resolveRelativePath(normalizedFrom, candidate);
    if (rel) {
      const hit = existing(rel);
      if (hit) return hit;
    }
  }
  return null;
}

export function createObsidianLinks(options: {
  readonly app: LinksAppLike;
  readonly clock?: Clock;
  readonly signal: AbortSignal;
  hasPlace?(path: string, subpath: string): boolean;
  linkText?(path: string, from: string): string;
}): ObsidianLinksController {
  const { app, signal } = options;
  const listeners = new Set<() => void>();
  const rawExtras = new Map<string, readonly string[]>();
  const unreadable = new Set<string>();
  const dirtyFiles = new Set<string>();
  const fileGen = new Map<string, number>();

  let started = false;
  let available = false;
  let obsidianReady = false;
  let initialScanDone = false;
  let disposed = false;
  let graphDirty = true;
  let forward = new Map<string, readonly string[]>();
  let reverse = new Map<string, readonly string[]>();
  let drainPromise: Promise<void> | null = null;
  let drainTimer: ReturnType<typeof setTimeout> | null = null;
  let drainWake: (() => void) | null = null;
  let notifyScheduled = false;
  const vaultRefs: EventRef[] = [];
  const metaRefs: EventRef[] = [];

  const isComplete = (): boolean =>
    obsidianReady && initialScanDone && dirtyFiles.size === 0 && unreadable.size === 0;

  const notify = (): void => {
    if (disposed || signal.aborted) return;
    if (notifyScheduled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
      notifyScheduled = false;
      if (disposed || signal.aborted) return;
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {}
      }
    });
  };

  const markGraphDirty = (emit = true): void => {
    graphDirty = true;
    if (emit) notify();
  };

  const checkObsidianAlreadyResolved = (): void => {
    if (obsidianReady) return;
    if (app.workspace && app.workspace.layoutReady === false) return;
    const resolved = app.metadataCache.resolvedLinks;
    const mdFiles = app.vault.getFiles().filter(file => MD_EXT.test(file.path));
    if (mdFiles.every(file => Object.prototype.hasOwnProperty.call(resolved, file.path))) {
      obsidianReady = true;
      markGraphDirty();
    }
  };

  const readFileText = async (file: LinkFileLike): Promise<string> => {
    if (typeof app.vault.cachedRead === "function") return await app.vault.cachedRead(file);
    if (typeof app.vault.read === "function") return await app.vault.read(file);
    throw new Error("Vault cannot read file");
  };

  const scanFile = async (path: string, gen: number): Promise<void> => {
    if (disposed || signal.aborted) return;
    const abstract = app.vault.getAbstractFileByPath(path);
    if (!isFileLike(abstract)) {
      if ((fileGen.get(path) ?? 0) === gen) {
        rawExtras.delete(path);
        unreadable.delete(path);
      }
      return;
    }
    try {
      const text = await readFileText(abstract);
      if (disposed || signal.aborted || (fileGen.get(path) ?? 0) !== gen) return;
      const found = CANVAS_EXT.test(path) ? extractCanvasLinks(text) : extractExtraLinks(text);
      unreadable.delete(path);
      if (found.length) rawExtras.set(path, found);
      else rawExtras.delete(path);
    } catch {
      if (disposed || signal.aborted || (fileGen.get(path) ?? 0) !== gen) return;
      unreadable.add(path);
      rawExtras.delete(path);
    }
  };

  const scheduleDrain = (): Promise<void> => {
    if (drainPromise) return drainPromise;
    drainPromise = (async () => {
      try {
        while (!disposed && !signal.aborted && dirtyFiles.size > 0) {
          const turnStart = performance.now();
          let processed = 0;
          while (!disposed && !signal.aborted && dirtyFiles.size > 0) {
            const next = dirtyFiles.values().next().value;
            if (next === undefined) break;
            dirtyFiles.delete(next);
            const gen = (fileGen.get(next) ?? 0) + 1;
            fileGen.set(next, gen);
            await scanFile(next, gen);
            processed++;
            if (processed >= 30 || performance.now() - turnStart >= 8) {
              await new Promise<void>(resolve => {
                drainWake = resolve;
                drainTimer = setTimeout(() => {
                  drainTimer = null;
                  drainWake = null;
                  resolve();
                }, 0);
              });
              break;
            }
          }
          markGraphDirty();
        }
        if (!disposed && !signal.aborted && !initialScanDone) {
          initialScanDone = true;
          checkObsidianAlreadyResolved();
          markGraphDirty();
        }
      } finally {
        drainPromise = null;
        if (!disposed && !signal.aborted && dirtyFiles.size > 0) {
          void scheduleDrain();
        }
      }
    })();
    return drainPromise;
  };

  const queuePath = (path: string): void => {
    if (!TRACKED_EXT.test(path)) return;
    dirtyFiles.add(path);
    void scheduleDrain();
  };

  const ensureGraph = (): void => {
    if (!graphDirty) return;
    graphDirty = false;
    const fwd = new Map<string, Set<string>>();
    const rev = new Map<string, Set<string>>();
    const addEdge = (from: string, to: string): void => {
      let targets = fwd.get(from);
      if (!targets) fwd.set(from, targets = new Set());
      targets.add(to);
      let sources = rev.get(to);
      if (!sources) rev.set(to, sources = new Set());
      sources.add(from);
    };

    const resolved = app.metadataCache.resolvedLinks;
    for (const from of Object.keys(resolved)) {
      const targets = resolved[from];
      if (!targets) continue;
      for (const to of Object.keys(targets)) {
        if ((targets[to] ?? 0) > 0) addEdge(from, to);
      }
    }
    for (const [from, rawTargets] of rawExtras) {
      for (const raw of rawTargets) {
        const dest = resolveLinkPath(raw, from, app);
        if (dest) addEdge(from, dest);
      }
    }

    forward = new Map([...fwd].map(([k, v]) => [k, [...v].sort()]));
    reverse = new Map([...rev].map(([k, v]) => [k, [...v].sort()]));
  };

  const beginInitialScan = (): void => {
    if (disposed || signal.aborted) return;
    for (const file of app.vault.getFiles()) {
      if (TRACKED_EXT.test(file.path)) dirtyFiles.add(file.path);
    }
    checkObsidianAlreadyResolved();
    void scheduleDrain();
  };

  const ensureStarted = (): boolean => {
    if (disposed || signal.aborted) return false;
    if (started) return available;
    started = true;
    const vault = app.vault;
    const meta = app.metadataCache;
    if (
      !vault || typeof vault.on !== "function" || typeof vault.getFiles !== "function"
      || !meta || typeof meta.on !== "function" || !meta.resolvedLinks
    ) {
      return false;
    }
    available = true;
    vaultRefs.push(
      vault.on("create", file => {
        if (TRACKED_EXT.test(file.path)) queuePath(file.path);
        else markGraphDirty();
      }),
      vault.on("modify", file => {
        if (TRACKED_EXT.test(file.path)) queuePath(file.path);
      }),
      vault.on("delete", file => {
        fileGen.set(file.path, (fileGen.get(file.path) ?? 0) + 1);
        dirtyFiles.delete(file.path);
        rawExtras.delete(file.path);
        unreadable.delete(file.path);
        markGraphDirty();
      }),
      vault.on("rename", (file, oldPath) => {
        fileGen.set(oldPath, (fileGen.get(oldPath) ?? 0) + 1);
        dirtyFiles.delete(oldPath);
        const prev = rawExtras.get(oldPath);
        rawExtras.delete(oldPath);
        if (prev) rawExtras.set(file.path, prev);
        if (unreadable.delete(oldPath)) unreadable.add(file.path);
        if (TRACKED_EXT.test(file.path) && !prev) queuePath(file.path);
        markGraphDirty();
      }),
    );
    metaRefs.push(
      meta.on("resolved", () => {
        obsidianReady = true;
        markGraphDirty();
      }),
      meta.on("resolve", () => {
        markGraphDirty();
      }),
      meta.on("changed", () => {
        markGraphDirty();
      }),
      meta.on("deleted", () => {
        markGraphDirty();
      }),
    );
    if (app.workspace?.onLayoutReady) {
      app.workspace.onLayoutReady(() => {
        beginInitialScan();
      });
    } else {
      beginInitialScan();
    }
    return true;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (drainTimer !== null) {
      clearTimeout(drainTimer);
      drainTimer = null;
    }
    if (drainWake) {
      const wake = drainWake;
      drainWake = null;
      wake();
    }
    for (const ref of vaultRefs.splice(0)) app.vault?.offref?.(ref);
    for (const ref of metaRefs.splice(0)) app.metadataCache?.offref?.(ref);
    listeners.clear();
    dirtyFiles.clear();
  };

  signal.addEventListener("abort", dispose, { once: true });

  const service: NoteLinks = {
    get complete() {
      return ensureStarted() && isComplete();
    },
    usedBy(path: string): readonly string[] {
      if (!ensureStarted()) return [];
      ensureGraph();
      return reverse.get(normalizeVaultPath(path)) ?? [];
    },
    uses(path: string): readonly string[] {
      if (!ensureStarted()) return [];
      ensureGraph();
      return forward.get(normalizeVaultPath(path)) ?? [];
    },
    leads(link: string, from: string): string | null {
      return ensureStarted() ? resolveLinkPath(link, from, app) : null;
    },
    follow(link, from, mayRead) {
      if (disposed || signal.aborted) return null;
      const target = link.split("|", 1)[0]!.replace(/\\$/, "").trim(), hash = target.indexOf("#");
      const path = hash === 0 ? normalizeVaultPath(from) : resolveLinkPath(target, from, app);
      if (!path || !mayRead(path)) return null;
      const subpath = hash < 0 ? "" : safeDecode(target.slice(hash));
      return { path, found: !subpath || options.hasPlace?.(path, subpath) === true };
    },
    write(path, from) {
      return disposed || signal.aborted ? path : options.linkText?.(path, from) ?? path;
    },
    markdown(path, from) {
      if (disposed || signal.aborted) return null;
      const file = app.vault.getAbstractFileByPath?.(normalizeVaultPath(path));
      return file && isFileLike(file) ? app.fileManager.generateMarkdownLink(file, normalizeVaultPath(from)) : null;
    },
    watch(changed: () => void): Stop {
      if (!ensureStarted()) return () => {};
      listeners.add(changed);
      return () => {
        listeners.delete(changed);
      };
    },
  };

  return {
    service,
    async ready(): Promise<void> {
      if (!ensureStarted()) return;
      while (drainPromise) await drainPromise;
      await new Promise<void>(resolve => queueMicrotask(resolve));
    },
    dispose,
  };
}
