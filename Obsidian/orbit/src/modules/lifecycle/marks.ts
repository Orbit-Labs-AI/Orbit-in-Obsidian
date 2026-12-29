import { registeredFiles, type FileRegister } from "../../contracts/document.ts";
import type { NoteMark, NoteMarkHost, NoteMarksCode, NoteSpan } from "../../contracts/editor.ts";
import { archiveFolder, archiveOf, inArchive, moves, noteLinks, outcomes, type NoteLinks } from "../../contracts/lifecycle.ts";
import { surroundings, surroundingsChanged } from "../../contracts/services.ts";
import { files, filesChanged, type Context, type Files, type Stop, type Words } from "../../kernel/index.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Block, MarkdownTree, Span } from "../../shared/markdown/tree.ts";

type LinkState = "archived" | "deleted" | "live";

interface ExtractedLink {
  readonly from: number;
  readonly to: number;
  readonly target: string;
}

interface Tombstone {
  readonly path: string;
  readonly normPath: string;
  readonly state: "archived" | "deleted";
}

interface StateSnapshot {
  readonly archive: string;
  readonly tombstonesByStem: ReadonlyMap<string, readonly Tombstone[]>;
  readonly archivedFolders: readonly { readonly prefix: string; readonly dest: string }[];
  readonly deletedFolders: readonly string[];
  readonly stateCache: Map<string, LinkState>;
  liveByStem?: ReadonlyMap<string, readonly string[]>;
}

interface LineBlockState {
  readonly starts: readonly number[];
  readonly skippedLine: Uint8Array;
  readonly definitions: ReadonlyMap<string, string>;
}

const LARGE_NOTE_CHARS = 40_000;
const EDIT_SETTLE_MS = 80;
const EXTERNAL_SCHEME = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const LINK_DEF_LINE = /^(?: {0,3}| {1,3}\t[ \t]*)\[([^\]\r\n]+)\]:[ \t]*(.*)$/;

const LABELS: Readonly<Record<"archived" | "deleted", {
  readonly text: Words;
  readonly title: Words;
  readonly aria: Words;
  readonly icon: string;
  readonly tone: "muted" | "warn";
}>> = {
  archived: {
    text: { en: "Archived", zh: "已归档" },
    title: { en: "This note is archived", zh: "此笔记已归档" },
    aria: { en: "Linked note archived", zh: "链接的笔记已归档" },
    icon: "archive",
    tone: "muted",
  },
  deleted: {
    text: { en: "Deleted", zh: "已删除" },
    title: { en: "This note was deleted", zh: "此笔记已删除" },
    aria: { en: "Linked note deleted", zh: "链接的笔记已删除" },
    icon: "trash-2",
    tone: "warn",
  },
};

function norm(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

function normalizeLabel(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeSlash(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
}

function stemOf(path: string): string {
  const slash = path.lastIndexOf("/");
  const base = slash < 0 ? path : path.slice(slash + 1);
  return norm(base.replace(/\.md$/i, ""));
}

function stripMd(path: string): string {
  return norm(normalizeSlash(path).replace(/\.md$/i, ""));
}

function safeDecode(raw: string): string {
  if (!raw.includes("%")) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function cleanLinkTarget(raw: string): string {
  let s = raw.trim();
  if (s.length >= 2 && s.startsWith("<") && s.endsWith(">")) s = s.slice(1, -1).trim();
  if (!s || s.startsWith("#") || EXTERNAL_SCHEME.test(s)) return "";
  const pipe = s.indexOf("|");
  if (pipe >= 0) s = s.slice(0, pipe).replace(/\\$/, "");
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash);
  s = safeDecode(s.trim()).replaceAll("\\", "/");
  if (!s || EXTERNAL_SCHEME.test(s)) return "";
  return s;
}

function resolveRelative(fromNote: string, target: string): string | null {
  const dir = fromNote.includes("/") ? fromNote.slice(0, fromNote.lastIndexOf("/")).split("/") : [];
  const stack = [...dir];
  for (const part of target.split("/")) {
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

function findHtmlCodeSpans(text: string, baseOffset: number): Span[] {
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
    const ch1 = text[lt + 1];
    if (!ch1 || !((ch1 >= "a" && ch1 <= "z") || (ch1 >= "A" && ch1 <= "Z"))) {
      i = lt + 1;
      continue;
    }
    let j = lt + 2;
    while (j < len && /[A-Za-z0-9-]/.test(text[j]!)) j++;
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
      const needle = "</" + tag;
      const lower = text.toLowerCase();
      let pos = j;
      let closeEnd = len;
      while (pos < len) {
        const idx = lower.indexOf(needle, pos);
        if (idx < 0) break;
        let k = idx + needle.length;
        while (k < len && (text[k] === " " || text[k] === "\t" || text[k] === "\n" || text[k] === "\r")) k++;
        if (text[k] === ">") {
          closeEnd = k + 1;
          break;
        }
        pos = idx + 2;
      }
      spans.push({ from: baseOffset + lt, to: baseOffset + closeEnd });
      i = closeEnd;
      continue;
    }
    i = j;
  }
  return spans;
}

function insideAny(from: number, to: number, spans: readonly Span[]): boolean {
  for (const span of spans) {
    if (from >= span.from && to <= span.to) return true;
  }
  return false;
}

function extractBlockLinks(
  tree: MarkdownTree,
  block: Block,
  defs: ReadonlyMap<string, string>,
  baseOffset = 0,
): readonly ExtractedLink[] {
  if (block.kind !== "paragraph" && block.kind !== "cell" && block.kind !== "heading" && block.kind !== "callout") {
    return [];
  }
  const inlines = tree.inline(block);
  if (!inlines.length) return [];
  const loc = tree.locate(block);
  const blockText = tree.text.slice(loc.from, loc.to);
  const htmlCode = blockText.includes("<") ? findHtmlCodeSpans(blockText, loc.from) : [];
  const out: ExtractedLink[] = [];
  for (const part of inlines) {
    if (part.kind !== "wikilink" && part.kind !== "link" && part.kind !== "reference") continue;
    if (htmlCode.length && insideAny(part.from, part.to, htmlCode)) continue;
    let raw = "";
    if (part.kind === "wikilink") raw = part.target;
    else if (part.kind === "link") raw = part.address;
    else raw = defs.get(normalizeLabel(part.reference)) ?? "";
    const target = cleanLinkTarget(raw);
    if (!target) continue;
    out.push({ from: baseOffset + part.from, to: baseOffset + part.to, target });
  }
  return out;
}

function parseLinkDefAddress(rest: string): string {
  const match = /^(?:<([^<>\r\n]*)>|([^\s<>]+))/.exec(rest.trim());
  return match ? (match[1] ?? match[2] ?? "") : "";
}

function scanLargeNoteIndex(text: string): LineBlockState {
  const starts: number[] = [];
  const lines: string[] = [];
  let pos = 0;
  while (pos <= text.length) {
    starts.push(pos);
    const nl = text.indexOf("\n", pos);
    if (nl < 0) {
      lines.push(text.slice(pos));
      break;
    }
    const lineEnd = nl > pos && text[nl - 1] === "\r" ? nl - 1 : nl;
    lines.push(text.slice(pos, lineEnd));
    pos = nl + 1;
    if (pos === text.length) {
      starts.push(pos);
      lines.push("");
      break;
    }
  }
  const skippedLine = new Uint8Array(lines.length);
  const definitions = new Map<string, string>();

  let i = 0;
  if (lines[0] === "---") {
    for (let j = 1; j < lines.length; j++) {
      if (lines[j] === "---" || lines[j] === "...") {
        for (let k = 0; k <= j; k++) skippedLine[k] = 1;
        i = j + 1;
        break;
      }
    }
  }

  let fenceChar = "";
  let fenceLen = 0;
  let inMath = false;
  let inObsComment = false;
  let inHtmlComment = false;

  for (; i < lines.length; i++) {
    const line = lines[i]!;
    if (fenceChar) {
      skippedLine[i] = 1;
      const trimmed = line.replace(/^ {0,3}/, "");
      if (trimmed.startsWith(fenceChar.repeat(fenceLen)) && trimmed.replaceAll(fenceChar, "").trim() === "") {
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inMath) {
      skippedLine[i] = 1;
      if (/^ {0,3}\$\$[ \t]*$/.test(line)) inMath = false;
      continue;
    }
    if (inObsComment) {
      skippedLine[i] = 1;
      if (line.includes("%%")) inObsComment = false;
      continue;
    }
    if (inHtmlComment) {
      skippedLine[i] = 1;
      if (line.includes("-->")) inHtmlComment = false;
      continue;
    }

    const fenceMatch = /^(?: {0,3}| {1,3}\t[ \t]*)(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      skippedLine[i] = 1;
      fenceChar = fenceMatch[1]![0]!;
      fenceLen = fenceMatch[1]!.length;
      continue;
    }
    if (/^ {0,3}\$\$[ \t]*$/.test(line)) {
      skippedLine[i] = 1;
      inMath = true;
      continue;
    }
    if (/^ {0,3}%%/.test(line) && !line.slice(line.indexOf("%%") + 2).includes("%%")) {
      skippedLine[i] = 1;
      inObsComment = true;
      continue;
    }
    if (/^ {0,3}<!--/.test(line) && !line.includes("-->")) {
      skippedLine[i] = 1;
      inHtmlComment = true;
      continue;
    }

    if (line.includes("]:")) {
      const defMatch = LINK_DEF_LINE.exec(line);
      if (defMatch) {
        const label = normalizeLabel(defMatch[1]!);
        const addr = parseLinkDefAddress(defMatch[2]!);
        if (label && addr && !definitions.has(label)) definitions.set(label, addr);
      }
    }
  }
  return { starts, skippedLine, definitions };
}

function findLineIndex(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function binarySearchLinks(links: readonly ExtractedLink[], from: number, to: number): readonly ExtractedLink[] {
  if (!links.length) return [];
  let lo = 0;
  let hi = links.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (links[mid]!.to <= from) lo = mid + 1;
    else hi = mid;
  }
  const out: ExtractedLink[] = [];
  for (let i = lo; i < links.length && links[i]!.from < to; i++) out.push(links[i]!);
  return out;
}

function sameMarks(a: readonly NoteMark[], b: readonly NoteMark[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.id !== y.id
      || x.from !== y.from
      || x.to !== y.to
      || x.tone !== y.tone
      || x.title !== y.title
      || x.badge?.text !== y.badge?.text
      || x.badge?.icon !== y.badge?.icon
      || x.badge?.label !== y.badge?.label
    ) return false;
  }
  return true;
}

function resolveInVaultFiles(target: string, fromNote: string, vault: Files, snapshot: StateSnapshot): string | null {
  const existing = (candidate: string): string | null => {
    const clean = normalizeSlash(candidate);
    if (!clean) return null;
    const hit = vault.get(clean);
    if (hit && !hit.folder) return hit.path;
    if (!/\.[^/.]+$/.test(clean)) {
      const withMd = vault.get(clean + ".md");
      if (withMd && !withMd.folder) return withMd.path;
    }
    return null;
  };

  if (target.startsWith("./") || target.startsWith("../")) {
    const rel = resolveRelative(fromNote, target);
    return rel ? existing(rel) : null;
  }
  if (target.startsWith("/")) return existing(target.slice(1));

  const direct = existing(target);
  if (direct) return direct;
  const rel = resolveRelative(fromNote, target);
  if (rel) {
    const sibling = existing(rel);
    if (sibling) return sibling;
  }

  if (!snapshot.liveByStem) {
    const map = new Map<string, string[]>();
    for (const file of vault.all()) {
      if (file.folder) continue;
      const key = stemOf(file.path);
      let list = map.get(key);
      if (!list) map.set(key, list = []);
      list.push(file.path);
    }
    for (const list of map.values()) list.sort((a, b) => a.length - b.length || a.localeCompare(b));
    snapshot.liveByStem = map;
  }

  const wanted = stripMd(target);
  const candidates = snapshot.liveByStem.get(stemOf(target));
  if (!candidates?.length) return null;
  if (!target.includes("/")) return candidates[0]!;
  for (const path of candidates) {
    const s = stripMd(path);
    if (s === wanted || s.endsWith("/" + wanted)) return path;
  }
  return null;
}

export function createLinkMarks(context: Context, register: FileRegister): NoteMarksCode {
  const vault = context.has(files) ? context.use(files) : undefined;
  const linksService: NoteLinks | undefined = context.has(noteLinks) ? context.use(noteLinks) : undefined;
  const panes = new Set<() => void>();
  let dataVersion = 1;
  let builtVersion = 0;
  let snapshot: StateSnapshot | null = null;
  let serial = 0;

  const currentLanguage = (): "en" | "zh" => {
    if (context.has(surroundings)) return context.use(surroundings).language;
    return context.say({ en: "en", zh: "zh" }) === "en" ? "en" : "zh";
  };

  const archiveRoot = (): string => {
    try {
      return archiveOf(context.setting(archiveFolder));
    } catch {
      return "Archive";
    }
  };

  const buildSnapshot = (): StateSnapshot => {
    const archive = archiveRoot();
    const tombstonesByStem = new Map<string, Tombstone[]>();
    const seen = new Set<string>();
    const addTombstone = (path: string, state: "archived" | "deleted"): void => {
      const clean = normalizeSlash(path);
      if (!clean) return;
      const normPath = stripMd(clean);
      const dedupKey = normPath + "\0" + state;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      const stem = stemOf(clean);
      if (!stem) return;
      let list = tombstonesByStem.get(stem);
      if (!list) tombstonesByStem.set(stem, list = []);
      list.push({ path: clean, normPath, state });
    };

    const archivedFolders: { prefix: string; dest: string }[] = [];
    const deletedFolders: string[] = [];

    for (const row of context.all(registeredFiles)) {
      if (!row.gone) continue;
      const about = register.about(row.file, context);
      if (about.is === "deleted") addTombstone(about.path ?? row.path, "deleted");
    }

    for (const row of context.all(moves)) {
      const outcome = context.get(outcomes, row.ticket);
      const st = outcome?.state ?? "pending";
      if (st === "returned" || st === "changed" || st === "blocked") continue;
      if (row.action === "delete") {
        if (row.folder) {
          deletedFolders.push(normalizeSlash(row.path));
        } else if (!outcome?.back?.includes(row.path) && !vault?.get(row.path)) {
          addTombstone(row.path, "deleted");
        }
      } else {
        const dest = normalizeSlash(outcome?.destination || row.destination);
        if (row.folder) {
          archivedFolders.push({ prefix: normalizeSlash(row.path), dest });
        } else if (!outcome?.back?.includes(row.path) && !vault?.get(row.path) && inArchive(dest, archive)) {
          addTombstone(row.path, "archived");
        }
      }
    }

    return {
      archive,
      tombstonesByStem,
      archivedFolders,
      deletedFolders,
      stateCache: new Map(),
    };
  };

  const getSnapshot = (): StateSnapshot => {
    if (!snapshot || builtVersion !== dataVersion) {
      snapshot = buildSnapshot();
      builtVersion = dataVersion;
    }
    return snapshot;
  };

  const resolveState = (target: string, fromNote: string, snap: StateSnapshot): LinkState => {
    const cacheKey = fromNote + "\0" + target;
    const cached = snap.stateCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const fromArchived = inArchive(fromNote, snap.archive);
    const fromIsShared = context.workspace.kind === "team" && register.privacy(fromNote, context) !== "private";
    const targetDisclosed = (candidatePath: string): boolean =>
      !fromIsShared || register.privacy(candidatePath, context) === "shared";
    const finish = (state: LinkState): LinkState => {
      const final = state === "archived" && fromArchived ? "live" : state;
      if (snap.stateCache.size < 10_000) snap.stateCache.set(cacheKey, final);
      return final;
    };

    let dest: string | null = linksService ? linksService.leads(target, fromNote) : null;
    if (!dest && vault) dest = resolveInVaultFiles(target, fromNote, vault, snap);
    if (dest) {
      if (!targetDisclosed(dest)) return finish("live");
      return finish(inArchive(dest, snap.archive) ? "archived" : "live");
    }

    const explicitRelative = target.startsWith("./") || target.startsWith("../");
    const relPath = explicitRelative || !target.includes("/")
      ? resolveRelative(fromNote, target)
      : target.startsWith("/") ? target.slice(1) : null;

    if (vault && relPath) {
      const archivedCandidate = snap.archive + "/" + normalizeSlash(relPath);
      const hit = vault.get(archivedCandidate) ?? (!/\.[^/.]+$/.test(archivedCandidate) ? vault.get(archivedCandidate + ".md") : undefined);
      if (hit && !hit.folder && targetDisclosed(relPath) && targetDisclosed(hit.path)) return finish("archived");
    }

    const wantedPath = explicitRelative && relPath ? stripMd(relPath) : stripMd(target);
    const stem = stemOf(explicitRelative && relPath ? relPath : target);
    const candidates = snap.tombstonesByStem.get(stem) ?? [];
    const matched = candidates.filter(entry => {
      if (!targetDisclosed(entry.path)) return false;
      if (explicitRelative && relPath) return entry.normPath === wantedPath;
      if (!target.includes("/")) return true;
      return entry.normPath === wantedPath || entry.normPath.endsWith("/" + wantedPath);
    });

    if (matched.length) {
      const states = new Set(matched.map(entry => entry.state));
      return finish(states.size === 1 ? [...states][0]! : states.has("deleted") ? "deleted" : "live");
    }

    const checkPath = relPath ?? (target.includes("/") ? normalizeSlash(target) : null);
    if (checkPath && targetDisclosed(checkPath)) {
      const normCheck = norm(checkPath);
      for (const folder of snap.deletedFolders) {
        if (normCheck.startsWith(norm(folder) + "/")) return finish("deleted");
      }
      for (const { prefix } of snap.archivedFolders) {
        if (normCheck.startsWith(norm(prefix) + "/")) return finish("archived");
      }
    }

    return finish("live");
  };

  const refreshAll = (): void => {
    dataVersion++;
    if (!panes.size || context.signal.aborted) return;
    context.work.after(0, "lifecycle:link-marks:refresh", () => {
      for (const render of [...panes]) render();
    });
  };

  context.hear(filesChanged, refreshAll);
  context.hear(surroundingsChanged, refreshAll);
  const globalStops: Stop[] = [
    register.watch(refreshAll),
    context.live(registeredFiles, {}, refreshAll),
    context.live(moves, {}, refreshAll),
    context.live(outcomes, {}, refreshAll),
    context.settings([archiveFolder], refreshAll),
  ];
  if (linksService) globalStops.push(linksService.watch(refreshAll));

  context.defer(() => {
    context.work.forget("lifecycle:link-marks:refresh");
    for (const stop of globalStops) stop();
    panes.clear();
  });

  return {
    watch(host: NoteMarkHost): Stop {
      if (host.mode === "source") return () => {};

      const paneKey = "lifecycle:link-marks:pane:" + String(++serial);
      let parsedVersion: symbol | null = null;
      let smallTree: MarkdownTree | null = null;
      let smallDefs: ReadonlyMap<string, string> = new Map();
      let blockLinks = new WeakMap<Block, readonly ExtractedLink[]>();
      let largeIndex: LineBlockState | null = null;
      const largeSliceCache = new Map<string, readonly ExtractedLink[]>();
      let lastVersion: symbol | null = null;
      let lastMarks: readonly NoteMark[] = [];
      let active = true;

      const ensureParsed = (): void => {
        if (parsedVersion === host.version) return;
        parsedVersion = host.version;
        largeSliceCache.clear();
        const len = host.length;
        if (len <= LARGE_NOTE_CHARS) {
          largeIndex = null;
          const full = host.slice(0, len);
          smallTree = parse(full);
          const defs = new Map<string, string>();
          for (const block of smallTree.blocks()) {
            if (block.kind === "linkDefinition") {
              const label = normalizeLabel(block.label);
              if (label && !defs.has(label)) defs.set(label, block.address);
            }
          }
          smallDefs = defs;
          blockLinks = new WeakMap();
        } else {
          smallTree = null;
          smallDefs = new Map();
          largeIndex = scanLargeNoteIndex(host.slice(0, len));
        }
      };

      const collectVisibleLinks = (ranges: readonly NoteSpan[]): readonly ExtractedLink[] => {
        ensureParsed();
        const out: ExtractedLink[] = [];
        if (smallTree) {
          const seenBlocks = new Set<Block>();
          for (const range of ranges) {
            if (range.to <= range.from) continue;
            for (const block of smallTree.blocks(range.from, range.to)) {
              if (seenBlocks.has(block)) continue;
              seenBlocks.add(block);
              let cached = blockLinks.get(block);
              if (!cached) {
                cached = extractBlockLinks(smallTree, block, smallDefs);
                blockLinks.set(block, cached);
              }
              if (!cached.length) continue;
              const visible = binarySearchLinks(cached, range.from, range.to);
              for (const link of visible) out.push(link);
            }
          }
          return out;
        }

        if (!largeIndex) return out;
        const { starts, skippedLine, definitions } = largeIndex;
        const totalLines = starts.length;
        for (const range of ranges) {
          if (range.to <= range.from) continue;
          const firstLine = findLineIndex(starts, range.from);
          const lastLine = Math.min(totalLines - 1, findLineIndex(starts, Math.max(range.from, range.to - 1)));
          let segStart = -1;
          const flushSegment = (segFromLine: number, segToLine: number): void => {
            const fromOffset = starts[segFromLine]!;
            const toOffset = segToLine + 1 < totalLines ? starts[segToLine + 1]! : host.length;
            if (toOffset <= fromOffset) return;
            const cacheKey = fromOffset + ":" + toOffset;
            let cached = largeSliceCache.get(cacheKey);
            if (!cached) {
              const sliceText = host.slice(fromOffset, toOffset);
              let parseInput = sliceText;
              if (definitions.size && sliceText.includes("[")) {
                const defsText: string[] = [];
                for (const [label, addr] of definitions) defsText.push("[" + label + "]: <" + addr + ">");
                parseInput = sliceText + "\n\n" + defsText.join("\n");
              }
              const sliceTree = parse(parseInput);
              const limit = fromOffset + sliceText.length;
              const extracted: ExtractedLink[] = [];
              for (const block of sliceTree.blocks()) {
                for (const link of extractBlockLinks(sliceTree, block, definitions, fromOffset)) {
                  if (link.to <= limit) extracted.push(link);
                }
              }
              cached = extracted;
              if (largeSliceCache.size > 64) largeSliceCache.clear();
              largeSliceCache.set(cacheKey, cached);
            }
            for (const link of binarySearchLinks(cached, range.from, range.to)) out.push(link);
          };

          for (let line = firstLine; line <= lastLine; line++) {
            if (skippedLine[line]) {
              if (segStart >= 0) {
                flushSegment(segStart, line - 1);
                segStart = -1;
              }
            } else if (segStart < 0) {
              segStart = line;
            }
          }
          if (segStart >= 0) flushSegment(segStart, lastLine);
        }
        return out;
      };

      const render = (): void => {
        if (!active || context.signal.aborted) return;
        const version = host.version;
        const ranges = host.visible();
        const links = collectVisibleLinks(ranges);
        const snap = getSnapshot();
        const lang = currentLanguage();
        const nextMarks: NoteMark[] = [];

        for (const link of links) {
          const state = resolveState(link.target, host.note, snap);
          if (state === "live") continue;
          const look = LABELS[state];
          nextMarks.push({
            id: state + ":" + link.from + ":" + link.to,
            from: link.from,
            to: link.to,
            kind: "inline",
            tone: look.tone,
            className: "orbit-link-state",
            title: look.title[lang],
            attrs: { "data-link-state": state },
            badge: {
              text: look.text[lang],
              icon: look.icon,
              label: look.aria[lang],
              tone: look.tone,
            },
          });
        }

        if (lastVersion === version && sameMarks(lastMarks, nextMarks)) return;
        if (host.set(nextMarks, version)) {
          lastVersion = version;
          lastMarks = nextMarks;
        }
      };

      panes.add(render);
      const stopChange = host.onChange(() => {
        parsedVersion = null;
        if (!active || context.signal.aborted) return;
        context.work.after(EDIT_SETTLE_MS, paneKey, render);
      });
      const stopViewport = host.onViewport(() => {
        render();
      });

      render();

      return () => {
        active = false;
        context.work.forget(paneKey);
        panes.delete(render);
        stopChange();
        stopViewport();
      };
    },
  };
}
