import type { App, FrontMatterInfo, TAbstractFile, TFile } from "obsidian";
import type { Origin, Pages } from "../../kernel/index.ts";
import { normalizeVaultPath } from "./files.ts";

export interface LinkMove {
  readonly from: string;
  readonly to: string;
  readonly folder?: boolean;
}

export interface LinkPosition {
  readonly start: { readonly offset: number };
  readonly end: { readonly offset: number };
}

export interface TextLinkReference {
  readonly original: string;
  readonly link?: string;
  readonly position: LinkPosition;
}

export interface PropertyLinkReference {
  readonly key: string;
  readonly original: string;
  readonly link?: string;
}

export type LinkReference = TextLinkReference | PropertyLinkReference;

export interface LinkUpdate {
  readonly reference: LinkReference;
  readonly change: string;
}

export type LinkUpdateMap = ReadonlyMap<string, readonly LinkUpdate[]>;

export type UnrepairedLinkReason = "changed" | "missing-card" | "clash" | "excluded" | "aborted" | "failed";

export interface UnrepairedLink {
  readonly path: string;
  readonly original: string;
  readonly reason: UnrepairedLinkReason;
  readonly key?: string;
  readonly card?: string;
  readonly error?: unknown;
}

export interface RepairedLink {
  readonly n?: number;
  readonly key?: string;
  readonly card?: string;
  readonly before: string;
  readonly after: string;
}

export interface RepairedNote {
  readonly path: string;
  readonly links: readonly RepairedLink[];
}

export interface UpdateLinksResult {
  readonly changed: readonly RepairedNote[];
  readonly unrepaired: readonly UnrepairedLink[];
  readonly skipped: readonly string[];
  readonly failed: readonly { readonly path: string; readonly error: unknown }[];
}

export interface LinkUpdateError extends Error {
  readonly code: "LINKS_NOT_UPDATED";
  readonly paths: readonly string[];
}

export interface LinkGuardHost {
  readonly parseYaml?: ((yaml: string) => unknown) | undefined;
  readonly stringifyYaml?: ((value: unknown) => string) | undefined;
  readonly getFrontMatterInfo?: ((content: string) => FrontMatterInfo) | undefined;
  readonly notice?: ((message: string, timeoutMs?: number) => void) | undefined;
  readonly language?: (() => string) | undefined;
}

export interface ApplyLinkUpdatesOptions {
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly origin?: Origin | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly notify?: boolean | undefined;
  readonly throwOnFail?: boolean | undefined;
  readonly excluded?: ((path: string) => boolean) | undefined;
  readonly host?: LinkGuardHost | undefined;
  readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
}

export interface UpdateLinksOptions {
  readonly notes?: readonly string[] | ReadonlySet<string> | undefined;
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly origin?: Origin | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly notify?: boolean | undefined;
  readonly excluded?: ((path: string) => boolean) | undefined;
  readonly host?: LinkGuardHost | undefined;
  readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
}

export interface LinkGuardOptions {
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly excluded?: ((path: string) => boolean) | undefined;
  readonly host?: LinkGuardHost | undefined;
  readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
}

interface CanvasUpdater {
  readonly canvas?: {
    readonly index?: {
      readonly refNodeIds?: WeakMap<object, string | undefined>;
    };
  };
  applyUpdates?(file: TFile, updates: readonly LinkUpdate[]): Promise<void>;
}

interface InternalMetadataCache {
  updateInternalLinks?: (updates: unknown, ...rest: unknown[]) => unknown;
  linkUpdaters?: Record<string, CanvasUpdater | undefined>;
}

interface InternalVault {
  getAbstractFileByPath(path: string): TAbstractFile | null;
  getFiles?(): TFile[];
  read?(file: TFile): Promise<string>;
  cachedRead?(file: TFile): Promise<string>;
  process(file: TFile, fn: (data: string) => string): Promise<string>;
}

interface InstalledContext {
  readonly host?: LinkGuardHost | undefined;
  readonly pages?: Pages | (() => Pages | undefined) | undefined;
  readonly excluded?: ((path: string) => boolean) | undefined;
}

interface PositionedEdit {
  readonly start: number;
  readonly end: number;
  readonly original: string;
  readonly reference: TextLinkReference;
  change: string;
}

interface ParsedDestination {
  readonly ang: boolean;
  readonly path: string;
  readonly part: string;
  readonly sub: string;
}

interface FenceOpen {
  readonly char: string;
  readonly length: number;
}

const NOTICE_MS = 12_000;
const NAMED_PAGES = 5;
const LOGGED_PAGES = 20;
const DEFAULT_ORIGIN: Origin = { is: "other" };
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const FRONT_MATTER = /^---\r?\n/;
const FRONT_MATTER_END = /\n(---[ \t]*)(\r?\n|$)/;
const MANAGED_PAGE = /^(?:<!-- orbit-tasks:begin -->|> \[!info\] 由 Orbit 自动维护，请在看板中编辑任务。)\r?$/m;
const UNESCAPED_DOLLARS = /(?:^|[^\\])(?:\\\\)*\$\$/;
const NOTE_EXT = /^md|markdown$/i;
const installedContexts = new WeakMap<App, InstalledContext>();

function has(obj: unknown, key: string): boolean {
  return obj !== null && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
}

function bare(raw: string): string {
  return raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
}

function lineEnd(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function parentOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function baseName(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? path : path.slice(slash + 1);
}

function isFile(entry: TAbstractFile | null): entry is TFile {
  return entry !== null && !("children" in entry);
}

function isLinkUpdateMap(value: unknown): value is LinkUpdateMap {
  return value !== null
    && typeof value === "object"
    && typeof (value as { keys?: unknown }).keys === "function"
    && typeof (value as { get?: unknown }).get === "function";
}

function isTextRef(ref: LinkReference): ref is TextLinkReference {
  return has(ref, "position");
}

function isPropertyRef(ref: LinkReference): ref is PropertyLinkReference {
  return has(ref, "key") && !has(ref, "position");
}

function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function errorLabel(error: unknown): string {
  const code = errorCode(error);
  if (code) return code;
  if (error instanceof Error && error.name) return error.name;
  return "Error";
}

function isZh(host: LinkGuardHost): boolean {
  return (host.language?.() ?? "en").toLowerCase().startsWith("zh");
}

function listed(pages: readonly string[]): { count: number; paths: string } {
  return {
    count: pages.length,
    paths: `${pages.slice(0, NAMED_PAGES).join(", ")}${pages.length > NAMED_PAGES ? ", …" : ""}`,
  };
}

function staleMessage(host: LinkGuardHost, pages: readonly string[]): string {
  const { count, paths } = listed(pages);
  return isZh(host)
    ? `重命名期间有 ${count} 篇笔记被改动，里面的链接仍指向原来的位置：${paths}`
    : `${count} note(s) changed while a file was being renamed, so their links to it still point to the old place: ${paths}`;
}

function failedMessage(host: LinkGuardHost, pages: readonly string[]): string {
  const { count, paths } = listed(pages);
  return isZh(host)
    ? `已移到新位置，但有 ${count} 篇笔记里指向它的链接没能更新：${paths}`
    : `The file is in its new place, but the links to it in ${count} note(s) could not be updated: ${paths}`;
}

function defaultFrontMatterInfo(text: string): FrontMatterInfo {
  const nothing: FrontMatterInfo = { exists: false, frontmatter: "", from: 0, to: 0, contentStart: 0 };
  const first = FRONT_MATTER.exec(text);
  if (!first) return nothing;
  if (text.startsWith("---", first[0].length)) {
    const rest = text.slice(first[0].length);
    const immediate = /^(---[ \t]*)(\r?\n|$)/.exec(rest);
    if (immediate) {
      const from = first[0].length;
      return { exists: true, frontmatter: "", from, to: from, contentStart: from + immediate[0].length };
    }
  }
  const last = FRONT_MATTER_END.exec(text);
  if (!last) return nothing;
  const from = first[0].length;
  const to = last.index + 1;
  return { exists: true, frontmatter: text.slice(from, to), from, to, contentStart: last.index + last[0].length };
}

function resolveHost(app: App, explicit?: LinkGuardHost): LinkGuardHost {
  const installed = installedContexts.get(app)?.host;
  if (!installed) return explicit ?? {};
  if (!explicit) return installed;
  return {
    parseYaml: explicit.parseYaml ?? installed.parseYaml,
    stringifyYaml: explicit.stringifyYaml ?? installed.stringifyYaml,
    getFrontMatterInfo: explicit.getFrontMatterInfo ?? installed.getFrontMatterInfo,
    notice: explicit.notice ?? installed.notice,
    language: explicit.language ?? installed.language,
  };
}

function resolvePages(app: App, explicit?: Pages | (() => Pages | undefined)): Pages | undefined {
  const source = explicit ?? installedContexts.get(app)?.pages;
  return typeof source === "function" ? source() : source;
}

function resolveExcluded(app: App, explicit?: (path: string) => boolean): ((path: string) => boolean) | undefined {
  return explicit ?? installedContexts.get(app)?.excluded;
}

function valueAt(data: unknown, keys: readonly string[]): unknown {
  let value = data;
  for (const key of keys) {
    if (PROTO_KEYS.has(key) || !has(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function placeOf(text: string, ref: TextLinkReference): { start: number; end: number } | null {
  const start = ref.position?.start?.offset;
  const end = ref.position?.end?.offset;
  if (typeof ref.original !== "string" || !ref.original || typeof start !== "number" || typeof end !== "number" || end - start !== ref.original.length) {
    return null;
  }
  return text.startsWith(ref.original, start) ? { start, end } : null;
}

function withLinks(
  text: string,
  edits: readonly PositionedEdit[],
  skip: (ref: LinkReference, reason: UnrepairedLinkReason) => void,
  onApplied: (before: string, after: string) => void,
): string {
  const outer: PositionedEdit[] = [];
  for (const edit of [...edits].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const around = outer.at(-1);
    if (!around || edit.start >= around.end) {
      outer.push({ ...edit });
      onApplied(edit.original, edit.change);
    } else if (edit.end <= around.end) {
      around.change = around.change.replace(edit.original, () => edit.change);
      onApplied(edit.original, edit.change);
    } else {
      skip(edit.reference, "changed");
    }
  }
  let next = "";
  let at = 0;
  for (const { start, end, change } of outer) {
    next += text.slice(at, start) + change;
    at = end;
  }
  return next + text.slice(at);
}

function withProperties(
  text: string,
  updates: readonly { readonly reference: PropertyLinkReference; readonly change: string }[],
  host: LinkGuardHost,
  skip: (ref: LinkReference, reason: UnrepairedLinkReason) => void,
  onApplied: (key: string, before: string, after: string) => void,
): string {
  const getInfo = host.getFrontMatterInfo ?? defaultFrontMatterInfo;
  const info = getInfo(text);
  let data: unknown = null;
  if (info.exists && host.parseYaml) {
    try {
      data = host.parseYaml(info.frontmatter);
    } catch {
      data = null;
    }
  }
  let changed = false;
  for (const { reference, change } of updates) {
    const keys = String(reference.key).split(".");
    if (!host.stringifyYaml || !keys.length || keys.some(k => PROTO_KEYS.has(k)) || valueAt(data, keys) !== reference.original) {
      skip(reference, "changed");
      continue;
    }
    const parent = valueAt(data, keys.slice(0, -1)) as Record<string, unknown>;
    parent[keys.at(-1)!] = change;
    changed = true;
    onApplied(reference.key, reference.original, change);
  }
  if (!changed || !host.stringifyYaml) return text;
  return text.slice(0, info.from) + host.stringifyYaml(data).replace(/\n/g, lineEnd(text)) + text.slice(info.to);
}

function flatJson(value: unknown): boolean {
  return typeof value !== "object";
}

function obsidianRows(value: unknown): string[] {
  if (flatJson(value) || value === null) return [JSON.stringify(value)];
  const list = Array.isArray(value);
  const entries: readonly [string, unknown][] = list
    ? value.map(item => ["", item])
    : Object.entries(value as Record<string, unknown>).map(([key, item]) => [`${JSON.stringify(key)}:`, item]);
  if (entries.every(([, item]) => flatJson(item))) return [JSON.stringify(value)];
  const rows = entries.flatMap(([name, item], index) => {
    const own = obsidianRows(item);
    own[0] = name + own[0]!;
    if (index < entries.length - 1) own[own.length - 1] += ",";
    return own.map(row => `\t${row}`);
  });
  return [list ? "[" : "{", ...rows, list ? "]" : "}"];
}

function formatJson(value: unknown, like: string): string {
  const step = /\n([ \t]+)\S/.exec(like);
  const indent = !step ? (/\n/.test(like.trim()) ? 2 : 0) : step[1]![0] === "\t" ? "\t" : step[1]!.length;
  const text = /^\{\n\t"(?:[^"\\\n]|\\.)*":\S/.test(like)
    ? obsidianRows(value).join("\n")
    : JSON.stringify(value, null, indent);
  return like.endsWith("\n") ? `${text}\n` : text;
}

interface RewritePassResult {
  readonly raw: string;
  readonly text: string;
  readonly repaired: RepairedLink[];
  readonly missed: { readonly reference: LinkReference; readonly reason: UnrepairedLinkReason; readonly card?: string }[];
}

function rewriteNoteUpdates(raw: string, updates: readonly LinkUpdate[], host: LinkGuardHost, cardId?: string): RewritePassResult {
  const text = bare(raw);
  const edits: PositionedEdit[] = [];
  const properties: { readonly reference: PropertyLinkReference; readonly change: string }[] = [];
  const repaired: RepairedLink[] = [];
  const missed: { readonly reference: LinkReference; readonly reason: UnrepairedLinkReason; readonly card?: string }[] = [];
  const skip = (reference: LinkReference, reason: UnrepairedLinkReason) => {
    missed.push(cardId === undefined ? { reference, reason } : { reference, reason, card: cardId });
  };
  for (const { reference, change } of updates) {
    if (isTextRef(reference)) {
      const place = placeOf(text, reference);
      if (place) edits.push({ ...place, original: reference.original, reference, change });
      else skip(reference, "changed");
    } else if (isPropertyRef(reference)) {
      properties.push({ reference, change });
    }
  }
  const afterLinks = withLinks(text, edits, skip, (before, after) => {
    if (before !== after) repaired.push(cardId === undefined ? { before, after } : { card: cardId, before, after });
  });
  const afterProps = properties.length
    ? withProperties(afterLinks, properties, host, skip, (key, before, after) => {
      if (before !== after) repaired.push(cardId === undefined ? { key, before, after } : { card: cardId, key, before, after });
    })
    : afterLinks;
  const nextRaw = raw.slice(0, raw.length - text.length) + afterProps;
  return { raw: nextRaw, text: nextRaw, repaired, missed };
}

function rewriteCanvasUpdates(
  raw: string,
  updates: readonly LinkUpdate[],
  cardOf: WeakMap<object, string | undefined> | undefined,
  host: LinkGuardHost,
): RewritePassResult {
  const canvas = JSON.parse(raw) as { nodes?: Array<{ id?: unknown; type?: unknown; text?: unknown }> };
  const cards = new Map<string, { id: string; text: string }>();
  for (const node of canvas?.nodes ?? []) {
    if (node && node.type === "text" && typeof node.id === "string" && typeof node.text === "string") {
      cards.set(node.id, node as { id: string; text: string });
    }
  }
  const ofCard = new Map<{ id: string; text: string }, LinkUpdate[]>();
  const repaired: RepairedLink[] = [];
  const missed: { readonly reference: LinkReference; readonly reason: UnrepairedLinkReason; readonly card?: string }[] = [];
  for (const update of updates) {
    if (!isTextRef(update.reference) && !isPropertyRef(update.reference)) continue;
    const cardId = cardOf?.get?.(update.reference);
    const card = cardId !== undefined ? cards.get(cardId) : undefined;
    if (card) {
      const list = ofCard.get(card);
      if (list) list.push(update);
      else ofCard.set(card, [update]);
    } else {
      missed.push(cardId === undefined
        ? { reference: update.reference, reason: "missing-card" }
        : { reference: update.reference, reason: "missing-card", card: cardId });
    }
  }
  let changed = false;
  for (const [card, list] of ofCard) {
    const pass = rewriteNoteUpdates(card.text, list, host, card.id);
    changed ||= pass.raw !== card.text;
    card.text = pass.raw;
    repaired.push(...pass.repaired);
    missed.push(...pass.missed);
  }
  return {
    raw: changed ? formatJson(canvas, raw) : raw,
    text: [...cards.values()].map(card => card.text).join("\n"),
    repaired,
    missed,
  };
}

function toUnrepaired(
  path: string,
  reference: LinkReference,
  reason: UnrepairedLinkReason,
  extra?: { readonly card?: string; readonly error?: unknown },
): UnrepairedLink {
  return {
    path,
    original: reference.original,
    reason,
    ...(isPropertyRef(reference) ? { key: reference.key } : {}),
    ...(extra?.card !== undefined ? { card: extra.card } : {}),
    ...(extra?.error !== undefined ? { error: extra.error } : {}),
  };
}

function finalizeOutcome(
  host: LinkGuardHost,
  changed: readonly RepairedNote[],
  unrepaired: readonly UnrepairedLink[],
  skipped: readonly string[],
  stale: readonly string[],
  failed: readonly { readonly path: string; readonly error: unknown }[],
  options: {
    readonly notify?: boolean | undefined;
    readonly throwOnFail?: boolean | undefined;
    readonly onWarn?: ((event: string, data: Record<string, unknown>) => void) | undefined;
  },
): UpdateLinksResult {
  if (skipped.length) {
    const skippedCount = unrepaired.filter(item => item.reason !== "failed").length;
    options.onWarn?.("links.update-skipped", { links: skippedCount, pages: skipped.slice(0, LOGGED_PAGES) });
  }
  if (options.notify && stale.length) {
    host.notice?.(staleMessage(host, stale), NOTICE_MS);
  }
  if (failed.length) {
    const paths = failed.map(entry => entry.path);
    const cause = failed[0]!.error;
    options.onWarn?.("links.update-failed", { error: errorLabel(cause), pages: paths.slice(0, LOGGED_PAGES) });
    if (options.throwOnFail) {
      const error = Object.assign(
        new Error(failedMessage(host, paths), { cause }),
        { code: "LINKS_NOT_UPDATED" as const, paths },
      ) as LinkUpdateError;
      throw error;
    }
  }
  return { changed, unrepaired, skipped, failed };
}

export async function applyLinkUpdates(
  app: App,
  updates: LinkUpdateMap,
  options?: ApplyLinkUpdatesOptions,
): Promise<UpdateLinksResult> {
  const vault = app.vault as unknown as InternalVault;
  const cache = app.metadataCache as unknown as InternalMetadataCache | undefined;
  const host = resolveHost(app, options?.host);
  const pages = resolvePages(app, options?.pages);
  const excluded = resolveExcluded(app, options?.excluded);
  const origin = options?.origin ?? DEFAULT_ORIGIN;
  const signal = options?.signal ?? new AbortController().signal;

  const changed: RepairedNote[] = [];
  const unrepaired: UnrepairedLink[] = [];
  const skipped: string[] = [];
  const stale: string[] = [];
  const failed: { readonly path: string; readonly error: unknown }[] = [];

  for (const path of updates.keys()) {
    const list = [...(updates.get(path) ?? [])];
    if (!list.length) continue;
    if (signal.aborted) {
      skipped.push(path);
      for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, "aborted"));
      continue;
    }
    const file = vault.getAbstractFileByPath(path);
    if (!isFile(file)) continue;
    const updaters = cache?.linkUpdaters;
    const updater = updaters && has(updaters, file.extension) ? updaters[file.extension] : null;
    const isCanvas = updater !== null && file.extension === "canvas";
    const isNote = !updater;

    if (isNote && excluded?.(path)) {
      skipped.push(path);
      stale.push(path);
      for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, "excluded"));
      continue;
    }

    let pass: RewritePassResult | null = null;
    try {
      if (isNote && pages && pages.panes(path).length > 0) {
        const turnResult = await pages.turn(path, origin, now => {
          const attempt = rewriteNoteUpdates(now.raw, list, host);
          const wantsWrite = attempt.raw !== now.raw;
          return {
            write: wantsWrite ? attempt.raw : null,
            then: saved => ({ attempt, wantsWrite, saved }),
          };
        }, signal);
        if (turnResult === null) {
          if (!signal.aborted && !vault.getAbstractFileByPath(path)) continue;
          const reason: UnrepairedLinkReason = signal.aborted ? "aborted" : "clash";
          skipped.push(path);
          stale.push(path);
          for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, reason));
          continue;
        }
        if (turnResult.wantsWrite && !turnResult.saved) {
          skipped.push(path);
          stale.push(path);
          for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, "clash"));
          continue;
        }
        pass = turnResult.attempt;
      } else if (isNote || isCanvas) {
        await vault.process(file, raw => {
          pass = isCanvas
            ? rewriteCanvasUpdates(raw, list, updater?.canvas?.index?.refNodeIds, host)
            : rewriteNoteUpdates(raw, list, host);
          return pass.raw;
        });
      } else if (updater?.applyUpdates) {
        await updater.applyUpdates(file, list);
        continue;
      }
    } catch (error) {
      const code = errorCode(error);
      if (code === "ENOENT") continue;
      if (code === "forbidden") {
        skipped.push(path);
        stale.push(path);
        for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, "excluded"));
        continue;
      }
      failed.push({ path, error });
      for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, "failed", { error }));
      continue;
    }

    if (!pass) continue;
    const completed = pass as RewritePassResult;
    if (completed.repaired.length) changed.push({ path, links: completed.repaired });
    if (completed.missed.length) {
      skipped.push(path);
      for (const item of completed.missed) {
        unrepaired.push(toUnrepaired(path, item.reference, item.reason, item.card === undefined ? undefined : { card: item.card }));
      }
      if (completed.missed.some(item => completed.text.includes(item.reference.original))) {
        stale.push(path);
      }
    }
  }

  return finalizeOutcome(host, changed, unrepaired, skipped, stale, failed, {
    notify: options?.notify,
    throwOnFail: options?.throwOnFail,
    onWarn: options?.onWarn,
  });
}

function resolveLink(dir: string, href: string): string | null {
  const parts = dir ? dir.split("/") : [];
  for (const part of href.split("/")) {
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else if (part && part !== ".") {
      parts.push(part);
    }
  }
  return parts.length ? parts.join("/") : null;
}

function relativeLink(dir: string, target: string): string {
  const a = dir ? dir.split("/") : [];
  const b = target.split("/");
  let n = 0;
  while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++;
  return [...Array<string>(a.length - n).fill(".."), ...b.slice(n)].join("/");
}

function skipTicks(text: string, index: number): number {
  let open = index;
  while (text[open] === "`") open++;
  for (let j = open; j < text.length;) {
    if (text[j] !== "`") {
      j++;
      continue;
    }
    let end = j;
    while (text[end] === "`") end++;
    if (end - j === open - index) return end;
    j = end;
  }
  return open;
}

function parseDest(text: string, open: number): [number, number, number] | null {
  let i = open + 1;
  let ds: number;
  let de: number;
  const ws = () => { while (text[i] === " " || text[i] === "\t") i++; };
  ws();
  if (i >= text.length || text[i] === ")") return null;
  if (text[i] === "<") {
    ds = i++;
    while (i < text.length && text[i] !== ">") {
      if (text[i] === "<") return null;
      i += text[i] === "\\" ? 2 : 1;
    }
    if (i >= text.length) return null;
    de = ++i;
  } else {
    ds = i;
    let depth = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === "\\") { i += 2; continue; }
      if (c === " " || c === "\t") break;
      if (c === "(") depth++;
      else if (c === ")") {
        if (!depth) break;
        depth--;
      }
      i++;
    }
    if (depth || i === ds) return null;
    de = i;
  }
  ws();
  if (text[i] === '"' || text[i] === "'" || text[i] === "(") {
    const end = text[i++] === "(" ? ")" : text[i - 1];
    while (i < text.length && text[i] !== end) i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) return null;
    i++;
    ws();
  }
  return text[i] === ")" ? [ds, de, i] : null;
}

function parseDestination(raw: string): ParsedDestination | null {
  if (typeof raw !== "string" || /[\x00-\x1f]/.test(raw)) return null;
  const bounds = parseDest(`(${raw})`, 0);
  if (!bounds || bounds[0] !== 1 || bounds[1] !== raw.length + 1) return null;
  const ang = raw[0] === "<" && raw.endsWith(">");
  const href = ang ? raw.slice(1, -1) : raw;
  const at = href.search(/[?#]/);
  const part = at < 0 ? href : href.slice(0, at);
  let path = part;
  try { path = decodeURIComponent(part); } catch {}
  if (!path || /^[a-z][a-z0-9+.-]*:|^[#?/]|[\\\x00-\x1f]/i.test(path)) return null;
  return { ang, path, part, sub: at < 0 ? "" : href.slice(at) };
}

function relativeWikiPath(path: string): boolean {
  return /^\.\.?\/[^#|\\\[\]\x00-\x1f]+$/.test(path);
}

function validWikiPath(path: string): boolean {
  return path.length > 0 && !/[#|\\\[\]\x00-\x1f]/.test(path);
}

function wikiMatches(path: string | null, target: string): boolean {
  if (!path) return false;
  const lower = path.toLowerCase();
  const targetLower = target.toLowerCase();
  return lower === targetLower || `${lower}.md` === targetLower;
}

function parseFenceOpen(line: string): FenceOpen | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[1]!;
  const info = match[2] ?? "";
  if (marker[0] === "`" && info.includes("`")) return null;
  return { char: marker[0]!, length: marker.length };
}

function isFenceClose(line: string, open: FenceOpen): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return Boolean(match && match[1]![0] === open.char && match[1]!.length >= open.length);
}

function isMathFenceLine(line: string): boolean {
  return /^ {0,3}\$\$/.test(line);
}

function rewriteLine(
  line: string,
  fix: (raw: string, isWiki: boolean) => string,
  state: { rm: boolean },
): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (state.rm) {
      const close = line.indexOf("-->", i);
      if (close < 0) return out + line.slice(i);
      out += line.slice(i, close + 3);
      i = close + 3;
      state.rm = false;
      continue;
    }
    const ch = line[i]!;
    if (ch === "\\") {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "`") {
      const end = skipTicks(line, i);
      out += line.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "<" && line.startsWith("<!--", i)) {
      out += "<!--";
      i += 4;
      state.rm = true;
      continue;
    }
    const img = ch === "!" && line[i + 1] === "[";
    if (img || ch === "[") {
      const open = img ? i + 1 : i;
      let depth = 0;
      let close = -1;
      for (let j = open; j < line.length;) {
        const c = line[j]!;
        if (c === "\\") { j += 2; continue; }
        if (c === "`") { j = skipTicks(line, j); continue; }
        if (c === "[") depth++;
        else if (c === "]" && !--depth) { close = j; break; }
        j++;
      }
      if (line[open + 1] === "[" && close >= 0 && line[close - 1] === "]") {
        const start = open + 2;
        const wiki = line.slice(start, close - 1);
        if (!wiki.includes("[") && !wiki.includes("]")) {
          const target = wiki.split(/#|\\?\|/, 1)[0] ?? "";
          const replaced = validWikiPath(target) ? fix(target, true) : target;
          out += line.slice(i, start) + replaced + line.slice(start + target.length, close + 1);
          i = close + 1;
          continue;
        }
      }
      const dest = close >= 0 && line[close + 1] === "(" ? parseDest(line, close + 1) : null;
      if (dest) {
        const inner = line.slice(open + 1, close);
        const rewrittenInner = inner.includes("![") ? rewriteLine(inner, fix, { rm: false }) : inner;
        out += `${img ? "!" : ""}[${rewrittenInner}${line.slice(close, dest[0])}${fix(line.slice(dest[0], dest[1]), false)}${line.slice(dest[1], dest[2] + 1)}`;
        i = dest[2] + 1;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

function rewriteMarkdownBody(body: string, fix: (raw: string, isWiki: boolean) => string): string {
  const lines = body.split("\n");
  const state = { rm: false };
  let fence: FenceOpen | null = null;
  let fq = 0;
  let math = false;
  let indented = false;
  let blank = true;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const cr = raw.endsWith("\r") ? "\r" : "";
    const line = cr ? raw.slice(0, -1) : raw;
    const quoteMatch = /^(?: {0,3}> ?)+/.exec(line);
    const quoteDepth = quoteMatch ? (quoteMatch[0].match(/>/g) ?? []).length : 0;
    const rest = quoteMatch ? line.slice(quoteMatch[0].length) : line;
    const wasBlank = blank;
    blank = !rest.trim();
    if (!state.rm) {
      if (fence && quoteDepth < fq) fence = null;
      if (fence) {
        if (isFenceClose(rest, fence)) fence = null;
        continue;
      }
      const opened = parseFenceOpen(rest);
      if (opened) {
        fence = opened;
        fq = quoteDepth;
        continue;
      }
      if (math) {
        if (UNESCAPED_DOLLARS.test(rest)) math = false;
        continue;
      }
      if (isMathFenceLine(rest)) {
        if (!UNESCAPED_DOLLARS.test(rest.replace(/^ {0,3}\$\$/, ""))) math = true;
        continue;
      }
      indented = /^( {4}|\t)/.test(rest) && (indented || wasBlank) ? true : blank ? indented : false;
      if (indented && !blank) continue;
    }
    lines[i] = rewriteLine(line, fix, state) + cr;
  }
  return lines.join("\n");
}

function normalizeMoves(moves: readonly LinkMove[]): LinkMove[] {
  const out: LinkMove[] = [];
  for (const move of moves) {
    const from = normalizeVaultPath(move.from);
    const to = normalizeVaultPath(move.to);
    if (!from || !to || from === to) continue;
    out.push(move.folder ? { from, to, folder: true } : { from, to });
  }
  return out;
}

function matchesPrefix(path: string, prefix: string): boolean {
  if (path === prefix || (path.length > prefix.length && path.charCodeAt(prefix.length) === 47 && path.startsWith(prefix))) {
    return true;
  }
  const lp = path.toLowerCase();
  const lf = prefix.toLowerCase();
  return lp === lf || (lp.length > lf.length && lp.charCodeAt(lf.length) === 47 && lp.startsWith(lf));
}

function applyForwardMoves(path: string, moves: readonly LinkMove[]): string {
  let cur = path;
  for (const move of moves) {
    if (move.folder) {
      if (matchesPrefix(cur, move.from)) cur = move.to + cur.slice(move.from.length);
    } else if (cur === move.from || cur.toLowerCase() === move.from.toLowerCase()) {
      cur = move.to;
    }
  }
  return cur;
}

function applyReverseMoves(path: string, moves: readonly LinkMove[]): string {
  let cur = path;
  for (let i = moves.length - 1; i >= 0; i--) {
    const move = moves[i]!;
    if (move.folder) {
      if (matchesPrefix(cur, move.to)) cur = move.from + cur.slice(move.to.length);
    } else if (cur === move.to || cur.toLowerCase() === move.to.toLowerCase()) {
      cur = move.from;
    }
  }
  return cur;
}

interface PathIndex {
  readonly exact: ReadonlySet<string>;
  readonly lower: ReadonlyMap<string, string>;
  readonly byFileName: ReadonlyMap<string, readonly string[]>;
  readonly byNoteStem: ReadonlyMap<string, readonly string[]>;
}

function buildPathIndex(paths: Iterable<string>): PathIndex {
  const exact = new Set<string>();
  const lower = new Map<string, string>();
  const byFileName = new Map<string, string[]>();
  const byNoteStem = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const path of paths) {
    if (exact.has(path)) continue;
    exact.add(path);
    lower.set(path.toLowerCase(), path);
    const name = baseName(path);
    push(byFileName, name.toLowerCase(), path);
    if (/\.md$/i.test(name)) {
      push(byNoteStem, name.slice(0, -3).toLowerCase(), path);
    }
  }
  return { exact, lower, byFileName, byNoteStem };
}

function lookupPath(index: PathIndex, path: string): string | null {
  if (index.exact.has(path)) return path;
  return index.lower.get(path.toLowerCase()) ?? null;
}

function lookupSuffix(index: PathIndex, suffix: string, withMd: boolean): string | null {
  const bareSuffix = suffix.toLowerCase();
  const bareMd = withMd ? null : `${bareSuffix}.md`;
  const slashSuffix = `/${bareSuffix}`;
  const slashMd = bareMd === null ? null : `/${bareMd}`;
  let match: string | null = null;
  for (const candidate of index.exact) {
    const low = candidate.toLowerCase();
    const hit = low === bareSuffix
      || low.endsWith(slashSuffix)
      || (bareMd !== null && (low === bareMd || low.endsWith(slashMd!)));
    if (hit) {
      if (match !== null) return null;
      match = candidate;
    }
  }
  return match;
}

function shortestUniqueWiki(target: string, current: PathIndex, keepMd: boolean): string {
  const display = keepMd ? target : target.replace(/\.md$/i, "");
  const parts = display.split("/");
  for (let count = 1; count <= parts.length; count++) {
    const suffix = parts.slice(parts.length - count).join("/");
    if (count === 1) {
      const list = keepMd || !/\.md$/i.test(target)
        ? current.byFileName.get(suffix.toLowerCase())
        : current.byNoteStem.get(suffix.toLowerCase());
      if (list && list.length === 1 && list[0] === target) return suffix;
    } else {
      const found = lookupSuffix(current, suffix, keepMd || !/\.md$/i.test(target));
      if (found === target) return suffix;
    }
  }
  return display;
}

function encodeMarkdownDestination(dest: string, link: ParsedDestination): string {
  const enc = (/%(?!20)[0-9a-f]{2}/i.test(link.part) ? encodeURI(dest) : dest.replace(/ /g, "%20"))
    .replace(/#/g, "%23")
    .replace(/\?/g, "%3F");
  return link.ang || /[()<>\s]/.test(enc) ? `<${dest}${link.sub}>` : `${enc}${link.sub}`;
}

interface MovePlan {
  readonly moves: readonly LinkMove[];
  readonly current: PathIndex;
  readonly previous: PathIndex;
  forward(oldPath: string): string;
  reverse(newPath: string): string;
}

function createMovePlan(moves: readonly LinkMove[], vaultPaths: readonly string[]): MovePlan {
  const current = buildPathIndex(vaultPaths);
  const previousPaths = vaultPaths.map(path => applyReverseMoves(path, moves));
  const previous = buildPathIndex(previousPaths);
  return {
    moves,
    current,
    previous,
    forward: oldPath => applyForwardMoves(oldPath, moves),
    reverse: newPath => applyReverseMoves(newPath, moves),
  };
}

function createLinkFixer(
  plan: MovePlan,
  oldDir: string,
  newDir: string,
  onChange: (before: string, after: string) => void,
): (raw: string, isWiki: boolean) => string {
  return (raw: string, isWiki: boolean): string => {
    if (isWiki) {
      const hadMd = /\.md$/i.test(raw);
      if (relativeWikiPath(raw)) {
        const resolved = resolveLink(oldDir, raw);
        if (!resolved) return raw;
        const oldTarget = lookupPath(plan.previous, resolved)
          ?? (!hadMd ? lookupPath(plan.previous, `${resolved}.md`) : null);
        if (!oldTarget) return raw;
        const movedTarget = lookupPath(plan.current, plan.forward(oldTarget));
        if (!movedTarget) return raw;
        const now = resolveLink(newDir, raw);
        const unchanged = oldTarget === movedTarget
          ? wikiMatches(now, movedTarget)
          : now !== null && (now === movedTarget || (!hadMd && `${now}.md` === movedTarget));
        if (unchanged) return raw;
        const rel = relativeLink(newDir, movedTarget);
        let next = /^\.\.?\//.test(rel) ? rel : `./${rel}`;
        if (!hadMd) next = next.replace(/\.md$/i, "");
        if (!relativeWikiPath(next)) return raw;
        if (next !== raw) onChange(raw, next);
        return next;
      }

      if (raw.includes("/")) {
        const direct = lookupPath(plan.previous, raw)
          ?? (!hadMd ? lookupPath(plan.previous, `${raw}.md`) : null);
        const oldTarget = direct ?? lookupSuffix(plan.previous, raw, hadMd);
        if (!oldTarget) return raw;
        const movedTarget = lookupPath(plan.current, plan.forward(oldTarget));
        if (!movedTarget) return raw;
        if (movedTarget === oldTarget) {
          if (direct) return raw;
          if (lookupSuffix(plan.current, raw, hadMd) === movedTarget) return raw;
        }
        const next = direct
          ? (hadMd ? movedTarget : movedTarget.replace(/\.md$/i, ""))
          : shortestUniqueWiki(movedTarget, plan.current, hadMd);
        if (next !== raw) onChange(raw, next);
        return next;
      }

      const lowerRaw = raw.toLowerCase();
      const prevCandidates = hadMd
        ? plan.previous.byFileName.get(lowerRaw)
        : (plan.previous.byNoteStem.get(lowerRaw) ?? plan.previous.byFileName.get(lowerRaw));
      if (!prevCandidates?.length) return raw;
      let oldTarget: string | null = null;
      const wasUnique = prevCandidates.length === 1;
      if (wasUnique) {
        oldTarget = prevCandidates[0]!;
      } else {
        const sameDir = prevCandidates.find(p => parentOf(p).toLowerCase() === oldDir.toLowerCase());
        if (sameDir && plan.forward(sameDir) !== sameDir) oldTarget = sameDir;
      }
      if (!oldTarget) return raw;
      const movedTarget = lookupPath(plan.current, plan.forward(oldTarget));
      if (!movedTarget) return raw;
      const oldDisplay = hadMd || !/\.md$/i.test(oldTarget) ? baseName(oldTarget) : baseName(oldTarget).slice(0, -3);
      const newDisplay = hadMd || !/\.md$/i.test(movedTarget) ? baseName(movedTarget) : baseName(movedTarget).slice(0, -3);
      const currCandidates = hadMd || !/\.md$/i.test(movedTarget)
        ? plan.current.byFileName.get(newDisplay.toLowerCase())
        : plan.current.byNoteStem.get(newDisplay.toLowerCase());
      const nowUnique = currCandidates?.length === 1 && currCandidates[0] === movedTarget;
      if (oldTarget === movedTarget && (!wasUnique || nowUnique)) return raw;
      if (oldDisplay === newDisplay && nowUnique) return raw;
      const next = nowUnique ? newDisplay : shortestUniqueWiki(movedTarget, plan.current, hadMd);
      if (next !== raw) onChange(raw, next);
      return next;
    }

    const link = parseDestination(raw);
    if (!link) return raw;
    const hadMd = /\.md$/i.test(link.path);
    const explicitRelative = /^\.\.?\//.test(link.path);
    const resolvedRel = resolveLink(oldDir, link.path);
    const relTarget = resolvedRel
      ? (lookupPath(plan.previous, resolvedRel) ?? (!hadMd ? lookupPath(plan.previous, `${resolvedRel}.md`) : null))
      : null;
    const absTarget = !relTarget && !explicitRelative
      ? (lookupPath(plan.previous, link.path) ?? (!hadMd ? lookupPath(plan.previous, `${link.path}.md`) : null))
      : null;
    const oldTarget = relTarget ?? absTarget;
    if (!oldTarget) return raw;
    const movedTarget = lookupPath(plan.current, plan.forward(oldTarget));
    if (!movedTarget) return raw;
    const stripMd = !hadMd && /\.md$/i.test(movedTarget);

    if (absTarget && !relTarget) {
      if (movedTarget === oldTarget) return raw;
      const dest = stripMd ? movedTarget.replace(/\.md$/i, "") : movedTarget;
      const next = encodeMarkdownDestination(dest, link);
      if (next !== raw) onChange(raw, next);
      return next;
    }

    const now = resolveLink(newDir, link.path);
    const unchanged = oldTarget === movedTarget
      ? now !== null && (now.toLowerCase() === movedTarget.toLowerCase() || (stripMd && `${now}.md`.toLowerCase() === movedTarget.toLowerCase()))
      : now !== null && (now === movedTarget || (stripMd && `${now}.md` === movedTarget));
    if (unchanged) return raw;
    const rel = relativeLink(newDir, movedTarget);
    const dest = stripMd ? rel.replace(/\.md$/i, "") : rel;
    const next = encodeMarkdownDestination(dest, link);
    if (next !== raw) onChange(raw, next);
    return next;
  };
}

function rewriteFrontmatterValues(
  value: unknown,
  prefixKey: string,
  fix: (raw: string, isWiki: boolean) => string,
  onChange: (key: string, before: string, after: string) => void,
): { readonly value: unknown; readonly changed: boolean } {
  if (typeof value === "string") {
    const next = rewriteLine(value, fix, { rm: false });
    if (next !== value) {
      onChange(prefixKey, value, next);
      return { value: next, changed: true };
    }
    return { value, changed: false };
  }
  if (Array.isArray(value)) {
    let changed = false;
    for (let i = 0; i < value.length; i++) {
      const key = prefixKey ? `${prefixKey}.${i}` : String(i);
      const res = rewriteFrontmatterValues(value[i], key, fix, onChange);
      if (res.changed) {
        value[i] = res.value;
        changed = true;
      }
    }
    return { value, changed };
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    let changed = false;
    for (const key of Object.keys(record)) {
      if (PROTO_KEYS.has(key)) continue;
      const fullKey = prefixKey ? `${prefixKey}.${key}` : key;
      const res = rewriteFrontmatterValues(record[key], fullKey, fix, onChange);
      if (res.changed) {
        record[key] = res.value;
        changed = true;
      }
    }
    return { value, changed };
  }
  return { value, changed: false };
}

interface NoteMoveRewrite {
  readonly raw: string;
  readonly links: RepairedLink[];
}

function rewriteNoteForMoves(
  raw: string,
  oldPath: string,
  newPath: string,
  plan: MovePlan,
  host: LinkGuardHost,
): NoteMoveRewrite {
  const text = bare(raw);
  const bom = raw.slice(0, raw.length - text.length);
  const getInfo = host.getFrontMatterInfo ?? defaultFrontMatterInfo;
  const info = getInfo(text);
  const prefix = info.exists ? text.slice(0, info.contentStart) : "";
  const body = info.exists ? text.slice(info.contentStart) : text;

  let fmData: unknown = null;
  if (info.exists && host.parseYaml) {
    try {
      fmData = host.parseYaml(info.frontmatter);
    } catch {
      fmData = null;
    }
  }
  const orbitKind = fmData && typeof fmData === "object" && has(fmData, "orbit_kind")
    ? String((fmData as Record<string, unknown>)["orbit_kind"] ?? "")
    : "";
  if (/^(?:tasks|personal-(?:tasks|board))$/.test(orbitKind) || MANAGED_PAGE.test(body)) {
    return { raw, links: [] };
  }

  const oldDir = parentOf(oldPath);
  const newDir = parentOf(newPath);
  const links: RepairedLink[] = [];
  let bodyIndex = 0;

  let nextPrefix = prefix;
  if (info.exists && fmData && typeof fmData === "object" && host.stringifyYaml) {
    const fmFix = createLinkFixer(plan, oldDir, newDir, () => {});
    const fmRes = rewriteFrontmatterValues(fmData, "", fmFix, (key, before, after) => {
      links.push({ key, before, after });
    });
    if (fmRes.changed) {
      nextPrefix = text.slice(0, info.from)
        + host.stringifyYaml(fmData).replace(/\n/g, lineEnd(text))
        + text.slice(info.to, info.contentStart);
    }
  }

  const bodyFix = createLinkFixer(plan, oldDir, newDir, (before, after) => {
    links.push({ n: bodyIndex++, before, after });
  });
  const nextBody = rewriteMarkdownBody(body, bodyFix);

  if (nextPrefix === prefix && nextBody === body) {
    return { raw, links: [] };
  }
  return { raw: bom + nextPrefix + nextBody, links };
}

function rewriteCanvasForMoves(
  raw: string,
  oldPath: string,
  newPath: string,
  plan: MovePlan,
): NoteMoveRewrite {
  const canvas = JSON.parse(raw) as {
    nodes?: Array<{ id?: unknown; type?: unknown; file?: unknown; text?: unknown }>;
  };
  const oldDir = parentOf(oldPath);
  const newDir = parentOf(newPath);
  const links: RepairedLink[] = [];
  let changed = false;

  for (const node of canvas?.nodes ?? []) {
    if (!node || typeof node !== "object") continue;
    const cardId = typeof node.id === "string" ? node.id : undefined;
    if (node.type === "file" && typeof node.file === "string") {
      const normalized = normalizeVaultPath(node.file);
      const oldTarget = lookupPath(plan.previous, normalized) ?? normalized;
      const movedTarget = lookupPath(plan.current, plan.forward(oldTarget));
      if (movedTarget && movedTarget !== node.file) {
        const before = node.file;
        node.file = movedTarget;
        changed = true;
        links.push(cardId === undefined ? { before, after: movedTarget } : { card: cardId, before, after: movedTarget });
      }
    } else if (node.type === "text" && typeof node.text === "string") {
      const fix = createLinkFixer(plan, oldDir, newDir, (before, after) => {
        links.push(cardId === undefined ? { before, after } : { card: cardId, before, after });
      });
      const nextText = rewriteMarkdownBody(node.text, fix);
      if (nextText !== node.text) {
        node.text = nextText;
        changed = true;
      }
    }
  }

  return { raw: changed ? formatJson(canvas, raw) : raw, links };
}

function unrepairedFromLinks(
  path: string,
  links: readonly RepairedLink[],
  reason: UnrepairedLinkReason,
  error?: unknown,
): UnrepairedLink[] {
  if (!links.length) {
    return [{ path, original: "", reason, ...(error !== undefined ? { error } : {}) }];
  }
  return links.map(link => ({
    path,
    original: link.before,
    reason,
    ...(link.key !== undefined ? { key: link.key } : {}),
    ...(link.card !== undefined ? { card: link.card } : {}),
    ...(error !== undefined ? { error } : {}),
  }));
}

export async function updateLinks(
  app: App,
  moves: readonly LinkMove[],
  options?: UpdateLinksOptions,
): Promise<UpdateLinksResult> {
  const normalizedMoves = normalizeMoves(moves);
  if (!normalizedMoves.length) {
    return { changed: [], unrepaired: [], skipped: [], failed: [] };
  }
  const vault = app.vault as unknown as InternalVault;
  const host = resolveHost(app, options?.host);
  const pages = resolvePages(app, options?.pages);
  const excluded = resolveExcluded(app, options?.excluded);
  const origin = options?.origin ?? DEFAULT_ORIGIN;
  const signal = options?.signal ?? new AbortController().signal;

  const vaultFiles = vault.getFiles ? vault.getFiles() : [];
  const vaultPaths = vaultFiles.map(file => normalizeVaultPath(file.path));
  const plan = createMovePlan(normalizedMoves, vaultPaths);

  const scopeSet = options?.notes !== undefined
    ? new Set([...options.notes].map(normalizeVaultPath).filter(Boolean))
    : null;
  const candidates: TFile[] = [];
  if (scopeSet !== null) {
    for (const path of scopeSet) {
      const file = vault.getAbstractFileByPath(path);
      if (isFile(file)) candidates.push(file);
    }
  } else {
    for (const file of vaultFiles) {
      if (NOTE_EXT.test(file.extension) || file.extension.toLowerCase() === "canvas") {
        candidates.push(file);
      }
    }
  }

  const changed: RepairedNote[] = [];
  const unrepaired: UnrepairedLink[] = [];
  const skipped: string[] = [];
  const stale: string[] = [];
  const failed: { readonly path: string; readonly error: unknown }[] = [];

  for (const file of candidates) {
    const path = normalizeVaultPath(file.path);
    const oldPath = plan.reverse(path);
    const isCanvas = file.extension.toLowerCase() === "canvas";
    const isNote = !isCanvas && NOTE_EXT.test(file.extension);
    if (!isCanvas && !isNote) continue;

    if (signal.aborted) {
      let pending: RepairedLink[] = [];
      const openPanes = isNote && pages ? pages.panes(path) : [];
      if (openPanes.length > 0) {
        pending = rewriteNoteForMoves(openPanes[0]!.state.doc.toString(), oldPath, path, plan, host).links;
      } else if (vault.read) {
        try {
          const sample = await vault.read(file);
          pending = (isCanvas
            ? rewriteCanvasForMoves(sample, oldPath, path, plan)
            : rewriteNoteForMoves(sample, oldPath, path, plan, host)).links;
        } catch {
          pending = [];
        }
      }
      if (pending.length) {
        skipped.push(path);
        stale.push(path);
        unrepaired.push(...unrepairedFromLinks(path, pending, "aborted"));
      }
      continue;
    }

    const openPanes = isNote && pages ? pages.panes(path) : [];
    if (isNote && openPanes.length > 0 && pages) {
      let preview: NoteMoveRewrite = { raw: "", links: [] };
      for (const pane of openPanes) {
        const candidate = rewriteNoteForMoves(pane.state.doc.toString(), oldPath, path, plan, host);
        if (candidate.links.length) {
          preview = candidate;
          break;
        }
      }
      if (!preview.links.length) continue;
      if (excluded?.(path)) {
        skipped.push(path);
        stale.push(path);
        unrepaired.push(...unrepairedFromLinks(path, preview.links, "excluded"));
        continue;
      }
      try {
        const turnResult = await pages.turn(path, origin, now => {
          const attempt = rewriteNoteForMoves(now.raw, oldPath, path, plan, host);
          const wantsWrite = attempt.raw !== now.raw;
          return {
            write: wantsWrite ? attempt.raw : null,
            then: saved => ({ attempt, wantsWrite, saved }),
          };
        }, signal);
        if (turnResult === null) {
          if (!signal.aborted && !vault.getAbstractFileByPath(path)) continue;
          const reason: UnrepairedLinkReason = signal.aborted ? "aborted" : "clash";
          skipped.push(path);
          stale.push(path);
          unrepaired.push(...unrepairedFromLinks(path, preview.links, reason));
          continue;
        }
        if (turnResult.wantsWrite && !turnResult.saved) {
          skipped.push(path);
          stale.push(path);
          unrepaired.push(...unrepairedFromLinks(path, turnResult.attempt.links, "clash"));
          continue;
        }
        if (turnResult.attempt.links.length) {
          changed.push({ path, links: turnResult.attempt.links });
        }
      } catch (error) {
        const code = errorCode(error);
        if (code === "ENOENT") continue;
        if (code === "forbidden") {
          skipped.push(path);
          stale.push(path);
          unrepaired.push(...unrepairedFromLinks(path, preview.links, "excluded"));
          continue;
        }
        failed.push({ path, error });
        unrepaired.push(...unrepairedFromLinks(path, preview.links, "failed", error));
      }
      continue;
    }

    let previewLinks: RepairedLink[] | null = null;
    if (vault.read) {
      try {
        const sample = await vault.read(file);
        const preview = isCanvas
          ? rewriteCanvasForMoves(sample, oldPath, path, plan)
          : rewriteNoteForMoves(sample, oldPath, path, plan, host);
        if (!preview.links.length) continue;
        previewLinks = preview.links;
      } catch (error) {
        if (errorCode(error) === "ENOENT") continue;
        failed.push({ path, error });
        unrepaired.push({ path, original: "", reason: "failed", error });
        continue;
      }
    }

    if (isNote && excluded?.(path)) {
      skipped.push(path);
      stale.push(path);
      unrepaired.push(...unrepairedFromLinks(path, previewLinks ?? [], "excluded"));
      continue;
    }

    let applied: NoteMoveRewrite | null = null;
    try {
      await vault.process(file, raw => {
        applied = isCanvas
          ? rewriteCanvasForMoves(raw, oldPath, path, plan)
          : rewriteNoteForMoves(raw, oldPath, path, plan, host);
        return applied.raw;
      });
    } catch (error) {
      const code = errorCode(error);
      if (code === "ENOENT") continue;
      if (code === "forbidden") {
        skipped.push(path);
        stale.push(path);
        unrepaired.push(...unrepairedFromLinks(path, previewLinks ?? [], "excluded"));
        continue;
      }
      failed.push({ path, error });
      unrepaired.push(...unrepairedFromLinks(path, previewLinks ?? [], "failed", error));
      continue;
    }

    if (applied && (applied as NoteMoveRewrite).links.length) {
      changed.push({ path, links: (applied as NoteMoveRewrite).links });
    }
  }

  return finalizeOutcome(host, changed, unrepaired, skipped, stale, failed, {
    notify: options?.notify,
    throwOnFail: false,
    onWarn: options?.onWarn,
  });
}

export function installLinkGuard(app: App, options?: LinkGuardOptions): () => void {
  const cache = app?.metadataCache as unknown as InternalMetadataCache | undefined;
  const original = cache?.updateInternalLinks;
  if (typeof original !== "function") {
    options?.onWarn?.("links.guard-unavailable", {});
    return () => {};
  }
  const own = has(cache, "updateInternalLinks");
  const context: InstalledContext = {
    host: options?.host,
    pages: options?.pages,
    excluded: options?.excluded,
  };
  installedContexts.set(app, context);
  let on = true;
  const guard = function (this: unknown, updates: unknown, ...rest: unknown[]) {
    if (on && isLinkUpdateMap(updates)) {
      return applyLinkUpdates(app, updates, {
        pages: options?.pages,
        signal: options?.signal,
        excluded: options?.excluded,
        host: options?.host,
        onWarn: options?.onWarn,
        notify: true,
        throwOnFail: true,
      }).then(() => undefined);
    }
    return original.call(this, updates, ...rest);
  };
  cache!.updateInternalLinks = guard;

  const dispose = () => {
    if (!on) return;
    on = false;
    options?.signal?.removeEventListener("abort", dispose);
    if (installedContexts.get(app) === context) installedContexts.delete(app);
    if (cache!.updateInternalLinks !== guard) return;
    if (own) cache!.updateInternalLinks = original;
    else delete cache!.updateInternalLinks;
  };
  options?.signal?.addEventListener("abort", dispose, { once: true });
  return dispose;
}
