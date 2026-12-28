import type { FieldsService } from "../../contracts/editor.ts";
import type { Draw, Screen as Surface, Stay } from "../../kernel/index.ts";
import { asWritten, fill, menu, openDialog, toast, type Child, type DialogSpec, type Life, type Screens, type Words } from "../../ui/index.ts";
import { Blank } from "./blank.ts";
import type { Desk, DeskPorts, Shown, Stage } from "./desk.ts";
import type { Saved } from "./page.ts";
import { commandOf } from "./rules.ts";
import { BlankView, pair, PageView, sentOf, type DetailForm } from "./view.ts";

type Told = Parameters<DeskPorts["tell"]>[0];
const words = { said: ["“{title}”：{says}", "{title}: {says}"], untitled: ["没有标题的条目", "An item without a title"], undo: ["撤销", "Undo"], open: ["打开", "Open"], goOn: ["接着写", "Go on with it"] } satisfies Record<string, Words>;
const TEXT = "input, textarea, [contenteditable='true'], .cm-content";

export class Screen implements Stage {
  readonly ui: Screens;
  readonly writing: FieldsService;
  desk!: Desk;
  #form: DetailForm | null = null;
  readonly #pages = new WeakMap<Shown, PageView>();

  constructor(ui: Screens, writing: FieldsService) { this.ui = ui; this.writing = writing; }

  say(words: Words): string { return this.ui.host.language.peek() === "zh" ? words[0] : words[1]; }
  sent(saved: Saved) { return sentOf(saved, one => this.say(one)); }

  show(shown: Shown, how: "open" | "into" | "instead"): void {
    const spec = this.#spec(shown), form = this.#form;
    if (how === "open" || !form?.layer.open) openDialog(this.ui.here, this.ui.host.life, spec);
    else if (how === "into") form.go(spec);
    else form.instead(spec);
  }
  back(): void { if (this.#form?.layer.open) this.#form.back(); }
  close(): void { this.#form?.layer.close("done"); }

  tell({ key, title, says, tone, lasting, item, undo, blank }: Told): void {
    const action = undo ? { label: words.undo, onPress: undo } : item ? { label: words.open, onPress: () => this.desk.open({ item }) } : blank ? { label: words.goOn, onPress: () => this.desk.resume(blank) } : undefined;
    toast(this.ui.here, { key, text: fill(words.said, { title: title ? asWritten(title) : words.untitled, says: pair(says) }), ...(tone && { tone }), ...(lasting && { lasting }), ...(action && { action }) });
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
      key: `detail:${shown.key}`, title: shown.title ? asWritten(shown.title) : pair(shown instanceof Blank ? shown.data.creates!.name : shown.data.name), start: {}, width: shown instanceof Blank ? "medium" : "large",
      heading: form => viewOf(form).heading(), path: form => viewOf(form).path(), tools: form => viewOf(form).tools(), draw: (form): Child => viewOf(form).body(),
      ...(!(shown instanceof Blank) && { aside: (form: DetailForm) => viewOf(form).aside() }),
      onClose: () => { void this.desk.closed(shown); },
    };
  }

  #keys(form: DetailForm): void {
    const { layer } = form, { desk } = this;
    if (this.#keyed === layer) return;
    this.#keyed = layer;
    layer.life.on(layer.element, "keydown", event => {
      const target = event.target as Element, row = target.closest<HTMLElement>('[role="row"][data-id]'), inside = target.closest(TEXT) ? "text" : row ? "row" : "page", top = desk.top;
      const mod = event.metaKey || event.ctrlKey, composing = event.isComposing || event.keyCode === 229;
      const command = commandOf({ key: event.key, alt: event.altKey, mod, shift: event.shiftKey, composing }, inside);
      if (top instanceof Blank ? !(event.key === "Enter" && mod && !composing) : !command || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      if (top instanceof Blank) { void desk.create(top, event); return; }
      if (!top) return;
      if (command === "next" || command === "previous") void desk.go(command === "next" ? 1 : -1);
      else if (command === "up" || command === "down") void top.shift(row!.closest('[role="region"]')?.querySelector<HTMLElement>("[data-part]")?.dataset["part"] ?? "", row!.dataset["id"]!, command === "down" ? 1 : -1, event);
      else if (command === "back") this.back();
      else if (command === "undo") void top.undo();
      else if (command === "actions") menu(() => this.#pages.get(top)?.rare() ?? [])({ at: layer.element.ownerDocument.activeElement ?? layer.element, ground: this.ui.here, life: layer.life, event });
      else if (command === "step" && !this.#pages.get(top)?.answer(event)) { const now = top.now.peek(), step = now?.fate === "here" && now.steps.find(one => one.id === now.next); if (step) void top.take(step, event); }
    }, { capture: true });
  }
  #keyed: DetailForm["layer"] | null = null;
}
