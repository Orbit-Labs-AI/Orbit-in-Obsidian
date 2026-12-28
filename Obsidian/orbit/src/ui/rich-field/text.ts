import { Component } from "obsidian";
import { isComposingKey } from "./core.ts";
import type { OrbitField } from "./field.ts";
import { draw, handleCheckboxTick, lively, sourceAt } from "./show.ts";
import type { Base, FieldHost, Picked, SettleResult, Text, TextOptions, Tick, Ticked } from "./types.ts";
import { FIELD_WORDS, say } from "./words.ts";
import { Writer, type BarRenderer, type Shared } from "./writer.ts";

function scrollBy(el: HTMLElement, by: number): void {
  const win = el.ownerDocument.defaultView;
  if (!win) return;
  for (let up = el.parentElement; up; up = up.parentElement) {
    if (up.scrollHeight > up.clientHeight && /auto|scroll/.test(win.getComputedStyle(up).overflowY)) {
      up.scrollTop += by;
      return;
    }
  }
}

export class OrbitText extends Writer implements Text {
  protected readonly action = "save";
  readonly el: HTMLElement;
  field: OrbitField | null = null;
  readonly #rest: HTMLElement;
  readonly #show: BarRenderer;
  readonly #onTick: ((tick: Tick) => Promise<Ticked | void>) | undefined;
  #base: Base;
  #drawn: Component | undefined;
  #openedAt = 0;
  #tickError: string | undefined;

  constructor(host: FieldHost, parent: HTMLElement, options: TextOptions, shared: Shared) {
    super(host, options, shared);
    this.syncLanguage(parent);
    this.attachFrame(parent);
    this.#base = options.base;
    this.#onTick = options.onTick;
    const { shape = "short" } = options;
    const doc = parent.ownerDocument;
    this.el = doc.createElement("div");
    this.el.className = "orbit-text";
    this.el.setAttribute("data-shape", shape);
    this.el.setAttribute("tabindex", "0");
    this.el.setAttribute("role", "group");
    this.el.setAttribute("aria-label", options.label);
    this.el.setAttribute("aria-description", say(FIELD_WORDS.enterToEdit, this.language));
    parent.appendChild(this.el);

    this.#rest = doc.createElement("div");
    this.#rest.className = "orbit-shown markdown-rendered";
    this.#rest.setAttribute("data-shape", shape);
    this.el.appendChild(this.#rest);
    this.#show = this.bar(this.el);

    lively(
      host.app,
      this,
      this.#rest,
      this.note,
      this.#onTick
        ? (box, event) =>
            handleCheckboxTick(box, event, {
              el: this.#rest,
              text: () => this.#base.text,
              onTick: this.#onTick!,
              isBusy: () => Boolean(this.writing.views.size || this.writing.away),
              onResult: ({ base, text }) => {
                const next =
                  base ?? (text !== undefined ? { text, revision: this.#base.revision } : undefined);
                if (!next) return;
                this.#tickError = undefined;
                if (this.field || this.writing.mine) {
                  this.changed(next);
                  return;
                }
                this.#base = next;
                this.writing.base = next;
                if (!this.gone) void this.#draw();
                this.writing.tell();
              },
              onError: reason => {
                this.#tickError = reason;
                this.refresh();
              },
              onClearError: () => {
                if (this.#tickError) {
                  this.#tickError = undefined;
                  this.refresh();
                }
              },
            })
        : undefined,
    );

    this.registerDomEvent(this.el, "click", event => {
      const target = event.target as Element | null;
      const chosen = this.el.ownerDocument.defaultView?.getSelection();
      if (
        this.field
        || (chosen && !chosen.isCollapsed)
        || target?.closest(
          "a, button, input, summary, .internal-embed, .callout-fold, .orbit-writing-bar",
        )
      ) {
        return;
      }
      this.edit({ x: event.clientX, y: event.clientY });
    });

    this.registerDomEvent(this.el, "keydown", event => {
      if (!this.field && event.target === this.el && event.key === "Enter" && !isComposingKey(event)) {
        event.preventDefault();
        this.edit();
      }
    });

    void this.#draw();
  }

  async #draw(): Promise<void> {
    const { shape = "short", hint = "" } = this.options;
    const { text } = this.#base;
    const doc = this.el.ownerDocument;
    const next = doc.createElement("div");
    const old = this.#drawn;
    const owner = (this.#drawn = this.addChild(new Component()));
    if (text.trim()) {
      await draw(this.host.app, next, text, shape, this.note(), owner, {
        interactiveCheckboxes: Boolean(this.#onTick),
      });
    } else {
      const span = doc.createElement("span");
      span.className = "orbit-hint";
      span.textContent = hint;
      next.appendChild(span);
    }
    if (old) this.removeChild(old);
    if (this.#drawn === owner && !this.gone) {
      this.#rest.replaceChildren(...next.childNodes);
    } else {
      this.removeChild(owner);
    }
  }

  protected override restore(text: string, picks?: readonly Picked[]): void {
    super.restore(text, picks);
    if (!this.field && !this.gone && (text !== this.#base.text || this.writing.sending)) this.#open();
  }

  edit(at?: { readonly x: number; readonly y: number }): OrbitField {
    if (this.field) return this.field;
    const word = at ? sourceAt(this.#rest, this.#base.text, at) : null;
    const field = this.#open();
    field.focus(word ?? at ?? "end");
    const caret = at && field.view.coordsAtPos(field.view.state.selection.main.head);
    if (caret && (at.y < caret.top || at.y > caret.bottom)) {
      scrollBy(this.el, (caret.top + caret.bottom) / 2 - at.y);
    }
    return field;
  }

  #open(): OrbitField {
    const { shape = "short" } = this.options;
    const { writing } = this;
    this.#tickError = undefined;
    this.#openedAt = writing.settled;
    const field = this.open(this.el, {
      ...this.options,
      shape,
      text: writing.mine ? writing.read() : this.#base.text,
      onSubmit: () => this.#leave(true),
      onEscape: () => {
        if (this.writing.away) return;
        if (shape === "line") void this.#back();
        else this.#leave(false);
      },
    });
    this.field = field;
    this.el.prepend(field.el);
    this.#rest.style.display = "none";
    this.el.classList.add("is-edited");
    this.el.addEventListener("focusout", this.#left);
    return field;
  }

  readonly #left = (event: FocusEvent): void => {
    const to = event.relatedTarget as Element | null;
    const above = to?.closest(".modal-container");
    if (
      this.el.contains(to)
      || to?.closest(".menu, .suggestion-container, .prompt")
      || (above && !above.contains(this.el))
      || !this.el.ownerDocument.hasFocus()
    ) {
      return;
    }
    this.#leave(false);
  };

  get #same(): boolean {
    return this.field?.text === (this.writing.base ?? this.#base).text;
  }

  #leave(explicit: boolean): void {
    if (!this.field || this.writing.away) return;
    if (this.writing.theirs) return;
    if (!explicit && (this.writing.failed || this.writing.restored || this.writing.mergedNotice)) return;
    if (this.#same) void this.#back();
    else void this.send();
  }

  async #back(): Promise<void> {
    if (this.writing.away) return;
    await this.writing.forget(this.#base, { withdraw: true });
    await this.#close();
  }

  async #close(): Promise<void> {
    const { field } = this;
    await this.#draw();
    if (!field || field !== this.field || this.writing.mine) return;
    this.el.removeEventListener("focusout", this.#left);
    const had = this.el.contains(this.el.ownerDocument.activeElement);
    this.shut(field);
    this.field = null;
    this.#rest.style.display = "";
    this.el.classList.remove("is-edited");
    if (had) this.el.focus({ preventScroll: true });
  }

  settle(): Promise<SettleResult> {
    return this.runSettle(async () => {
      const { writing } = this;
      await this.ready;
      await writing.whenLoaded();
      if (writing.away) {
        await this.awaitInFlight();
      } else if (this.field) {
        if (writing.theirs || writing.failed || writing.restored || writing.mergedNotice) {
          if (writing.mine) await writing.flush();
          return this.unsettledResult();
        }
        if (this.#same) {
          await this.#back();
          return "saved";
        }
        await this.send();
        await this.awaitInFlight();
      }
      if (writing.mine && !writing.away) await writing.flush();
      const clean =
        !writing.away
        && !writing.mine
        && !writing.theirs
        && !writing.failed
        && !writing.restored
        && !writing.mergedNotice;
      return clean ? "saved" : this.unsettledResult();
    });
  }

  protected sent(base: Base | undefined): void {
    this.#tickError = undefined;
    this.#openedAt = this.writing.settled;
    if (base) this.#base = base;
    if (this.field) void this.#close();
    else if (!this.gone) void this.#draw();
  }

  override changed(theirs: Base): boolean {
    if (this.writing.away) return super.changed(theirs);
    this.#tickError = undefined;
    this.#base = theirs;
    if (!this.field) void this.#draw();
    if (this.field || this.writing.mine) return super.changed(theirs);
    this.writing.base = theirs;
    this.writing.tell();
    return true;
  }

  protected refresh(): void {
    if (!this.#show) return;
    const { writing, field } = this;
    if (
      writing.base
      && (writing.base.revision !== this.#base.revision || writing.base.text !== this.#base.text)
    ) {
      this.#base = writing.base;
      if (!field && !this.gone) void this.#draw();
    }
    if (field && writing.settled !== this.#openedAt && !writing.mine && !writing.away) {
      this.#openedAt = writing.settled;
      void this.#close();
      return;
    }
    const away = Boolean(writing.away);
    if (field && field.locked !== away) field.locked = away;
    const lang = this.language;
    if (field && writing.restored && !writing.theirs) {
      const when = new Date(writing.restored).toLocaleString();
      const suffix = lang === "zh" ? "。" : ".";
      this.#show({
        tone: "info",
        message: `${say(FIELD_WORDS.notSavedYetAt, lang)}${when}${suffix}`,
        actions: [
          { label: say(FIELD_WORDS.save, lang), primary: true, onClick: () => this.#leave(true) },
          { label: say(FIELD_WORDS.throwAway, lang), onClick: () => { void this.#back(); } },
        ],
      });
    } else if (this.#tickError && !writing.theirs && !writing.failed) {
      this.#show({
        tone: "error",
        message: this.formatColon(say(FIELD_WORDS.notSaved, lang), this.#tickError),
      });
    } else {
      this.say(this.#show);
    }
  }

  override onunload(): void {
    const { field, writing } = this;
    this.el.removeEventListener("focusout", this.#left);
    if (field) {
      if (
        writing.mine
        && !writing.restored
        && !writing.mergedNotice
        && !writing.theirs
        && !writing.failed
        && !writing.away
        && !this.#same
      ) {
        void this.send();
      }
      this.field = null;
      this.shut(field);
    }
    this.goodbye();
    this.el.remove();
  }
}

export function createText(
  host: FieldHost,
  parent: HTMLElement,
  options: TextOptions,
  shared: Shared,
): Text {
  return host.owner.addChild(new OrbitText(host, parent, options, shared));
}
