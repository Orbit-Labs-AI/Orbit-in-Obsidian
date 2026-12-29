import {
  acts, kinds, nameSources,
  type BlockWorld, type CellTable, type Here, type Kind, type KindCode, type KindData, type Language,
  type NamedChoice, type NameSpace, type NoteAct, type NoteHeading, type TableSource, type TableTarget,
} from "../../contracts/component.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../contracts/identity.ts";
import { filesChanged, type Context, type Item, type ModuleState, type Operation, type Stop, type Watch } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { find as findName } from "../../shared/block/words.ts";
import { find as findPlace, nameOf as markdownNameOf, placeOf, spotOf, type FileKey, type Place } from "../../shared/markdown/place.ts";
import { tableOf } from "../../shared/markdown/table.ts";
import type { Block, MarkdownTree } from "../../shared/markdown/tree.ts";
import { isUnit } from "../../shared/markdown/units.ts";
import { isOldDecisionFence, type BlockFence } from "./old.ts";

const HERE = "" as FileKey;

export interface OffKind {
  readonly kind: KindData;
  readonly module: ModuleState;
}

export type CodeBlock = Extract<Block, { readonly kind: "code" }>;

export function blockFenceOf(block: Block): BlockFence | null {
  if (block.kind !== "code" || block.fence === null) return null;
  const info = block.info.trim().split(/\s+/)[0]!.toLowerCase();
  if (info === "orbit") return "orbit";
  return isOldDecisionFence(info) ? info : null;
}

export function isOrbitCode(block: Block): block is CodeBlock {
  return blockFenceOf(block) === "orbit";
}

export function isComponentCode(block: Block): block is CodeBlock {
  return blockFenceOf(block) !== null;
}

export function blockBody(tree: MarkdownTree, block: CodeBlock): string {
  const lines = tree.source(block).split(/\r\n?|\n/);
  const body = block.closed && lines.length >= 2 ? lines.slice(1, -1) : lines.slice(1);
  return body.join("\n");
}

export function orbitBlocksOf(tree: MarkdownTree): readonly CodeBlock[] {
  const found: CodeBlock[] = [];
  for (const block of tree.blocks()) if (isOrbitCode(block)) found.push(block);
  return found;
}

export function componentBlocksOf(tree: MarkdownTree): readonly CodeBlock[] {
  const found: CodeBlock[] = [];
  for (const block of tree.blocks()) if (isComponentCode(block)) found.push(block);
  return found;
}

export function placeFor(tree: MarkdownTree, block: Block): string {
  return isUnit(tree, block) ? markdownNameOf(tree, block) : placeOf(tree, HERE, spotOf([block]));
}

export function headingsOf(tree: MarkdownTree): readonly NoteHeading[] {
  const found: NoteHeading[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "heading") found.push({ text: block.title, level: block.level, line: tree.locate(block).line });
  }
  return found;
}

export function tableBlock(tree: MarkdownTree, atOffset: number, source: TableSource): Block | null {
  if ("statistics" in source) return null;
  const all = [...tree.blocks()].filter(one => one.kind === "table");
  if ("table" in source) {
    return (source.table === "above"
      ? all.filter(one => tree.locate(one).to <= atOffset).at(-1)
      : all.find(one => tree.locate(one).from > atOffset)) ?? null;
  }
  if (!source.link.startsWith("#")) return null;
  if (source.link.startsWith("#^")) {
    const named = tree.named(source.link.slice(2));
    return named.length === 1 && named[0]!.kind === "table" ? named[0]! : null;
  }
  const headingTitle = source.link.slice(1);
  const heads = [...tree.blocks()].filter(one => one.kind === "heading" && one.title === headingTitle);
  const range = heads.length === 1 && heads[0]!.kind === "heading" ? tree.section(heads[0]!) : null;
  return (range && all.find(one => tree.locate(one).from >= range.from && tree.locate(one).to <= range.to)) ?? null;
}

export function calledTable(tree: MarkdownTree, table: Block, columns: readonly string[], language: Language): string {
  const at = tree.locate(table).from;
  const before = [...tree.blocks(0, at)];
  const head = before.filter(one => one.kind === "heading").at(-1);
  const zh = language === "zh";
  if (head?.kind !== "heading") {
    return zh ? `有“${columns.slice(0, 3).join("、")}”这几列的表` : `the table with ${columns.slice(0, 3).join(", ")}`;
  }
  const from = tree.locate(head).from;
  const which = before.filter(one => one.kind === "table" && tree.locate(one).from > from && one !== table).length + 1;
  return zh
    ? `“${head.title}”下面的${which > 1 ? `第 ${which} 张` : ""}表`
    : `the ${which > 1 ? `table no. ${which}` : "table"} under “${head.title}”`;
}

/** The table that a target names, in the very text from which it was named. */
export function tableAt(tree: MarkdownTree, at: string): Block | null {
  const found = findPlace(tree, `file:here${at}` as Place, true), block = "at" in found ? found.at.blocks[0] : null;
  return block?.kind === "row" ? tree.locate(block).parent : block;
}

export function tableTarget(
  tree: MarkdownTree,
  file: string | null,
  since: string | null,
  table: Block,
  language: Language,
): { readonly table: CellTable; readonly target: TableTarget | null } | null {
  const cells = tableOf(tree, table);
  if (!cells) return null;
  const head = table.children[0];
  if (!file || !since || !head) return { table: cells, target: null };
  return {
    table: cells,
    target: {
      table: {
        file,
        since,
        at: placeFor(tree, table),
        head: { at: placeFor(tree, head), text: tree.source(head) },
      },
      columns: cells.columns,
      called: calledTable(tree, table, cells.columns, language),
    },
  };
}

export function locateBlockInTree(
  tree: MarkdownTree,
  text: string,
  around: { readonly from: number; readonly to: number } | null,
  fence: BlockFence = "orbit",
): CodeBlock | null {
  const blocks = componentBlocksOf(tree).filter(block => blockFenceOf(block) === fence);
  if (!blocks.length) return null;
  if (around) {
    const exact = blocks.find(b => {
      const loc = tree.locate(b);
      return loc.line === around.from || (loc.line <= around.from && loc.endLine >= around.from);
    });
    if (exact) return exact;
  }
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  return blocks.find(b => blockBody(tree, b) === normalized) ?? null;
}

export function nextMidnightIso(nowMs: number): string {
  const next = new Date(nowMs);
  next.setHours(24, 0, 0, 50);
  return next.toISOString();
}

const MAX_HEIGHTS = 500;

export class BlockRegistry {
  readonly #heights = new Map<string, number>();
  readonly #context: Context;
  readonly #listeners = new Set<() => void>();
  readonly #pathListeners = new Map<string, Set<() => void>>();
  #kinds: readonly Kind[] = [];
  readonly #acts = new Map<string, NoteAct>();
  readonly #operations = new Map<string, Operation>();
  #modules: readonly ModuleState[] = [];
  #identity: IdentityReads | undefined;
  readonly #nameStops = new Map<string, Stop>();
  readonly #nameValues = new Map<string, { readonly space: NameSpace; readonly choices: readonly NamedChoice[] }>();
  #today: string;
  #readyKinds = false;
  #readyActs = false;
  #readyNames = false;
  #readyModules = false;
  #loadingKinds: Promise<void> = Promise.resolve();
  #loadingNames: Promise<void> = Promise.resolve();
  readonly #readyWaiters: (() => void)[] = [];

  constructor(context: Context) {
    this.#context = context;
    this.#today = localDay(context.now());

    const stopKinds = context.items(kinds, items => {
      this.#loadingKinds = this.#loadKinds(items);
    });
    const stopActs = context.items(acts, items => {
      this.#acts.clear();
      for (const item of items) {
        this.#acts.set(item.data.operation.id, item.data);
        this.#operations.set(item.data.operation.id, item.data.operation);
      }
      this.#readyActs = true;
      this.#checkReady();
      this.#notify();
    });
    const stopNames = context.items(nameSources, items => {
      this.#loadingNames = this.#loadNames(items);
    });
    const stopModules = context.modules(parts => {
      this.#modules = parts;
      for (const part of parts) {
        for (const op of Object.values(part.of.operations ?? {})) this.#operations.set(op.id, op);
      }
      this.#readyModules = true;
      this.#checkReady();
      this.#notify();
    });
    const stopIdentity = context.items(identityReads, items => {
      const item = items[0];
      if (!item) { this.#identity = undefined; this.#notify(); return; }
      if (item.code) { this.#identity = item.code; this.#notify(); return; }
      void item.load().then(code => {
        if (!context.signal.aborted) { this.#identity = code; this.#notify(); }
      }, () => {});
    });
    context.hear(identityChanged, () => this.#notify());
    context.hear(filesChanged, change => {
      const touched = new Set<string>();
      for (const f of change.files) touched.add(f.path);
      for (const m of change.moved) { touched.add(m.from); touched.add(m.to); }
      for (const path of touched) {
        for (const hear of [...(this.#pathListeners.get(path) ?? [])]) hear();
      }
    });

    context.defer(() => {
      stopKinds();
      stopActs();
      stopNames();
      stopModules();
      stopIdentity();
      for (const stop of this.#nameStops.values()) stop();
      this.#nameStops.clear();
      this.#listeners.clear();
      this.#pathListeners.clear();
    });
  }

  get today(): string {
    return localDay(this.#context.now());
  }

  refreshDay(): void {
    const next = localDay(this.#context.now());
    if (next !== this.#today) {
      this.#today = next;
      this.#notify();
    }
  }

  language(): Language {
    return this.#context.say({ zh: "中文", en: "English" }) === "English" ? "en" : "zh";
  }

  workspace(): Here["workspace"] {
    return this.#context.workspace.kind === "solo" ? "alone" : "team";
  }

  lastHeight(key: string): number | undefined {
    return this.#heights.get(key);
  }

  rememberHeight(key: string, height: number): void {
    if (!(height > 0)) return;
    this.#heights.delete(key);
    this.#heights.set(key, Math.round(height));
    if (this.#heights.size > MAX_HEIGHTS) {
      const oldest = this.#heights.keys().next().value;
      if (oldest !== undefined) this.#heights.delete(oldest);
    }
  }

  async ready(): Promise<void> {
    if (!this.#readyKinds || !this.#readyActs || !this.#readyNames || !this.#readyModules) {
      await new Promise<void>(resolve => {
        if (this.#readyKinds && this.#readyActs && this.#readyNames && this.#readyModules) resolve();
        else this.#readyWaiters.push(resolve);
      });
    }
    await Promise.all([this.#loadingKinds, this.#loadingNames]);
  }

  onChange(hear: () => void): Stop {
    this.#listeners.add(hear);
    return () => { this.#listeners.delete(hear); };
  }

  onFileChange(path: string, hear: () => void): Stop {
    let set = this.#pathListeners.get(path);
    if (!set) this.#pathListeners.set(path, set = new Set());
    set.add(hear);
    return () => {
      set!.delete(hear);
      if (!set!.size) this.#pathListeners.delete(path);
    };
  }

  kinds(): readonly Kind[] {
    return this.#kinds;
  }

  act(id: string): NoteAct | null {
    return this.#acts.get(id) ?? null;
  }

  acts(): readonly string[] {
    return [...this.#acts.keys()];
  }

  allActs(): readonly NoteAct[] {
    return [...this.#acts.values()];
  }

  operation(id: string): Operation | null {
    return this.#operations.get(id) ?? null;
  }

  offKind(rawFirstLine: string, workspace: Here["workspace"]): OffKind | null {
    const trimmed = rawFirstLine.trim();
    if (!trimmed) return null;
    const colon = trimmed.search(/[:：]/);
    const head = (colon < 0 ? trimmed : trimmed.slice(0, colon)).trim();
    if (!head) return null;
    const candidates: { readonly id: string; readonly words: KindData["words"]; readonly off: OffKind }[] = [];
    for (const part of this.#modules) {
      if (part.state !== "off" && part.state !== "failed") continue;
      if (workspace === "alone" && part.of.when?.workspace === "team") continue;
      for (const gift of part.of.gives ?? []) {
        if (gift.to !== kinds || !("data" in gift)) continue;
        const data = gift.data as KindData;
        if (workspace === "alone" && data.teamOnly) continue;
        candidates.push({ id: data.name, words: data.words, off: { kind: data, module: part } });
      }
    }
    const found = findName(head, candidates);
    return found ? found.hit.off : null;
  }

  myAgents(): readonly string[] {
    const me = this.#context.me;
    const set = new Set<string>();
    for (const agent of this.#identity?.localAgents() ?? []) set.add(`${me}/${agent.id}`);
    for (const { space, choices } of this.#nameValues.values()) {
      if (space !== "person") continue;
      for (const choice of choices) if (choice.id.startsWith(`${me}/`)) set.add(choice.id);
    }
    return [...set];
  }

  names(space: NameSpace, workspace: Here["workspace"], me: string, myAgents: readonly string[]): readonly NamedChoice[] | null {
    let hasSource = false;
    const all: NamedChoice[] = [];
    const seen = new Set<string>();
    for (const entry of this.#nameValues.values()) {
      if (entry.space !== space) continue;
      hasSource = true;
      for (const choice of entry.choices) {
        if (seen.has(choice.id)) continue;
        if (space === "person" && workspace === "alone" && choice.id !== me && !myAgents.includes(choice.id) && !choice.id.startsWith(`${me}/`)) continue;
        seen.add(choice.id);
        all.push(choice);
      }
    }
    return hasSource ? all : null;
  }

  nameOf(key: string, language: Language): string {
    for (const entry of this.#nameValues.values()) {
      const hit = entry.choices.find(c => c.id === key);
      if (hit?.words) return hit.words[language];
    }
    if (key.includes(":")) {
      const titled = this.#context.nameOf(key);
      if (titled && titled !== key) return titled;
    }
    if (this.#identity) {
      const me = this.#context.me;
      if (key.startsWith(`${me}/`)) {
        const agentId = key.slice(me.length + 1);
        const found = this.#identity.localAgents().find(a => a.id === agentId);
        if (found?.name) return found.name;
      }
      const line = this.#identity.byline({ by: { person: key }, device: null });
      const called = line?.name?.trim();
      if (called) return called;
    }
    return key;
  }

  here(opts: {
    readonly note: string | null;
    readonly archived: boolean;
    readonly language?: Language;
    readonly extraNameOf?: (key: string) => string | undefined;
  }): Here {
    const language = opts.language ?? this.language();
    const workspace = this.workspace();
    const me = this.#context.me;
    const myAgents = this.myAgents();
    return {
      note: opts.note,
      archived: opts.archived,
      workspace,
      me,
      myAgents,
      today: this.today,
      language,
      nameOf: key => opts.extraNameOf?.(key) ?? this.nameOf(key, language),
    };
  }

  worldFor(opts: {
    readonly tree: MarkdownTree | null;
    readonly file: string | null;
    readonly since: string | null;
    readonly blockOffset: number;
    readonly here: Here;
  }): BlockWorld {
    const { tree, file, since, blockOffset, here } = opts;
    return {
      act: id => this.act(id),
      names: space => this.names(space, here.workspace, here.me, here.myAgents),
      table: source => {
        if ("statistics" in source) return null;
        if (!tree) return null;
        const found = tableBlock(tree, blockOffset, source);
        if (!found) return "none";
        return tableTarget(tree, file, since, found, here.language) ?? "none";
      },
    };
  }

  knows(workspace: Here["workspace"]) {
    return {
      kinds: this.#kinds,
      workspace,
      act: (id: string) => this.act(id),
      acts: () => this.acts(),
    };
  }

  async #loadKinds(items: readonly Item<KindData, KindCode>[]): Promise<void> {
    const loaded = await Promise.all(items.map(async item => {
      try {
        const code = item.code ?? await item.load();
        return code ? { ...item.data, ...code } satisfies Kind : null;
      } catch {
        return null;
      }
    }));
    if (this.#context.signal.aborted) return;
    this.#kinds = loaded.filter((one): one is Kind => one !== null);
    this.#readyKinds = true;
    this.#checkReady();
    this.#notify();
  }

  async #loadNames(items: readonly Item<{ readonly space: NameSpace }, (watch: Watch, show: (names: readonly NamedChoice[]) => void) => Stop>[]): Promise<void> {
    const activeIds = new Set(items.map(item => `${item.module}:${item.id}`));
    for (const [id, stop] of [...this.#nameStops]) {
      if (!activeIds.has(id)) {
        stop();
        this.#nameStops.delete(id);
        this.#nameValues.delete(id);
      }
    }
    await Promise.all(items.map(async item => {
      const id = `${item.module}:${item.id}`;
      if (this.#nameStops.has(id)) return;
      try {
        const code = item.code ?? await item.load();
        if (!code || this.#context.signal.aborted || this.#nameStops.has(id)) return;
        this.#nameValues.set(id, { space: item.data.space, choices: [] });
        const stop = code(this.#context, choices => {
          if (this.#context.signal.aborted) return;
          this.#nameValues.set(id, { space: item.data.space, choices });
          this.#notify();
        });
        this.#nameStops.set(id, stop);
      } catch {}
    }));
    if (this.#context.signal.aborted) return;
    this.#readyNames = true;
    this.#checkReady();
    this.#notify();
  }

  #checkReady(): void {
    if (this.#readyKinds && this.#readyActs && this.#readyNames && this.#readyModules) {
      for (const done of this.#readyWaiters.splice(0)) done();
    }
  }

  #notify(): void {
    for (const hear of [...this.#listeners]) hear();
  }
}
