import { sideView } from "../../contracts/detail.ts";
import type { FieldsService } from "../../contracts/editor.ts";
import { asWritten, Button, confirm, fill, h, menu, openDialog, toast, withSurfacePlace, type Child, type DialogSpec, type From, type Life, type Line as MenuLine, type Screens, type Words } from "../../ui/index.ts";
import { Blank } from "./blank.ts";
import type { Desk, DeskPorts, Shown, Stage } from "./desk.ts";
import type { Page, Saved } from "./page.ts";
import type { Pair, Seat } from "./pair.ts";
import { commandOf } from "./rules.ts";
import { BlankView, pair, PageView, sentOf, type DetailForm } from "./view.ts";

type Told = Parameters<DeskPorts["tell"]>[0];
const words = { beside: ["在旁边打开", "Open beside"], side: ["固定在侧边", "Hold at the side"], created: ["已新建“{title}”", "Created “{title}”"], said: ["“{title}”：{says}", "{title}: {says}"], asked: ["“{title}”{says}", "“{title}” {says}"], untitled: ["没有标题的条目", "An item without a title"], undo: ["撤销", "Undo"], open: ["打开", "Open"], goOn: ["接着写", "Go on with it"],
  full: ["这台设备存不下刚写的内容", "This device has no room for what you just wrote"], fullSays: ["关闭后，它只保留到 Obsidian 退出为止。需要保留时可一键复制文字。", "If you close this, it is kept only until Obsidian quits. Copy the text first if you need it."], leave: ["仍然关闭", "Close anyway"], copy: ["复制文字", "Copy text"], copied: ["已复制未保存的文字", "Copied unsaved text"], copyFailed: ["未能复制到剪贴板", "Could not copy to clipboard"] } satisfies Record<string, Words>;
const TEXT = "input, textarea, [contenteditable='true'], .cm-content";

export interface Around { readonly element: HTMLElement; readonly life: Life }
/** From this width of the window on, two dialogs can both be read. */
const PAIR_FROM_PX = 1_040;

export class Screen implements Stage, Seat {
  readonly ui: Screens;
  readonly writing: FieldsService;
  readonly pair: Pair;
  readonly #near: () => Seat | null;
  desk!: Desk;
  #form: DetailForm | null = null;
  protected readonly pages = new WeakMap<Shown, PageView>();
  readonly #blanks = new WeakMap<Blank, BlankView>();
  readonly #leaving = new Map<Shown, Promise<boolean>>();

  constructor(ui: Screens, writing: FieldsService, pair: Pair, near: () => Seat | null) { this.ui = ui; this.writing = writing; this.pair = pair; this.#near = near; }

  /** What it stands in, as long as that is there. */
  protected get around(): Around | null { return this.#form?.layer.open ? this.#form.layer : null; }
  get open(): boolean { return this.around !== null; }
  get roomy(): boolean { return (this.#form?.layer.element.ownerDocument.defaultView?.innerWidth ?? 0) >= PAIR_FROM_PX; }
  front(): void { this.#form?.layer.focus(); }

  say(words: Words): string { return this.ui.host.language.peek() === "zh" ? words[0] : words[1]; }
  sent(saved: Saved) { return sentOf(saved, one => this.say(one)); }

  show(shown: Shown, how: "open" | "into" | "instead"): void {
    const spec = this.#spec(shown), form = this.#form;
    if (how === "open" || !form?.layer.open) {
      const near = this.#near();
      if (near instanceof Screen && near.#form) near.#form.beside(spec); else openDialog(this.ui.here, this.ui.host.life, spec);
    }
    else if (how === "into") form.go(spec);
    else form.instead(spec);
  }
  async leaves(shown: Shown): Promise<boolean> {
    if (shown.mayLeave || !shown.writing) return true;
    let leaving = this.#leaving.get(shown);
    if (!leaving) {
      leaving = shown.keeps().then(kept => kept || this.#ask(shown)).finally(() => { this.#leaving.delete(shown); });
      this.#leaving.set(shown, leaving);
    }
    return shown.mayLeave = await leaving;
  }
  #ask(shown: Shown): Promise<boolean> {
    const at = this.around, { promise, resolve } = Promise.withResolvers<boolean>();
    if (!at) return Promise.resolve(true);
    const text = shown.unsavedText();
    const also = text ? h(Button, {
      icon: "copy", label: words.copy,
      onPress: async ({ at }: From) => {
        try {
          await at.ownerDocument.defaultView!.navigator.clipboard.writeText(text);
          toast(this.ui.here, { key: "detail:copy", text: words.copied });
        } catch {
          toast(this.ui.here, { key: "detail:copy", text: words.copyFailed, tone: "warn" });
        }
      },
    }) : undefined;
    const asked = confirm({ title: words.full, says: words.fullSays, ...(also && { also }), act: { label: words.leave, onPress: () => { resolve(true); } } })({ at: at.element, ground: this.ui.here, life: at.life, event: at.element.ownerDocument.createEvent("Event") });
    if (asked) asked.life.own(() => { resolve(false); }); else resolve(false);
    return promise;
  }
  #holds(shown: Shown, go: () => void): boolean {
    if (shown.mayLeave || !shown.writing) return false;
    this.leaves(shown).then(yes => { if (yes) go(); }).catch(error => { this.ui.host.report(error); });
    return true;
  }
  back(): void { if (this.#form?.layer.open) this.#form.back(); }
  close(): void { this.#form?.layer.close("done"); }

  tell({ key, title, says, tone, lasting, arrives, item, undo, blank, created }: Told): void {
    const action = undo ? { label: words.undo, onPress: ({ event }: From) => undo(event) } : item ? { label: words.open, onPress: () => this.pair.open({ item }) } : blank ? { label: words.goOn, onPress: () => this.desk.resume(blank) } : undefined;
    const name = title ? asWritten(title) : words.untitled;
    toast(this.ui.here, { key, text: created ? fill(words.created, { title: name }) : fill(/[?!.…？！。]$/.test(title) ? words.asked : words.said, { title: name, says: pair(says) }), ...(tone && { tone }), ...(lasting && { lasting }), ...(arrives && { arrives }), ...(action && { action }) });
  }

  /** Where else the item that is shown can stand. */
  places(page: Page): readonly MenuLine[] {
    return [
      ...this.desk.under(page) && this.roomy && !this.#near() ? [{ id: "detail.beside", icon: "columns-2", label: words.beside, onPress: () => this.#moves(page, () => this.pair.open({ item: page.key, beside: true }, false, this.desk), () => { this.back(); }) }] : [],
      { id: "detail.side", icon: "panel-right", label: words.side, onPress: () => this.#moves(page, () => this.ui.open(sideView, { item: page.key }), () => { this.close(); }) },
    ];
  }
  /** It leaves here before it opens there: the same item never stands twice, and what is being typed goes along as a draft. */
  async #moves(page: Page, there: () => Promise<unknown>, leave: () => void): Promise<void> {
    if (!await this.leaves(page)) return;
    leave();
    await there();
  }

  protected viewOf(shown: Shown, life: Life): PageView | BlankView {
    if (shown instanceof Blank) {
      const view = new BlankView(this, shown, life);
      this.#blanks.set(shown, view);
      return view;
    }
    const view = new PageView(this, shown, life);
    this.pages.set(shown, view);
    return view;
  }
  #spec(shown: Shown): DialogSpec<Record<string, never>> {
    let view: PageView | BlankView | null = null;
    const viewOf = (form: DetailForm) => {
      if (view) return view;
      this.#form = form;
      view = this.viewOf(shown, form.layer.life);
      view.form = form;
      this.keys(form.layer);
      return view;
    };
    return {
      key: `detail:${shown.key}`, title: shown.title ? asWritten(shown.title) : pair(shown instanceof Blank ? shown.data.creates!.name : shown.data.name), start: {}, width: shown.data.wide && !(shown instanceof Blank) && shown.says[shown.data.wide]?.value ? "large" : "medium", ...(shown instanceof Blank ? {} : { surface: "detail.open" }),
      heading: form => viewOf(form).heading(), draw: (form): Child => withSurfacePlace(
        { kind: "dialog", features: [`${shown.data.kind}.${shown instanceof Blank ? "create" : "edit"}`, "detail.item"] },
        viewOf(form).body(),
      ),
      holds: go => this.#holds(shown, go), onClose: () => { void this.desk.closed(shown); },
    };
  }

  protected keys(layer: Around): void {
    const { desk } = this;
    if (this.#keyed === layer) return;
    this.#keyed = layer;
    layer.life.own(() => {
      if (this.#keyed === layer) this.#keyed = null;
      if (this.#form?.layer === layer) this.#form = null;
    });
    for (const sign of ["pointerdown", "focusin"] as const) layer.life.on(layer.element, sign, () => { this.pair.use(desk); }, { capture: true });
    layer.life.on(layer.element, "keydown", event => {
      const target = event.target as Element, row = target.closest<HTMLElement>('[role="row"][data-id]'), inside = target.closest(TEXT) ? "text" : row ? "row" : "page", top = desk.top;
      const mod = event.metaKey || event.ctrlKey, composing = event.isComposing || event.keyCode === 229;
      const command = commandOf({ key: event.key, alt: event.altKey, mod, shift: event.shiftKey, composing, prevented: event.defaultPrevented }, top instanceof Blank ? "blank" : inside);
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      if (top instanceof Blank) { void (this.#blanks.get(top)?.create(event) ?? desk.create(top, event)); return; }
      if (!top) return;
      if (command === "next" || command === "previous") void desk.go(command === "next" ? 1 : -1);
      else if (command === "up" || command === "down") void top.shift(row!.closest('[role="region"]')?.querySelector<HTMLElement>("[data-part]")?.dataset["part"] ?? "", row!.dataset["id"]!, command === "down" ? 1 : -1, event);
      else if (command === "back") this.back();
      else if (command === "forward") void desk.forward();
      else if (command === "undo") void top.undo(event);
      else if (command === "actions") menu(() => this.pages.get(top)?.rare() ?? [])({ at: layer.element.ownerDocument.activeElement ?? layer.element, ground: this.ui.here, life: layer.life, event });
      else if (command === "step" && !top.question.peek()) { const now = top.now.peek(), step = now?.fate === "here" && now.steps.find(one => one.id === now.next); if (step) void top.take(step, event); else this.pages.get(top)?.begin(); }
    }, { capture: true });
  }
  #keyed: Around | null = null;
}
