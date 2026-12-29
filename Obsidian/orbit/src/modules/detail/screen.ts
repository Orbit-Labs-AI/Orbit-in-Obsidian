import type { FieldsService } from "../../contracts/editor.ts";
import type { Draw, Screen as Surface, Stay } from "../../kernel/index.ts";
import { asWritten, confirm, fill, menu, openDialog, toast, withSurfacePlace, type Child, type DialogSpec, type From, type Life, type Screens, type Words } from "../../ui/index.ts";
import { Blank } from "./blank.ts";
import type { Desk, DeskPorts, Shown, Stage } from "./desk.ts";
import type { Saved } from "./page.ts";
import { commandOf } from "./rules.ts";
import { BlankView, hasBeside, pair, PageView, sentOf, type DetailForm } from "./view.ts";

type Told = Parameters<DeskPorts["tell"]>[0];
const words = { created: ["已新建“{title}”", "Created “{title}”"], said: ["“{title}”：{says}", "{title}: {says}"], untitled: ["没有标题的条目", "An item without a title"], undo: ["撤销", "Undo"], open: ["打开", "Open"], goOn: ["接着写", "Go on with it"],
  full: ["这台设备存不下刚写的内容", "This device has no room for what you just wrote"], fullSays: ["关闭后，它只保留到 Obsidian 退出为止。可以先不关闭，把它复制到别处。", "If you close this, it is kept only until Obsidian quits. You can stay and copy it to another place first."], leave: ["仍然关闭", "Close anyway"] } satisfies Record<string, Words>;
const TEXT = "input, textarea, [contenteditable='true'], .cm-content";

export class Screen implements Stage {
  readonly ui: Screens;
  readonly writing: FieldsService;
  desk!: Desk;
  #form: DetailForm | null = null;
  readonly #pages = new WeakMap<Shown, PageView>();
  readonly #leaving = new Map<Shown, Promise<boolean>>();

  constructor(ui: Screens, writing: FieldsService) { this.ui = ui; this.writing = writing; }

  say(words: Words): string { return this.ui.host.language.peek() === "zh" ? words[0] : words[1]; }
  sent(saved: Saved) { return sentOf(saved, one => this.say(one)); }

  show(shown: Shown, how: "open" | "into" | "instead"): void {
    const spec = this.#spec(shown), form = this.#form;
    if (how === "open" || !form?.layer.open) openDialog(this.ui.here, this.ui.host.life, spec);
    else if (how === "into") form.go(spec);
    else form.instead(spec);
  }
  async leaves(shown: Shown): Promise<boolean> {
    if (shown.mayLeave || !shown.writing) return true;
    let leaving = this.#leaving.get(shown);
    if (!leaving) {
      leaving = shown.keeps().then(kept => kept || this.#ask()).finally(() => { this.#leaving.delete(shown); });
      this.#leaving.set(shown, leaving);
    }
    return shown.mayLeave = await leaving;
  }
  #ask(): Promise<boolean> {
    const { layer } = this.#form!, { promise, resolve } = Promise.withResolvers<boolean>();
    if (!layer.open) return Promise.resolve(true);
    const asked = confirm({ title: words.full, says: words.fullSays, act: { label: words.leave, onPress: () => { resolve(true); } } })({ at: layer.element, ground: this.ui.here, life: layer.life, event: layer.element.ownerDocument.createEvent("Event") });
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

  tell({ key, title, says, tone, lasting, item, undo, blank, created }: Told): void {
    const action = undo ? { label: words.undo, onPress: ({ event }: From) => undo(event) } : item ? { label: words.open, onPress: () => this.desk.open({ item }) } : blank ? { label: words.goOn, onPress: () => this.desk.resume(blank) } : undefined;
    const name = title ? asWritten(title) : words.untitled;
    toast(this.ui.here, { key, text: created ? fill(words.created, { title: name }) : fill(words.said, { title: name, says: pair(says) }), ...(tone && { tone }), ...(lasting && { lasting }), ...(action && { action }) });
  }

  draw(draw: Draw, el: HTMLElement, life: Life, stay: Stay, input: unknown): void {
    const end = new AbortController(), { host } = this.ui;
    life.own(() => { end.abort(); });
    const surface: Surface & { readonly host: typeof host } = { el, signal: end.signal, input, host, title() {}, close: () => { this.close(); }, pressed: event => this.ui.pressed(event) };
    void Promise.resolve().then(() => draw(surface, stay)).catch(error => { host.report(error); });
  }

  #spec(shown: Shown): DialogSpec<Record<string, never>> {
    let view: PageView | BlankView | null = null;
    const viewOf = (form: DetailForm) => {
      if (view) return view;
      this.#form = form;
      if (shown instanceof Blank) view = new BlankView(this, shown, form.layer.life);
      else this.#pages.set(shown, view = new PageView(this, shown, form.layer.life));
      view.form = form;
      this.#keys(form);
      return view;
    };
    return {
      key: `detail:${shown.key}`, title: shown.title ? asWritten(shown.title) : pair(shown instanceof Blank ? shown.data.creates!.name : shown.data.name), start: {}, width: shown instanceof Blank || !hasBeside(shown) ? "medium" : "large",
      heading: form => viewOf(form).heading(), path: form => viewOf(form).path(), tools: form => viewOf(form).tools(),
      draw: (form): Child => withSurfacePlace(
        { kind: "dialog", features: [`${shown.data.kind}.${shown instanceof Blank ? "create" : "edit"}`, "detail.item"] },
        viewOf(form).body(),
      ),
      ...(!(shown instanceof Blank) && { aside: (form: DetailForm) => viewOf(form).aside() }),
      holds: go => this.#holds(shown, go), onClose: () => { void this.desk.closed(shown); },
    };
  }

  #keys(form: DetailForm): void {
    const { layer } = form, { desk } = this;
    if (this.#keyed === layer) return;
    this.#keyed = layer;
    layer.life.on(layer.element, "keydown", event => {
      const target = event.target as Element, row = target.closest<HTMLElement>('[role="row"][data-id]'), inside = target.closest(TEXT) ? "text" : row ? "row" : "page", top = desk.top;
      const mod = event.metaKey || event.ctrlKey, composing = event.isComposing || event.keyCode === 229;
      const command = commandOf({ key: event.key, alt: event.altKey, mod, shift: event.shiftKey, composing, prevented: event.defaultPrevented }, top instanceof Blank ? "blank" : inside);
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      if (top instanceof Blank) { void desk.create(top, event); return; }
      if (!top) return;
      if (command === "next" || command === "previous") void desk.go(command === "next" ? 1 : -1);
      else if (command === "up" || command === "down") void top.shift(row!.closest('[role="region"]')?.querySelector<HTMLElement>("[data-part]")?.dataset["part"] ?? "", row!.dataset["id"]!, command === "down" ? 1 : -1, event);
      else if (command === "back") this.back();
      else if (command === "undo") void top.undo(event);
      else if (command === "actions") menu(() => this.#pages.get(top)?.rare() ?? [])({ at: layer.element.ownerDocument.activeElement ?? layer.element, ground: this.ui.here, life: layer.life, event });
      else if (command === "step" && !this.#pages.get(top)?.answer(event)) { const now = top.now.peek(), step = now?.fate === "here" && now.steps.find(one => one.id === now.next); if (step) void top.take(step, event); }
    }, { capture: true });
  }
  #keyed: DetailForm["layer"] | null = null;
}
