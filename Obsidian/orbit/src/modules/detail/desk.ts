import { blanks, items, openItem, openNew, parts, sends, showing, type BlankKey, type ItemCode, type ItemData, type PartCode, type PartData, type Values } from "../../contracts/detail.ts";
import { Refusal, type Item, type Key, type Name, type Rec } from "../../kernel/index.ts";
import { state } from "../../ui/index.ts";
import { Blank } from "./blank.ts";
import { homesOf, onlyHere, Page, undoWrite, type Home, type Note, type Part, type Ports } from "./page.ts";
import { along, fitting, sameDraft } from "./rules.ts";

export type Shown = Page | Blank;
export interface Stage { leaves(shown: Shown): Promise<boolean>; show(shown: Shown, how: "open" | "into" | "instead"): void; back(): void; close(): void }
export interface DeskPorts extends Omit<Ports, "tell"> {
  tell(note: Note & { readonly blank?: BlankKey; readonly created?: true; readonly arrives?: true }): void;
  say(shown: { readonly item: Key; readonly open: boolean }): void;
  random(): string;
}
interface Trail { readonly among: readonly Key[]; readonly anchor: Key }
type Kind = Item<ItemData, ItemCode>;
type Other = Item<PartData & { readonly on: readonly string[] | "every" }, PartCode>;
export interface Waiting { readonly key: BlankKey; readonly title: string }

const offered = { zh: "Agent 想让你看这一条", en: "An agent wants to show you this" };
const kept = { zh: "还没有新建，写好的内容已保留。", en: "It isn’t created yet; what you wrote is kept." };
const made = { zh: "已新建", en: "Created" };

export class Desk {
  readonly ports: DeskPorts;
  readonly stage: Stage;
  readonly trail = state<Trail | null>(null);
  readonly waiting = state<readonly Waiting[]>([]);
  readonly at = state<string | null>(null);
  readonly atTurn = state(0);
  readonly #ground = state<readonly Shown[]>([]);
  #kinds: readonly Kind[] = [];
  #others: readonly Other[] = [];
  #begun: readonly Rec<typeof blanks>[] = [];
  #homes: ReadonlyMap<string, Home> = new Map();

  readonly #unkept = new Map<BlankKey, { readonly by: string; readonly values: unknown; readonly sent: boolean }>();
  readonly #made = new WeakSet<Shown>();
  readonly #ready: Promise<unknown>;
  /** What Back led away from, the last one last. */
  readonly #ahead: Key[] = [];
  #turn = 0;
  #unwinding = false;

  constructor(ports: DeskPorts, stage: Stage) {
    this.ports = ports;
    this.stage = stage;
    this.#ready = Promise.all([
      new Promise<void>(ready => ports.stay.items(items, all => {
        this.#kinds = all;
        this.#offer();
        if (this.#ground.peek().some(shown => !all.some(one => one.data === shown.data))) stage.close();
        ready();
      })),
      new Promise<void>(ready => ports.stay.items(parts, all => { this.#others = all; ready(); })),
    ]);
    ports.stay.modules(all => {
      this.#homes = homesOf(all);
    });
    ports.stay.live(blanks, {}, rows => {
      this.#begun = rows.filter(row => sameDraft(row, ports.stay.me, ports.stay.workspace.name));
      this.#offer();
    });
  }
  /** Each by its title, which every kind calls its own: a name, a question. */
  #offer(): void {
    this.waiting.value = this.#begun.map(({ key, by, values }) => {
      const fields = this.#kinds.find(one => one.data.creates?.by.id === by)?.data.fields ?? {}, title = Object.keys(fields).find(name => fields[name]!.in === "title");
      return { key, title: String((title && (values as Values)[title]) ?? "") };
    });
  }

  get top(): Shown | null { return this.#ground.peek().at(-1) ?? null; }
  holds(item: Key): boolean { return this.#ground.peek().some(shown => shown.key === item); }
  /** Something stands below it that Back leads to. */
  under(shown: Shown): boolean { return this.#ground.value.indexOf(shown) > 0; }
  name(item: Key): string { return this.ports.stay.nameOf(item); }

  async open(input: { readonly item: Key; readonly at?: string | null; readonly among?: readonly Key[] }, byAgent = false): Promise<"dialog" | "offered"> {
    if (!byAgent) this.#ahead.length = 0;
    return this.#open(input, byAgent);
  }
  async forward(): Promise<void> {
    const item = this.#ahead.pop();
    if (item) await this.#open({ item }, false);
  }
  async #open({ item, at, among }: Parameters<Desk["open"]>[0], byAgent: boolean): Promise<"dialog" | "offered"> {
    await this.#ready;
    if (item.startsWith("blank:")) {
      const blankKey = item as BlankKey;
      if (byAgent && this.top) {
        const row = this.#unkept.get(blankKey) ?? this.#draft(blankKey);
        if (!row) throw new Refusal("no-view", openItem.refuses["no-view"]);
        this.ports.tell({ key: blankKey, title: String((row.values as Values)["title"] ?? ""), says: offered, blank: blankKey, arrives: true });
        return "offered";
      }
      this.at.value = at ?? null;
      if (!await this.resume(blankKey)) throw new Refusal("no-view", openItem.refuses["no-view"]);
      return "dialog";
    }
    const kind = this.#kinds.find(one => one.data.kind === item.split(":", 1)[0]);
    if (!kind) throw new Refusal("no-view", openItem.refuses["no-view"]);
    if (byAgent && this.top) {
      this.ports.tell({ key: `${item}:offered`, title: this.name(item), says: offered, item, arrives: true });
      return "offered";
    }
    const turn = ++this.#turn;
    if (among || !this.top) this.trail.value = { among: among ?? [], anchor: item };
    await this.#show(kind, item, this.top ? "into" : "open", at ?? null, turn);
    return "dialog";
  }

  async go(step: 1 | -1): Promise<boolean> {
    const trail = this.trail.peek(), item = trail && along(trail, step), kind = item && this.#kinds.find(one => one.data.kind === item.split(":", 1)[0]);
    if (!kind) return false;
    const turn = ++this.#turn;
    if (this.top && !await this.stage.leaves(this.top) || this.#turn !== turn) return false;
    this.trail.value = { ...trail, anchor: item };
    return this.#show(kind, item, "instead", null, turn);
  }

  async openNew(by: string, values: Values, byAgent = false): Promise<"dialog" | "offered"> {
    await this.#ready;
    const kind = this.#kinds.find(one => one.data.creates?.by.id === by);
    if (!kind) throw new Refusal("no-page", openNew.refuses["no-page"]);
    const { ports: { stay } } = this, code = kind.code ?? await kind.load(), known = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)), { values: fit, unfit } = fitting(kind.data, stay.workspace.kind, { ...code.begins?.(stay, known), ...known });
    if (unfit.length) { const names = this.#names(kind, unfit); throw new Refusal("no-place", { zh: `空白页上没有地方显示：${names.zh}。`, en: `The empty page has no place for this: ${names.en}.` }); }
    const key: BlankKey = `blank:${this.ports.random()}`, blank = new Blank(this.ports, kind.data, code, key, fit, this.ports.wait, false, this.#homes.get(kind.data.kind));
    if (byAgent && this.top) {
      await blank.keep();
      this.ports.tell({ key, title: blank.title, says: offered, blank: key, arrives: true });
      return "offered";
    }
    this.#place(blank, this.top ? "into" : "open");
    return "dialog";
  }

  #names(kind: Kind, names: readonly string[]): Name {
    const said = names.map(name => this.#homes.get(kind.data.kind)?.labels[name] ?? kind.data.fields[name]?.name ?? { zh: name, en: name });
    return { zh: said.map(one => one.zh).join("、"), en: said.map(one => one.en).join(", ") };
  }
  #draft(key: BlankKey) {
    const { stay } = this.ports, row = stay.get(blanks, key);
    return row && sameDraft(row, stay.me, stay.workspace.name) ? row : undefined;
  }

  async resume(key: BlankKey): Promise<boolean> {
    await this.#ready;
    const row = this.#unkept.get(key) ?? this.#draft(key), kind = row && this.#kinds.find(one => one.data.creates?.by.id === row.by);
    if (!row || !kind) return false;
    if (this.#ground.peek().some(shown => shown.key === key)) return true;
    const { values, unfit } = fitting(kind.data, this.ports.stay.workspace.kind, row.values as Values, true);
    const blank = new Blank(this.ports, kind.data, kind.code ?? await kind.load(), key, values, this.ports.wait, true, this.#homes.get(kind.data.kind));
    if (unfit.length) { const names = this.#names(kind, unfit); blank.trouble.value = { zh: `这里没有地方显示：${names.zh}。新建时不会带上。`, en: `This page has no place for: ${names.en}. It will not be part of what you create.` }; }
    const made = row.sent ? await blank.became() : null;
    if (made) { await blank.leave(); await this.open({ item: made }); return true; }
    this.#place(blank, this.top instanceof Blank ? "instead" : this.top ? "into" : "open");
    return true;
  }
  async forget(key: BlankKey): Promise<void> {
    const row = this.#draft(key), kind = row && this.#kinds.find(one => one.data.creates?.by.id === row.by);
    if (kind) await new Blank(this.ports, kind.data, kind.code ?? await kind.load(), key, row.values as Values, this.ports.wait, true, this.#homes.get(kind.data.kind)).drop();
  }

  async create(blank: Blank, event: unknown, anyway = false): Promise<Key | null> {
    const item = await blank.create(event, anyway);
    if (!item) return null;
    const kind = blank.data.creates?.stays && this.#kinds.find(one => one.data === blank.data);
    const id = blank.madeBy, send = sends(this.ports.stay, event => this.ports.pressed(event));
    this.ports.tell({ key: `${item}:done`, title: blank.title, says: made, item, created: true,
      ...kind && id && { undo: (event: unknown) => undoWrite(send, id, event, this.ports, item, blank.title) },
    });
    this.#made.add(blank);
    if (kind && this.top === blank) {
      blank.busy.value = true;
      try {
        if (await this.#show(kind, item, "instead", null, ++this.#turn)) return item;
      } finally { blank.busy.value = false; }
    }
    if (this.#ground.peek().length === 1 && this.top === blank) this.ports.say({ item, open: false });
    this.#clear();
    return item;
  }
  #clear(): void {
    if (!this.top || !this.#made.has(this.top)) return;
    if (this.#ground.peek().length > 1) this.stage.back(); else this.stage.close();
  }

  async closed(shown: Shown): Promise<void> {
    const ground = this.#ground.peek().filter(one => one !== shown);
    if (ground.length === this.#ground.peek().length) return;
    this.#ground.value = ground;
    if (!this.#unwinding) this.#turn++;
    const below = ground.at(-1);
    if (!ground.length) this.#ahead.length = 0;
    else if (shown instanceof Page && !this.#unwinding) this.#ahead.push(shown.key);
    if (shown instanceof Page && !ground.length) this.ports.say({ item: shown.key, open: false });
    else if (below instanceof Page) this.ports.say({ item: below.key, open: true });
    const trail = this.trail.peek();
    if (!ground.length) this.trail.value = null;
    else if (below instanceof Page && trail && trail.among.includes(below.key)) this.trail.value = { ...trail, anchor: below.key };
    this.#clear();
    await this.#leave(shown);
  }
  async #leave(shown: Shown): Promise<void> {
    const left = await shown.leave();
    if (!(shown instanceof Blank)) return;
    this.#unkept.delete(shown.key);
    if (left === "only here") this.#unkept.set(shown.key, { by: shown.data.creates!.by.id, values: shown.values.peek(), sent: false });
    if (left === "kept" || left === "only here") this.ports.tell({ key: shown.key, title: shown.title, blank: shown.key, ...(left === "kept" ? { says: kept } : { says: onlyHere, tone: "warn", lasting: true }) });
  }

  async #show(kind: Kind, item: Key, how: "open" | "into" | "instead", at: string | null, turn: number): Promise<boolean> {
    const ground = this.#ground.peek(), found = ground.findIndex(shown => shown.key === item);
    if (found >= 0) {
      while (this.#ground.peek().length > found + 1 && this.#ground.peek()[found]?.key === item) {
        const top = this.top!;
        if (!await this.stage.leaves(top) || this.#turn !== turn) return false;
        this.#unwinding = true;
        try { this.stage.back(); } finally { this.#unwinding = false; }
        if (this.top === top) break;
      }
      this.at.value = at;
      if (at !== null) this.atTurn.value += 1;
      return true;
    }
    const code = kind.code ?? await kind.load(), others: Part[] = [];
    for (const other of this.#others) if (other.data.on === "every" || other.data.on.includes(kind.data.kind)) {
      const loaded = other.code ?? await other.load().catch((error: unknown) => { this.ports.report(error); return undefined; });
      others.push({ name: other.id, module: other.module, data: other.data, code: loaded, load: other.load });
    }
    if (this.#turn !== turn) return false;
    const page = new Page(this.ports, item, kind.data, code, others, this.#homes);
    await page.ready();
    if (this.#turn !== turn) { await page.leave(); return false; }
    this.at.value = at;
    if (at !== null) this.atTurn.value += 1;
    this.#place(page, how === "open" && this.top ? "into" : how !== "open" && !this.top ? "open" : how);
    return true;
  }
  #place(shown: Shown, how: "open" | "into" | "instead"): void {
    this.#turn++;
    const before = this.#ground.peek();
    this.#ground.value = [...how === "instead" ? before.slice(0, -1) : before, shown];
    if (how === "instead" && before.length) void this.#leave(before.at(-1)!);
    this.stage.show(shown, how);
    if (shown instanceof Page) this.ports.say({ item: shown.key, open: true });
  }
}
