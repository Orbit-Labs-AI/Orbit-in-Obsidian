import type { App } from "obsidian";
import { Compartment, type Extension } from "@codemirror/state";
import { placeholder, type EditorView, type ViewUpdate } from "@codemirror/view";
import { onScreenKeyboard, setLocked, type Core, type CoreOptions } from "./core.ts";
import { picksChangeReason, picksEqual, picksOf } from "./picks.ts";
import { bindFrameControl, resolveFrame } from "./frame.ts";
import { Component, giveUp, look, Platform } from "./internals.ts";
import type { FieldClock } from "./ports.ts";
import { nativeCore } from "./native.ts";
import { plainCore } from "./plain.ts";
import { registeredTriggers } from "./triggers.ts";
import type { Asking, Field, FieldHost, FieldOptions, Picked, PicksChangeReason, Trigger } from "./types.ts";
import { standalone, FIELD_WORDS, say } from "./words.ts";

export function noteOf(app: App, note: FieldOptions["note"] = ""): () => string {
  if (typeof note !== "string") return note;
  const file = app.vault.getFileByPath(note);
  return () => file?.path ?? note;
}

export interface Inner {
  readonly triggers?: Iterable<Trigger>;
  readonly sends?: boolean;
  readonly asksAgents?: Asking["asksAgents"];
  readonly clock?: FieldClock;
  readonly pasting?: Extension;
  onUpdate?(typed: boolean, update: ViewUpdate): void;
}

let nextFieldPane = 0;

export class OrbitField extends Component implements Field {
  readonly el: HTMLElement;
  readonly #core: Core;
  readonly #paneId = "field-pane-" + String(++nextFieldPane);
  readonly #shape: "line" | "short" | "long";
  readonly #note: () => string;
  readonly #triggers: Iterable<Trigger>;
  readonly #onPicks: ((picks: readonly Picked[], why: PicksChangeReason) => void) | undefined;
  #lastPicks: readonly Picked[] = [];
  #locked = false;

  constructor(host: Pick<FieldHost, "app" | "language">, parent: HTMLElement, options: FieldOptions, inner: Inner) {
    super();
    const { app } = host;
    const { shape = "short" } = options;
    this.#shape = shape;
    this.#note = noteOf(app, options.note);
    this.#triggers = inner.triggers ?? registeredTriggers(app);
    this.#onPicks = options.onPicks;
    this.el = parent.createDiv({ cls: "orbit-field", attr: { "data-shape": shape } });
    const win = parent.ownerDocument.defaultView;
    if (win && options.enter === "send") onScreenKeyboard(win);
    const language = host.language ?? standalone, hint = new Compartment();
    let shown = options.hint ?? "";
    const core: CoreOptions = {
      parent,
      shape,
      text: options.text ?? "",
      hint: hint.of(shown ? placeholder(shown) : []), language,
      get enterSends() { return shape === "line" || options.enter === "send" && !(win && onScreenKeyboard(win)); },
      sends: inner.sends ?? false, asksAgents: inner.asksAgents ?? false,
      ...(inner.clock ? { clock: inner.clock } : {}),
      ...(inner.pasting ? { pasting: inner.pasting } : {}),
      note: this.#note,
      onChange: (typed, update) => {
        inner.onUpdate?.(typed, update);
        const nextPicks = picksOf(update.state);
        if (!picksEqual(this.#lastPicks, nextPicks)) {
          const prevPicks = this.#lastPicks;
          this.#lastPicks = nextPicks;
          const why = picksChangeReason(update.transactions);
          this.#onPicks?.(nextPicks, why);
          this.#tellTriggerPicks(prevPicks, nextPicks, why);
        }
        if (typed) options.onInput?.();
      },
      onSubmit: () => {
        options.onSubmit?.();
        return Boolean(options.onSubmit);
      },
      onEscape: () => {
        if (options.onEscape) options.onEscape();
        else this.#core.replay({ key: "Escape", code: "Escape" });
        return true;
      },
    };
    const { Base } = look(app, language);
    let made: Core | undefined;
    if (Base) {
      try {
        made = nativeCore(app, this.el, core, Base);
      } catch (error) {
        giveUp(app, error, language);
        this.el.empty();
      }
    }
    this.#core = made ?? plainCore(app, this.el, core, inner.triggers ?? registeredTriggers(app));
    this.el.dataset.kind = this.#core.kind;
    const box = this.#core.view.contentDOM;
    const frame = resolveFrame(parent, options.frame);
    this.register(language.subscribe(now => {
      const description = say(Platform.isMacOS ? FIELD_WORDS.tabDescriptionMac : FIELD_WORDS.tabDescriptionOther, now);
      bindFrameControl(box, options.label, shape !== "line", shape === "line" ? undefined : description, frame, this.el);
      const next = options.hint ?? "";
      if (next !== shown) {
        shown = next;
        this.view.dispatch({ effects: hint.reconfigure(next ? placeholder(next) : []) });
      }
    }));
  }

  get kind(): "native" | "plain" {
    return this.#core.kind;
  }

  get view(): EditorView {
    return this.#core.view;
  }

  get text(): string {
    return this.#core.text;
  }

  set text(value: string) {
    this.#core.text = value;
    if (this.#locked) setLocked(this.view, true);
  }

  get empty(): boolean {
    return (
      !/\S/.test(this.view.state.doc.sliceString(0, 2000))
      && (this.view.state.doc.length <= 2000 || !this.text.trim())
    );
  }

  get composing(): boolean {
    return this.view.composing;
  }

  get locked(): boolean {
    return this.#locked;
  }

  set locked(value: boolean) {
    if (value === this.#locked) return;
    this.#locked = value;
    setLocked(this.view, value);
    this.el.toggleClass("is-locked", value);
    this.view.contentDOM.setAttribute("aria-busy", String(value));
  }

  focus(at: "end" | number | { readonly x: number; readonly y: number } = "end"): void {
    const { view } = this;
    this.#core.focus();
    const len = view.state.doc.length;
    const pos =
      at === "end"
        ? len
        : typeof at === "number"
          ? Math.max(0, Math.min(at, len))
          : (view.posAtCoords(at, false) ?? len);
    view.dispatch({ selection: { anchor: pos }, userEvent: "select" });
  }

  insert(text: string): void {
    this.view.dispatch({
      ...this.view.state.replaceSelection(text),
      userEvent: "input.paste",
      scrollIntoView: true,
    });
  }

  search(replace = false): void {
    this.#core.search(replace);
  }

  #tellTriggerPicks(prev: readonly Picked[], next: readonly Picked[], why: PicksChangeReason): void {
    for (const trigger of this.#triggers) {
      if (!trigger.onPicks) continue;
      const before = prev.filter(pick => pick.trigger === trigger.id);
      const after = next.filter(pick => pick.trigger === trigger.id);
      if (why === "closed" ? before.length > 0 : !picksEqual(before, after)) {
        trigger.onPicks({
          where: this.#shape,
          note: this.#note(),
          pane: this.#paneId,
          picks: after,
          why,
          refresh: () => {},
        });
      }
    }
  }

  override onunload(): void {
    if (this.#lastPicks.length) {
      const prev = this.#lastPicks;
      this.#lastPicks = [];
      this.#onPicks?.([], "closed");
      this.#tellTriggerPicks(prev, [], "closed");
    }
    this.#core.close();
    this.el.remove();
  }
}

export function createField(
  host: FieldHost,
  parent: HTMLElement,
  options: FieldOptions,
  triggers?: Iterable<Trigger>,
  pasting?: Extension,
): Field {
  return host.owner.addChild(
    new OrbitField(host, parent, options, {
      triggers: triggers ?? registeredTriggers(host.app),
      ...(pasting ? { pasting } : {}),
    }),
  );
}
