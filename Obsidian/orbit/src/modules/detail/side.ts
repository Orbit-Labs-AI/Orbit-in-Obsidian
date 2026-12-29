import { place, sideView, type Place } from "../../contracts/detail.ts";
import type { FieldsService } from "../../contracts/editor.ts";
import type { Json, Screen as ViewScreen, Stay } from "../../kernel/index.ts";
import { asWritten, component, EmptyState, fill, h, mount, Native, Page as Frame, s, state, type Child, type Life, type Screens, type Tool, type ToolbarAction, type Words } from "../../ui/index.ts";
import type { Shown } from "./desk.ts";
import type { Pair, Seat } from "./pair.ts";
import { Screen, type Around } from "./screen.ts";
import { pair as said, type BlankView, type PageView } from "./view.ts";

const words = {
  release: ["放回弹窗", "Back to a dialog"], back: ["回到“{title}”", "Back to “{title}”"], tools: ["对这个条目的操作", "What can be done with it"],
  empty: ["点开一条任务或决策，就会显示在这里。", "Open a task or a decision, and it shows here."],
} as const satisfies Record<string, Words>;
const Held = component({
  id: "detail-side", name: ["侧边的详情", "Details at the side"], purpose: ["在笔记旁边显示一个条目，可以返回，也可以放回弹窗。", "Shows one item beside the notes, with a way back and one into a dialog."],
  props: { draw: s.own<() => Child>() }, words: {}, role: "group", keys: [], states: { rest: ["平时", "At rest"] },
}, () => ({ draw }) => draw());
interface Leaf { readonly shown: Shown; readonly view: PageView | BlankView; readonly life: Life; readonly from: HTMLElement | null }

/** The page of an item as a view beside the notes. The open view is the whole state: while it is there items open in it, and once it is closed they open in a dialog again. */
export class Side extends Screen implements Seat {
  readonly #view: ViewScreen;
  readonly #leaves = state<readonly Leaf[]>([]);
  #around: Around | null = null;

  constructor(ui: Screens, writing: FieldsService, pair: Pair, view: ViewScreen) { super(ui, writing, pair, () => null); this.#view = view; }

  protected override get around(): Around | null { return this.#view.signal.aborted ? null : this.#around; }
  override get roomy(): boolean { return false; }
  override get open(): boolean { return super.open && (this.ui.visible?.(sideView) ?? true); }
  override places(): readonly [] { return []; }
  override front(): void { void this.ui.open(sideView, (this.#view.input ?? {}) as Json); }

  override show(shown: Shown, how: "open" | "into" | "instead"): void {
    const { element, life: whole } = this.#around!, before = this.#leaves.peek(), top = before.at(-1), life = whole.child(), active = element.ownerDocument.activeElement;
    const leaf: Leaf = { shown, life, view: this.viewOf(shown, life), from: active && element.contains(active) ? active as HTMLElement : null };
    this.#leaves.value = [...how === "instead" ? before.slice(0, -1) : before, leaf];
    if (how === "instead") top?.life.end();
    this.#named();
  }
  override back(): void {
    const top = this.#leaves.peek().at(-1);
    if (!top || this.#leaves.peek().length < 2) return;
    if (top.shown.mayLeave || !top.shown.writing) this.#leave(top);
    else this.leaves(top.shown).then(yes => { if (yes) this.#leave(top); }).catch(error => { this.ui.host.report(error); });
  }
  override close(): void { for (const leaf of [...this.#leaves.peek()].reverse()) this.#leave(leaf); }
  #leave(leaf: Leaf): void {
    if (!this.#leaves.peek().includes(leaf)) return;
    this.#leaves.value = this.#leaves.peek().filter(one => one !== leaf);
    leaf.life.end();
    if (leaf.from?.isConnected) leaf.from.focus();
    this.#named();
    void this.desk.closed(leaf.shown);
  }
  /** Obsidian keeps what stands here, so that it is there again after a restart. */
  #named(): void {
    const { desk: { top } } = this, shown = this.#leaves.peek().at(-1)?.shown ?? top;
    this.#view.title(this.say(shown?.title ? asWritten(shown.title) : said(sideView.name)));
    this.#view.keep?.(shown && this.desk.holds(shown.key as Place["item"]) ? { item: shown.key } : {});
  }

  async #release(): Promise<void> {
    const { top } = this.desk;
    if (top && !await this.leaves(top)) return;
    this.#view.close();
    if (top && "item" in top) await this.pair.open({ item: top.key as Place["item"] });
  }
  #draw(): Child {
    const leaves = this.#leaves.value, top = leaves.at(-1), below = leaves.at(-2);
    const actions: readonly Tool[] = [
      ...below ? [{ id: "back", icon: "arrow-left", label: fill(words.back, { title: asWritten(below.shown.title) }), onPress: () => { this.back(); } }] : [],
      ...(top?.view.tools() ?? []).map(one => ({ id: one.id, icon: one.icon ?? "circle", label: one.label, blocked: one.blocked, onPress: one.onPress })),
      { id: "release", icon: "picture-in-picture-2", label: words.release, onPress: () => this.#release() },
    ];
    const tools: readonly Tool[] = actions.map(one => ({ id: one.id, icon: one.icon ?? "ellipsis", label: one.label, ...(one.blocked && { blocked: one.blocked }), onPress: one.onPress }));
    return h(Frame, { title: top ? asWritten(top.shown.title) : said(sideView.name), tools },
      ...leaves.map(leaf => h(Native, { key: leaf.shown.key, mount: (element: HTMLElement, life: Life) => {
        const draw = () => [leaf.view.heading(), leaf.view.body()], drawn = mount(this.ui.host, element, () => h(Held, { draw }));
        element.classList.add("orbit-dialog-text");
        life.own(() => { drawn.end(); });
        life.effect(() => { element.hidden = element.inert = this.#leaves.value.at(-1) !== leaf; });
      } })),
      !top && h(EmptyState, { reason: words.empty }));
  }

  /** Ends with the view: words that are being typed stay as drafts, like those of a dialog that is closed. */
  begin(stay: Stay): void {
    const draw = () => this.#draw(), { element, life } = mount(this.#view, stay, () => h(Held, { draw }));
    this.#around = { element, life };
    this.keys(this.#around);
    this.pair.side = this;
    life.own(() => {
      if (this.pair.side === this) this.pair.side = null;
      for (const { shown } of [...this.#leaves.peek()].reverse()) void this.desk.closed(shown);
    });
    const last = place.check(this.#view.look ?? this.#view.input);
    if (last.ok) this.desk.open(last.value).catch(error => { this.ui.host.report(error); });
  }
}
