import type { App, CachedMetadata, FrontMatterInfo, TAbstractFile, TFile } from "obsidian";
import type { Origin, Pages } from "../../kernel/index.ts";
import { turnForRename } from "../pages/contract.ts";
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
  readonly n?: number;
  readonly card?: string;
  readonly fileCard?: boolean;
}

export type LinkUpdateMap = ReadonlyMap<string, readonly LinkUpdate[]>;

export type UnrepairedLinkReason = "changed" | "missing-card" | "clash" | "excluded" | "aborted" | "failed" | "unsupported";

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

export interface UpdateLinksOptions extends Omit<ApplyLinkUpdatesOptions, "throwOnFail"> {
  readonly remembered: readonly RememberedNote[];
  readonly notes?: readonly string[] | ReadonlySet<string> | undefined;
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
  computeMetadataAsync?(data: ArrayBuffer): Promise<CachedMetadata>;
  getLinkpathDest?(link: string, path: string): TFile[];
  fileCache?: Record<string, { mtime: number; size: number }>;
  updateInternalLinks?: (updates: unknown, ...rest: unknown[]) => unknown;
  linkUpdaters?: Record<string, CanvasUpdater | undefined>;
}

function metadata(app: App): App["metadataCache"] & InternalMetadataCache {
  return app.metadataCache;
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

const NOTICE_MS = 12_000;
const NAMED_PAGES = 5;
const LOGGED_PAGES = 20;
const DEFAULT_ORIGIN: Origin = { is: "other" };
const PROTO_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const FRONT_MATTER = /^---\r?\n/;
const FRONT_MATTER_END = /\n(---[ \t]*)(\r?\n|$)/;
class LinkGuards {
  readonly #installed = new WeakMap<App, InstalledContext>();

  get(app: App): InstalledContext | undefined { return this.#installed.get(app); }

  install(app: App, context: InstalledContext): () => void {
    this.#installed.set(app, context);
    return () => {
      if (this.#installed.get(app) === context) this.#installed.delete(app);
    };
  }
}

const installedContexts = new LinkGuards();

function has(obj: unknown, key: string): boolean {
  return obj !== null && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
}

function bare(raw: string): string {
  return raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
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
    ? `有 ${count} 篇笔记的部分链接未能更新，请检查：${paths}`
    : `Some links could not be updated in ${count} note(s). Check: ${paths}`;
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
    getFrontMatterInfo: explicit.getFrontMatterInfo ?? installed.getFrontMatterInfo,
    notice: explicit.notice ?? installed.notice,
    language: explicit.language ?? installed.language,
  };
}

function resolvePages(app: App, explicit?: Pages | (() => Pages | undefined)): Pages | undefined {
  const source = explicit ?? installedContexts.get(app)?.pages;
  return typeof source === "function" ? source() : source;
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
  const parse = (yaml: string) => {
    try { return host.parseYaml?.(yaml); }
    catch { return undefined; }
  };
  let yaml = info.frontmatter;
  let data = info.exists ? parse(yaml) : undefined;
  for (const { reference, change } of updates) {
    const keys = reference.key.split(".");
    const before = reference.original;
    if (!before || valueAt(data, keys) !== before) {
      skip(reference, "changed");
      continue;
    }
    let applied = false;
    for (let i = yaml.indexOf(before); i >= 0; i = yaml.indexOf(before, i + before.length)) {
      const quote = yaml[i - 1];
      const value = quote === '"' ? JSON.stringify(change).slice(1, -1) : quote === "'" ? change.replaceAll("'", "''") : change;
      const next = yaml.slice(0, i) + value + yaml.slice(i + before.length);
      const parsed = parse(next);
      if (valueAt(parsed, keys) !== change) continue;
      data = parsed;
      yaml = next;
      applied = true;
      onApplied(reference.key, before, change);
      break;
    }
    if (!applied) skip(reference, "changed");
  }
  return yaml === info.frontmatter ? text : text.slice(0, info.from) + yaml + text.slice(info.to);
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
  for (const { reference, change, n } of updates) {
    if (isTextRef(reference)) {
      const at = reference.position.start.offset;
      if (n !== undefined && text.lastIndexOf("<!-- orbit-tasks:begin -->", at) > text.lastIndexOf("<!-- orbit-tasks:end -->", at)) continue;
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

interface CanvasNode {
  id: string;
  type: string;
  file?: string;
  text?: string;
}

interface CanvasView {
  file?: TFile;
  getViewData(): string;
  save(): Promise<void>;
  canvas: {
    nodes: Map<string, { setText?(text: string): void; setData?(node: CanvasNode): void }>;
    requestSave?(): void;
  };
}

function isCanvasView(view: unknown): view is CanvasView {
  return typeof view === "object" && view !== null &&
    "getViewData" in view && typeof view.getViewData === "function" &&
    "save" in view && typeof view.save === "function" &&
    "canvas" in view && typeof view.canvas === "object" && view.canvas !== null && "nodes" in view.canvas;
}

function canvasViews(app: App, path?: string): CanvasView[] {
  return (app.workspace?.getLeavesOfType?.("canvas") ?? [])
    .flatMap(({ view }) => isCanvasView(view) && view.file && (!path || view.file.path === path) ? [view] : []);
}

function canvasNodes(raw: string): CanvasNode[] {
  const canvas = JSON.parse(raw) as { nodes?: CanvasNode[] };
  if (!Array.isArray(canvas.nodes)) throw new Error("Missing canvas nodes");
  return canvas.nodes;
}

function rewriteCanvasUpdates(
  raw: string,
  updates: readonly LinkUpdate[],
  cardOf: WeakMap<object, string | undefined> | undefined,
  host: LinkGuardHost,
): RewritePassResult {
  const canvas = JSON.parse(raw) as { nodes: CanvasNode[] };
  const files = new Map<string, CanvasNode>();
  const cards = new Map<string, { id: string; text: string }>();
  for (const node of canvas.nodes) {
    if (node?.type === "file") files.set(node.id, node);
    if (node && node.type === "text" && typeof node.id === "string" && typeof node.text === "string") {
      cards.set(node.id, node as { id: string; text: string });
    }
  }
  const ofCard = new Map<{ id: string; text: string }, LinkUpdate[]>();
  const repaired: RepairedLink[] = [];
  const missed: { readonly reference: LinkReference; readonly reason: UnrepairedLinkReason; readonly card?: string }[] = [];
  for (const update of updates) {
    if (!isTextRef(update.reference) && !isPropertyRef(update.reference)) continue;
    const cardId = update.card ?? cardOf?.get?.(update.reference);
    if (update.fileCard && cardId !== undefined) {
      const node = files.get(cardId);
      if (node?.file === update.reference.original) {
        repaired.push({ card: cardId, before: node.file, after: update.change });
        node.file = update.change;
      } else if (node?.file !== update.change) {
        missed.push({ card: cardId, reference: update.reference, reason: node ? "changed" : "missing-card" });
      }
      continue;
    }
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
  let changed = repaired.length > 0;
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

async function writeCanvas(
  app: App, file: TFile, list: readonly LinkUpdate[], updater: CanvasUpdater | null | undefined, host: LinkGuardHost,
): Promise<RewritePassResult> {
  const write = (raw: string) => rewriteCanvasUpdates(raw, list, updater?.canvas?.index?.refNodeIds, host);
  const views = canvasViews(app, file.path);
  if (!views.length) {
    let pass!: RewritePassResult;
    await app.vault.process(file, raw => {
      if (canvasViews(app, file.path).length) throw new Error("Canvas opened during link repair");
      pass = write(raw);
      return pass.raw;
    });
    return pass;
  }
  const [view] = views;
  const raw = view!.getViewData();
  if (views.some(other => other.getViewData() !== raw)) throw new Error("Canvas views have different edits");
  const pass = write(raw);
  if (pass.raw !== raw) {
    const changed = new Set(pass.repaired.map(link => link.card));
    const edits = canvasNodes(pass.raw).filter(node => changed.has(node.id));
    const changes: (() => void)[] = [];
    for (const open of views) {
      for (const node of edits) {
        const live = open.canvas.nodes.get(node.id);
        if (node.type === "text" && live?.setText) changes.push(() => live.setText!(node.text!));
        else if (node.type === "file" && live?.setData) changes.push(() => live.setData!(node));
        else throw new Error("Canvas card unavailable");
      }
    }
    for (const apply of changes) apply();
    for (const open of views) open.canvas.requestSave?.();
    await view!.save();
  }
  return pass;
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

export function applyLinkUpdates(
  app: App, updates: LinkUpdateMap, options?: ApplyLinkUpdatesOptions,
): Promise<UpdateLinksResult> {
  return writeUpdates(app, updates, options, () => false);
}

async function writeUpdates(
  app: App, updates: LinkUpdateMap, options: ApplyLinkUpdatesOptions | undefined, followsMove: (path: string) => boolean,
): Promise<UpdateLinksResult> {
  const { vault } = app;
  const cache = metadata(app);
  const host = resolveHost(app, options?.host);
  const pages = resolvePages(app, options?.pages);
  const protectedPath = installedContexts.get(app)?.excluded;
  const excluded = (path: string) => protectedPath?.(path) || options?.excluded?.(path);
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
    const isCanvas = file.extension === "canvas";
    const isNote = !updater && !isCanvas;

    const rename = followsMove(path);
    if (!rename && excluded(path)) {
      skipped.push(path);
      stale.push(path);
      for (const item of list) unrepaired.push(toUnrepaired(path, item.reference, "excluded"));
      continue;
    }

    let pass: RewritePassResult | null = null;
    try {
      if (isNote && pages && pages.panes(path).length > 0) {
        const turnResult = await turnForRename(pages, rename, path, origin, now => {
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
      } else if (isCanvas) {
        pass = await writeCanvas(app, file, list, updater, host);
      } else if (isNote) {
        await vault.process(file, raw => {
          pass = rewriteNoteUpdates(raw, list, host);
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

interface IndexedLink {
  readonly n: number;
  readonly reference: LinkReference;
  readonly card?: string;
  readonly fileCard?: boolean;
}

interface RememberedLink extends IndexedLink {
  readonly target: string;
}

export interface RememberedNote {
  readonly path: string;
  readonly links: readonly RememberedLink[];
}

function indexed(metadata: CachedMetadata, card?: string): IndexedLink[] {
  const kind = metadata.frontmatter?.orbit_kind;
  if (typeof kind === "string" && /^(?:tasks|personal-(?:tasks|board))$/.test(kind)) return [];
  const links: IndexedLink[] = [];
  let markdown = 0, wiki = -1;
  const body = [...metadata.links ?? [], ...metadata.embeds ?? []]
    .sort((a, b) => a.position.start.offset - b.position.start.offset);
  for (const { original, link, position } of body) {
    const n = /^!?\[\[/.test(original) ? wiki-- : markdown++;
    const reference = { original, link, position: { start: { offset: position.start.offset }, end: { offset: position.end.offset } } };
    links.push(card === undefined ? { n, reference } : { n, reference, card });
  }
  for (const { original, link, key } of metadata.frontmatterLinks ?? []) {
    links.push({ n: wiki--, reference: { original, link, key }, ...(card === undefined ? {} : { card }) });
  }
  return links;
}

async function references(app: App, file: TFile, pages: Pages | undefined): Promise<IndexedLink[]> {
  const index = metadata(app);
  const compute = (text: string) => {
    if (!index.computeMetadataAsync) throw new Error("Obsidian cannot index the current note");
    return index.computeMetadataAsync(new TextEncoder().encode(bare(text)).buffer);
  };
  if (file.extension === "canvas") {
    const view = canvasViews(app, file.path)[0];
    const nodes = canvasNodes(view ? view.getViewData() : await app.vault.read(file));
    const links: IndexedLink[] = [];
    for (const node of nodes) {
      if (node.type === "file" && node.file) {
        links.push({ card: node.id, fileCard: true, n: 0, reference: { key: "file", original: node.file, link: node.file } });
      } else if (node.type === "text" && node.text) {
        links.push(...indexed(await compute(node.text), node.id));
      }
    }
    return links;
  }
  const pane = pages?.panes(file.path)[0];
  if (pane) return indexed(await compute(pane.state.doc.toString()));
  const cache = app.metadataCache.getFileCache(file);
  const stat = index.fileCache?.[file.path];
  if (cache && (!stat || stat.mtime === file.stat.mtime && stat.size === file.stat.size)) return indexed(cache);
  return indexed(await compute(await app.vault.read(file)));
}

function linkPath(ref: LinkReference): string {
  return ref.link?.split("#", 1)[0] ?? "";
}

function destination(app: App, source: string, link: string): string | undefined {
  return link ? app.metadataCache.getFirstLinkpathDest(link, source)?.path : undefined;
}

export async function rememberLinks(
  app: App, notes?: readonly string[] | ReadonlySet<string>,
): Promise<readonly RememberedNote[]> {
  const pages = resolvePages(app);
  const files = notes ? [...new Set(notes)].map(path => app.vault.getAbstractFileByPath(normalizeVaultPath(path))) : app.vault.getFiles();
  const kept: RememberedNote[] = [];
  for (const file of files) {
    if (!isFile(file) || !/^(md|markdown|canvas)$/i.test(file.extension)) continue;
    const path = file.path;
    const links: RememberedLink[] = [];
    for (const item of await references(app, file, pages)) {
      const target = item.fileCard ? item.reference.original : destination(app, path, linkPath(item.reference));
      if (target) links.push({ ...item, target });
    }
    if (links.length) kept.push({ path, links });
  }
  return kept;
}

function movedPaths(moves: readonly LinkMove[]): (path: string) => string {
  const steps = moves.map(({ from, to, folder }) => ({ from: normalizeVaultPath(from), to: normalizeVaultPath(to), folder }))
    .filter(move => move.from && move.to && move.from !== move.to);
  const pairs = new Set(steps.map(step => step.from + "\0" + step.to));
  const known = new Map<string, string>();
  return path => {
    const was = known.get(path);
    if (was !== undefined) return was;
    let now = path;
    for (const { from, to, folder } of steps) {
      if (now !== from && !(folder && now.startsWith(from + "/"))) continue;
      now = to + now.slice(from.length);
      if (pairs.has(to + "\0" + from)) break;
    }
    known.set(path, now);
    return now;
  };
}

function relativeLink(dir: string, target: string): string {
  const a = dir ? dir.split("/") : [];
  const b = target.split("/");
  let n = 0;
  while (n < a.length && n < b.length - 1 && a[n] === b[n]) n++;
  return [...Array<string>(a.length - n).fill(".."), ...b.slice(n)].join("/");
}

function spellPath(app: App, oldSource: string, source: string, kept: RememberedLink, target: string): string | undefined {
  const was = linkPath(kept.reference);
  const noExt = /\.md$/i.test(kept.target) && !/\.md$/i.test(was);
  const before = noExt ? kept.target.slice(0, -3) : kept.target;
  const after = noExt ? target.replace(/\.md$/i, "") : target;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const relative = /^\.\.?\//.test(was) || kept.n >= 0 && same(relativeLink(parentOf(oldSource), before), was);
  const right = (candidate: string) => destination(app, source, candidate) === target;
  if (relative) {
    let path = relativeLink(parentOf(source), after);
    if ((kept.n < 0 || was.startsWith("./")) && !path.startsWith("../")) path = "./" + path;
    return right(path) ? path : undefined;
  }
  if (oldSource !== source && before === after && right(was)) return was;
  if (was.startsWith("/")) return right("/" + after) ? "/" + after : undefined;
  if (!was.includes("/") || !same(was, before)) {
    const suffix = after.split("/").slice(-was.split("/").length).join("/");
    const index = metadata(app);
    if (right(suffix) && (index.getLinkpathDest?.(suffix, source).length ?? 1) === 1) return suffix;
  }
  return right(after) ? after : undefined;
}

function respell(item: RememberedLink, path: string): string | undefined {
  const { original } = item.reference;
  if (item.fileCard) return path;
  if (/[#\r\n]/.test(path)) return undefined;
  if (item.n < 0) {
    if (/[|[\]\\]/.test(path)) return undefined;
    const start = original.startsWith("!") ? 3 : 2;
    const was = linkPath(item.reference);
    return original.startsWith(was, start) ? original.slice(0, start) + path + original.slice(start + was.length) : undefined;
  }
  const match = /\]\(\s*(<[^>\n]*>|[^\s\[\]]*?)(?=\s*(?:["'][^\n]*["'])?\)$)/.exec(original);
  if (!match) return undefined;
  const token = match[1]!;
  const at = match.index + match[0].length - token.length;
  const angle = token.startsWith("<");
  const inside = angle ? token.slice(1, -1) : token;
  const hash = inside.indexOf("#");
  const old = hash < 0 ? inside : inside.slice(0, hash);
  const useAngle = angle || !old.includes("%") && /[\s()]/.test(path);
  const encoded = useAngle ? path.replaceAll("%", "%25").replaceAll(">", "%3E").replaceAll("<", "%3C") : encodeURI(path);
  const next = encoded + (hash < 0 ? "" : inside.slice(hash));
  return original.slice(0, at) + (useAngle ? "<" + next + ">" : next) + original.slice(at + token.length);
}

function slots(links: readonly IndexedLink[], current: readonly IndexedLink[]) {
  const at = (item: IndexedLink) => JSON.stringify([item.card, isPropertyRef(item.reference) ? item.reference.key : item.n]);
  const bySlot = new Map(current.map(item => [at(item), item]));
  const occurrences = (items: readonly IndexedLink[]) => {
    const groups = new Map<string, IndexedLink[]>();
    for (const item of items) {
      if (isPropertyRef(item.reference)) continue;
      const key = JSON.stringify([item.card, item.reference.original]);
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    return groups;
  };
  const shifted = new Map<IndexedLink, IndexedLink>();
  const now = occurrences(current);
  for (const [key, before] of occurrences(links)) {
    const after = now.get(key);
    if (after?.length === before.length) before.forEach((item, i) => shifted.set(item, after[i]!));
  }
  return (kept: IndexedLink, change: string) => {
    const match = bySlot.get(at(kept));
    if (match?.reference.original === change || match?.reference.original === kept.reference.original) return match;
    return shifted.get(kept);
  };
}

export function linkMatchesTarget(app: App, source: string, raw: string, expected: string, fileCard = false): boolean {
  if (fileCard) return normalizeVaultPath(raw) === normalizeVaultPath(expected);
  let target: string | undefined;
  if (raw.startsWith("[[") || raw.startsWith("![[")) {
    const start = raw.startsWith("!") ? 3 : 2;
    const end = raw.endsWith("]]") ? raw.length - 2 : raw.length;
    const body = raw.slice(start, end);
    target = body.split("|", 1)[0]!.split("#", 1)[0]!;
  } else {
    const match = /\]\(\s*(<[^>\n]*>|[^\s\[\]]*?)(?=\s*(?:["'][^\n]*["'])?\)$)/.exec(raw);
    if (match) {
      const token = match[1]!;
      const inside = token.startsWith("<") ? token.slice(1, -1) : decodeURI(token);
      target = inside.split("#", 1)[0]!;
    }
  }
  if (!target) return false;
  return destination(app, source, target) === expected;
}

export function revertRepairedText(
  app: App,
  moves: readonly LinkMove[],
  remembered: readonly RememberedNote[],
  fromPath: string,
  text: string,
): { readonly text: string; readonly links: readonly { readonly before: string; readonly after: string; readonly card?: string; readonly key?: string }[] } | null {
  const note = remembered.find(item => item.path === fromPath);
  if (!note?.links.length) return null;
  const forward = movedPaths(moves);
  const path = forward(note.path);
  const candidates = note.links
    .filter(kept => isTextRef(kept.reference) && !kept.card)
    .map(kept => {
      const target = forward(kept.target);
      const written = kept.fileCard ? target : spellPath(app, note.path, path, kept, target);
      const after = written === undefined ? undefined : respell(kept, written);
      return { kept, after, ref: kept.reference as TextLinkReference };
    })
    .filter((item): item is { kept: RememberedLink; after: string; ref: TextLinkReference } =>
      Boolean(item.after && item.after !== item.kept.reference.original))
    .sort((a, b) => a.ref.position.start.offset - b.ref.position.start.offset);
  if (!candidates.length) return null;
  let out = "", cursor = 0, delta = 0;
  const links: { readonly before: string; readonly after: string }[] = [];
  for (const { kept, after, ref } of candidates) {
    const start = ref.position.start.offset + delta;
    const end = start + after.length;
    if (start < cursor || text.slice(start, end) !== after) return null;
    out += text.slice(cursor, start) + kept.reference.original;
    cursor = end;
    delta += after.length - kept.reference.original.length;
    links.push({ before: kept.reference.original, after });
  }
  out += text.slice(cursor);
  return { text: out, links };
}

export async function updateLinks(
  app: App, moves: readonly LinkMove[], options: UpdateLinksOptions,
): Promise<UpdateLinksResult> {
  if (!moves.length) return { changed: [], unrepaired: [], skipped: [], failed: [] };
  const forward = movedPaths(moves);
  const introduced = new Set(moves.map(move => baseName(move.to).toLowerCase()));
  const scope = options.notes && new Set([...options.notes].map(normalizeVaultPath));
  const pages = resolvePages(app, options.pages);
  const updates = new Map<string, LinkUpdate[]>();
  const moved = new Set<string>();
  const missed: UnrepairedLink[] = [];
  const failed: { path: string; error: unknown }[] = [];
  for (const note of options.remembered) {
    const path = forward(note.path);
    if (scope && !scope.has(path)) continue;
    if (path !== note.path) moved.add(path);
    const pending: { kept: RememberedLink; change: string }[] = [];
    for (const kept of note.links) {
      const target = forward(kept.target);
      if (target === kept.target && path === note.path && !introduced.has(baseName(target).toLowerCase())
        && (kept.fileCard || destination(app, path, linkPath(kept.reference)) === target)) continue;
      const written = kept.fileCard ? target : spellPath(app, note.path, path, kept, target);
      if (written === linkPath(kept.reference)) continue;
      const change = written === undefined ? undefined : respell(kept, written);
      if (change === kept.reference.original) continue;
      if (change === undefined) {
        missed.push(toUnrepaired(path, kept.reference, "unsupported", kept));
      } else pending.push({ kept, change });
    }
    if (!pending.length) continue;
    const file = app.vault.getAbstractFileByPath(path);
    if (!isFile(file)) {
      for (const { kept } of pending) missed.push(toUnrepaired(path, kept.reference, "changed", kept));
      continue;
    }
    try {
      const find = slots(note.links, await references(app, file, pages));
      const list: LinkUpdate[] = [];
      for (const { kept, change } of pending) {
        const now = find(kept, change);
        if (now?.reference.original === change) continue;
        if (now?.reference.original !== kept.reference.original) {
          missed.push(toUnrepaired(path, kept.reference, "changed", kept));
          continue;
        }
        list.push({ ...now, change });
      }
      if (list.length) updates.set(path, list);
    } catch (error) {
      failed.push({ path, error });
      for (const { kept } of pending) missed.push(toUnrepaired(path, kept.reference, "failed", { ...kept, error }));
    }
  }
  const result = await writeUpdates(app, updates, { ...options, pages }, path => moved.has(path));
  if (!missed.length) return result;
  const skipped = [...new Set(missed.filter(item => item.reason !== "failed").map(item => item.path))];
  finalizeOutcome(resolveHost(app, options.host), [], missed, skipped, skipped, failed, options);
  return {
    changed: result.changed, unrepaired: [...missed, ...result.unrepaired],
    skipped: [...new Set([...skipped, ...result.skipped])], failed: [...failed, ...result.failed],
  };
}

export function installLinkGuard(app: App, options?: LinkGuardOptions): () => void {
  if (options?.signal?.aborted) return () => {};
  const cache = metadata(app);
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
  const uninstall = installedContexts.install(app, context);
  let on = true;
  const guard = function (this: unknown, updates: unknown, ...rest: unknown[]) {
    if (on && isLinkUpdateMap(updates)) {
      return writeUpdates(app, updates, {
        pages: options?.pages,
        host: options?.host,
        onWarn: options?.onWarn,
        notify: true,
        throwOnFail: true,
      }, () => true).then(() => undefined);
    }
    return original.call(this, updates, ...rest);
  };
  cache.updateInternalLinks = guard;
  const rename = app.vault.rename;
  const ownsRename = has(app.vault, "rename");
  const saveBeforeRename: typeof rename = async function (this: App["vault"], file, to) {
    if (on) {
      for (const view of canvasViews(app)) {
        const linked = canvasNodes(view.getViewData()).some(node => node.type === "file"
          && (node.file === file.path || node.file?.startsWith(file.path + "/")));
        if (linked) await view.save();
      }
    }
    return rename.call(this, file, to);
  };
  if (typeof rename === "function") app.vault.rename = saveBeforeRename;

  const dispose = () => {
    if (!on) return;
    on = false;
    options?.signal?.removeEventListener("abort", dispose);
    uninstall();
    if (app.vault.rename === saveBeforeRename) {
      if (ownsRename) app.vault.rename = rename;
      else Reflect.deleteProperty(app.vault, "rename");
    }
    if (cache.updateInternalLinks !== guard) return;
    if (own) cache.updateInternalLinks = original;
    else delete cache.updateInternalLinks;
  };
  options?.signal?.addEventListener("abort", dispose, { once: true });
  return dispose;
}
