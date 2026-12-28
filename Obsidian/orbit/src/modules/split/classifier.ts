import type {
  AgentItemKind, ClassificationReason, FileSection, GlobRule, KindReason, NoteMeta, PlaceEntry,
} from "../../contracts/split.ts";
import { parentOf } from "./hidden.ts";
import { dateKey, globRuleToLine, parseKindRules, parseRules, ruleKind, ruleMatch, type CompiledRuleSet } from "./rules.ts";

export const BIT: Readonly<Record<FileSection, number>> = { agent: 1, human: 2 };

export const TAG_KINDS: readonly (readonly [string, AgentItemKind])[] = [
  ["orbit/log", "record"],
  ["orbit/agent", "audit"],
];

export const TYPE_KINDS: readonly (readonly [string, AgentItemKind | "none"])[] = [
  ["Log", "record"],
  ["Changelog", "record"],
  ["Research", "audit"],
  ["Summary", "audit"],
  ...(["Guide", "Plan", "Design", "Meeting", "Report", "Content", "Board", "Note", "State"] as const).map(
    (name): readonly [string, "none"] => [name, "none"],
  ),
];

export const DEFAULT_TYPES: Readonly<Record<AgentItemKind, string>> = {
  record: "Log",
  audit: "Research",
};

export interface VaultItem {
  readonly path: string;
  readonly name: string;
  readonly folder: boolean;
  readonly extension?: string;
  readonly children?: readonly VaultItem[];
  readonly parentPath?: string;
}

export interface FolderMasks {
  none: number;
  record: number;
  audit: number;
}

function findKey(fm: Readonly<Record<string, unknown>> | null | undefined, key: string): string | null {
  if (!fm || typeof fm !== "object") return null;
  if (Object.hasOwn(fm, key)) return key;
  const low = key.toLowerCase();
  if (low !== key && Object.hasOwn(fm, low)) return low;
  for (const name of Object.keys(fm)) {
    if (name.toLowerCase() === low) return name;
  }
  return null;
}

function listValues(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split(/[,\s]+/).filter(Boolean);
  return value == null ? [] : [value];
}

function normTag(value: unknown): string | null {
  return typeof value === "string" ? value.trim().replace(/^#+/, "").toLowerCase() : null;
}

export function toSection(value: unknown): FileSection | null {
  const first = Array.isArray(value) && value.length === 1 ? value[0] : value;
  const s = typeof first === "string" ? first.trim().toLowerCase() : "";
  return s === "agent" || s === "human" ? s : null;
}

export function typeKindOf(fm: Readonly<Record<string, unknown>> | null | undefined): { readonly kind: AgentItemKind | "none"; readonly type: string } | null {
  const key = findKey(fm, "Types");
  if (!key || !fm) return null;
  let fallback: { readonly kind: "none"; readonly type: string } | null = null;
  for (const raw of listValues(fm[key])) {
    const tag = normTag(raw);
    if (!tag) continue;
    const hit = TYPE_KINDS.find(([name]) => name.toLowerCase() === tag);
    if (hit && hit[1] !== "none") return { kind: hit[1], type: hit[0] };
    if (hit) fallback = { kind: "none", type: hit[0] };
  }
  return fallback;
}

export function tagKindOf(meta: NoteMeta | null | undefined): { readonly kind: AgentItemKind | "none"; readonly by: "type-property" | "tag"; readonly value: string } | null {
  if (!meta) return null;
  const tp = typeKindOf(meta.frontmatter);
  if (tp) return { kind: tp.kind, by: "type-property", value: tp.type };
  const rawTags: unknown[] = [...(meta.tags ?? [])];
  const fm = meta.frontmatter;
  if (fm) {
    const tk = findKey(fm, "tags") ?? findKey(fm, "tag");
    if (tk) rawTags.push(...listValues(fm[tk]));
  }
  for (const raw of rawTags) {
    const t = normTag(raw);
    if (!t) continue;
    const hit = TAG_KINDS.find(([prefix]) => t === prefix || t.startsWith(`${prefix}/`));
    if (hit) return { kind: hit[1], by: "tag", value: hit[0] };
  }
  return null;
}

export function treeOrder(a: string, b: string, newest = true): number {
  const left = a.split("/");
  const right = b.split("/");
  const minLen = Math.min(left.length, right.length);
  for (let i = 0; i < minLen; i += 1) {
    if (left[i] === right[i]) continue;
    const leftFolder = i < left.length - 1;
    const rightFolder = i < right.length - 1;
    if (leftFolder !== rightFolder) return leftFolder ? -1 : 1;
    const x = leftFolder ? left[i]! : left[i]!.replace(/\.md$/i, "");
    const y = rightFolder ? right[i]! : right[i]!.replace(/\.md$/i, "");
    const dx = newest ? dateKey(x) : null;
    const dy = newest ? dateKey(y) : null;
    if (dx !== null && dy !== null && dx !== dy) return dx < dy ? 1 : -1;
    return x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" }) || (x < y ? -1 : 1);
  }
  return left.length - right.length;
}

export interface ClassifierOptions {
  readonly sectionProperty: string;
  readonly isTeam?: boolean;
  readonly isStoreRoot: (path: string) => boolean;
  readonly isDisplayable: (item: VaultItem) => boolean;
  readonly hiddenDefault?: (path: string) => FileSection | null;
  readonly readNoteMeta?: (path: string) => NoteMeta | null;
}

interface CacheSlot {
  epoch: number;
  section: FileSection | null;
  kind: AgentItemKind | null | undefined;
  displayable: boolean | undefined;
}

export class Classifier {
  #epoch = 1;
  #clock = 0;
  #base = 0;
  generation = 0;
  #slots = new Map<string, CacheSlot>();
  #stamps = new Map<string, number>();
  #kindMasks = new Map<string, FolderMasks>();
  #pending = new Map<string, FileSection>();

  #vaultPlaces = new Map<string, PlaceEntry>();
  #devicePlaces = new Map<string, PlaceEntry>();
  #vaultSectionRules: CompiledRuleSet = parseRules([]);
  #deviceSectionRules: CompiledRuleSet = parseRules([]);
  #vaultKindRules: CompiledRuleSet = parseKindRules([]);
  #deviceKindRules: CompiledRuleSet = parseKindRules([]);

  #options: ClassifierOptions;

  constructor(options: ClassifierOptions) {
    this.#options = options;
  }

  updateOptions(patch: Partial<ClassifierOptions>): void {
    this.#options = { ...this.#options, ...patch };
    this.invalidate();
  }

  setState(input: {
    readonly vaultPlaces: Readonly<Record<string, PlaceEntry>>;
    readonly devicePlaces: Readonly<Record<string, PlaceEntry>>;
    readonly vaultPatterns: readonly GlobRule[];
    readonly devicePatterns: readonly GlobRule[];
  }): void {
    this.#vaultPlaces.clear();
    for (const [path, entry] of Object.entries(input.vaultPlaces)) {
      this.#vaultPlaces.set(path.toLowerCase(), entry);
    }
    this.#devicePlaces.clear();
    for (const [path, entry] of Object.entries(input.devicePlaces)) {
      this.#devicePlaces.set(path.toLowerCase(), entry);
    }
    const vaultLines = input.vaultPatterns.map(globRuleToLine);
    const deviceLines = input.devicePatterns.map(globRuleToLine);
    this.#vaultSectionRules = parseRules(vaultLines);
    this.#deviceSectionRules = parseRules(deviceLines);
    this.#vaultKindRules = parseKindRules(vaultLines);
    this.#deviceKindRules = parseKindRules(deviceLines);
    this.invalidate();
  }

  setPending(path: string, section: FileSection | null): void {
    const key = path.toLowerCase();
    if (section === null) this.#pending.delete(key);
    else this.#pending.set(key, section);
    this.forgetPath(path);
  }

  invalidate(): void {
    this.#epoch += 1;
    this.#kindMasks.clear();
    this.#base = ++this.#clock;
    this.generation += 1;
  }

  /** O(depth) incremental invalidation for one changed path and its ancestors. */
  forgetPath(path: string): void {
    const clk = ++this.#clock;
    const low = path.toLowerCase();
    this.#slots.delete(low);
    this.#kindMasks.delete(low);
    this.#stamps.set(low, clk);
    let cur = parentOf(path);
    while (cur) {
      const parentLow = cur.toLowerCase();
      this.#kindMasks.delete(parentLow);
      this.#stamps.set(parentLow, clk);
      cur = parentOf(cur);
    }
    this.#kindMasks.delete("");
    this.#stamps.set("", clk);
    this.generation += 1;
  }

  listingStamp(folderPath: string): number {
    const own = this.#stamps.get(folderPath.toLowerCase());
    return own !== undefined && own > this.#base ? own : this.#base;
  }

  #slot(lowPath: string): CacheSlot {
    let slot = this.#slots.get(lowPath);
    if (!slot || slot.epoch !== this.#epoch) {
      slot = { epoch: this.#epoch, section: null, kind: undefined, displayable: undefined };
      this.#slots.set(lowPath, slot);
    }
    return slot;
  }

  #notePropertySection(path: string): { readonly key: string; readonly section: FileSection } | null {
    const propName = this.#options.sectionProperty;
    if (!propName) return null;
    const meta = this.#options.readNoteMeta?.(path);
    const key = findKey(meta?.frontmatter, propName);
    if (!key || !meta?.frontmatter) return null;
    const section = toSection(meta.frontmatter[key]);
    return section ? { key, section } : null;
  }

  #exactPlace(lowPath: string): { readonly scope: "device" | "vault"; readonly entry: PlaceEntry } | null {
    const dev = this.#devicePlaces.get(lowPath);
    if (dev?.section) return { scope: "device", entry: dev };
    const vault = this.#vaultPlaces.get(lowPath);
    if (vault?.section) return { scope: "vault", entry: vault };
    return null;
  }

  #exactKindPlace(lowPath: string): { readonly scope: "device" | "vault"; readonly kind: AgentItemKind } | null {
    const dev = this.#devicePlaces.get(lowPath);
    if (dev?.kind) return { scope: "device", kind: dev.kind };
    const vault = this.#vaultPlaces.get(lowPath);
    if (vault?.kind) return { scope: "vault", kind: vault.kind };
    return null;
  }

  #ownSection(path: string, folder: boolean, isNote: boolean): { readonly section: FileSection; readonly reason: ClassificationReason } | null {
    if (this.#options.isStoreRoot(path)) {
      return { section: "agent", reason: { by: "store-root", root: path.split("/")[0] ?? path } };
    }
    const low = path.toLowerCase();
    const pending = this.#pending.get(low);
    if (pending) return { section: pending, reason: { by: "pending", section: pending } };

    const exact = this.#exactPlace(low);
    const prop = isNote ? this.#notePropertySection(path) : null;
    if (prop) {
      if (this.#options.isTeam && exact?.entry.section && exact.entry.section !== prop.section) {
        return { section: exact.entry.section, reason: { by: "place", scope: exact.scope, path } };
      }
      return { section: prop.section, reason: { by: "property", key: prop.key, value: prop.section } };
    }

    const name = path.slice(path.lastIndexOf("/") + 1);
    const target = { path, name, folder, lowerPath: low, lowerName: name.toLowerCase() };

    const devExact = this.#devicePlaces.get(low);
    if (devExact?.section) return { section: devExact.section, reason: { by: "place", scope: "device", path } };

    const devGlob = ruleMatch(this.#deviceSectionRules, target);
    if (devGlob?.section) return { section: devGlob.section, reason: { by: "glob", scope: "device", pattern: devGlob.text } };

    const vaultExact = this.#vaultPlaces.get(low);
    if (vaultExact?.section) return { section: vaultExact.section, reason: { by: "place", scope: "vault", path } };

    const vaultGlob = ruleMatch(this.#vaultSectionRules, target);
    if (vaultGlob?.section) return { section: vaultGlob.section, reason: { by: "glob", scope: "vault", pattern: vaultGlob.text } };

    const hidden = this.#options.hiddenDefault?.(path) ?? null;
    if (hidden) return { section: hidden, reason: { by: "hidden-default", section: hidden } };

    return null;
  }

  sectionOf(path: string, folder = false): FileSection {
    if (!path || path === "/") return "human";
    const low = path.toLowerCase();
    const slot = this.#slot(low);
    if (slot.section !== null) return slot.section;
    const isNote = !folder && low.endsWith(".md");
    const own = this.#ownSection(path, folder, isNote);
    if (own) {
      slot.section = own.section;
      return own.section;
    }
    const parent = parentOf(path);
    const inherited = parent ? this.sectionOf(parent, true) : "human";
    slot.section = inherited;
    return inherited;
  }

  explainSection(path: string, folder = false): { readonly section: FileSection; readonly reason: ClassificationReason } {
    if (!path || path === "/") return { section: "human", reason: { by: "default" } };
    const isNote = !folder && path.toLowerCase().endsWith(".md");
    const own = this.#ownSection(path, folder, isNote);
    if (own) return own;
    let cur = parentOf(path);
    while (cur) {
      const parentOwn = this.#ownSection(cur, true, false);
      if (parentOwn) return { section: parentOwn.section, reason: { by: "parent", parentPath: cur } };
      cur = parentOf(cur);
    }
    return { section: "human", reason: { by: "default" } };
  }

  #ownKind(path: string, folder: boolean, isNote: boolean): { readonly kind: AgentItemKind | null; readonly reason: KindReason } | undefined {
    if (isNote) {
      const tag = tagKindOf(this.#options.readNoteMeta?.(path));
      if (tag) {
        if (tag.kind === "none") return { kind: null, reason: { by: "type-property", value: tag.value } };
        return { kind: tag.kind, reason: tag.by === "type-property" ? { by: "type-property", value: tag.value } : { by: "tag", tag: tag.value } };
      }
    }
    const low = path.toLowerCase();
    const name = path.slice(path.lastIndexOf("/") + 1);
    const target = { path, name, folder, lowerPath: low, lowerName: name.toLowerCase() };

    const devExact = this.#devicePlaces.get(low);
    if (devExact?.kind) return { kind: devExact.kind, reason: { by: "place", scope: "device", path } };

    const devRule = ruleMatch(this.#deviceKindRules, target);
    if (devRule) return { kind: devRule.kind ?? null, reason: { by: "glob", scope: "device", pattern: devRule.text } };

    const vaultExact = this.#vaultPlaces.get(low);
    if (vaultExact?.kind) return { kind: vaultExact.kind, reason: { by: "place", scope: "vault", path } };

    const vaultRule = ruleMatch(this.#vaultKindRules, target);
    if (vaultRule) return { kind: vaultRule.kind ?? null, reason: { by: "glob", scope: "vault", pattern: vaultRule.text } };

    return undefined;
  }

  kindOf(path: string, folder = false): AgentItemKind | null {
    if (!path || path === "/") return null;
    const low = path.toLowerCase();
    const slot = this.#slot(low);
    if (slot.kind !== undefined) return slot.kind;
    const isNote = !folder && low.endsWith(".md");
    const own = this.#ownKind(path, folder, isNote);
    if (own !== undefined) {
      slot.kind = own.kind;
      return own.kind;
    }
    const parent = parentOf(path);
    const inherited = parent ? this.kindOf(parent, true) : null;
    slot.kind = inherited;
    return inherited;
  }

  explainKind(path: string, folder = false): { readonly kind: AgentItemKind | null; readonly reason: KindReason } {
    if (!path || path === "/") return { kind: null, reason: { by: "none" } };
    const isNote = !folder && path.toLowerCase().endsWith(".md");
    const own = this.#ownKind(path, folder, isNote);
    if (own !== undefined) return own;
    let cur = parentOf(path);
    while (cur) {
      const parentOwn = this.#ownKind(cur, true, false);
      if (parentOwn !== undefined) return { kind: parentOwn.kind, reason: { by: "parent", parentPath: cur } };
      cur = parentOf(cur);
    }
    return { kind: null, reason: { by: "none" } };
  }

  canDisplayFile(item: VaultItem): boolean {
    const slot = this.#slot(item.path.toLowerCase());
    if (slot.displayable === undefined) slot.displayable = Boolean(this.#options.isDisplayable(item));
    return slot.displayable;
  }

  masksOf(folder: VaultItem): FolderMasks {
    const key = folder.path.toLowerCase();
    const cached = this.#kindMasks.get(key);
    if (cached) return cached;
    const masks: FolderMasks = { none: 0, record: 0, audit: 0 };
    const children = folder.children ?? [];
    for (const child of children) {
      if (child.folder) {
        const sub = this.masksOf(child);
        masks.none |= sub.none;
        masks.record |= sub.record;
        masks.audit |= sub.audit;
      } else if (this.canDisplayFile(child)) {
        const kind = this.kindOf(child.path, false) ?? "none";
        masks[kind] |= BIT[this.sectionOf(child.path, false)];
      }
    }
    if (!children.length) {
      const kind = this.kindOf(folder.path, true) ?? "none";
      masks[kind] = BIT[this.sectionOf(folder.path, true)];
    }
    this.#kindMasks.set(key, masks);
    return masks;
  }

  showsInSection(item: VaultItem, section: FileSection, mode: AgentItemKind | null = null): boolean {
    if (item.folder) {
      const masks = this.masksOf(item);
      return (masks[mode ?? "none"] & BIT[section]) !== 0;
    }
    return this.sectionOf(item.path, false) === section && (this.kindOf(item.path, false) ?? null) === mode;
  }
}
