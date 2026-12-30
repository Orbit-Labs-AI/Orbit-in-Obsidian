import { stampText } from "../../shared/day.ts";
import { flattenOneLine, isComposingKey } from "./core.ts";
import type { OrbitField } from "./field.ts";
import { setAccessibleLabel } from "./frame.ts";
import { Component } from "./internals.ts";
import { draw, handleCheckboxTick, lively, sourceAt } from "./show.ts";
import type { Base, FieldHost, Picked, SettleResult, Shape, Text, TextOptions, Tick, Ticked } from "./types.ts";
import { FIELD_WORDS, say } from "./words.ts";
import { Writer, type BarRenderer, type Shared } from "./writer.ts";

interface ScrollSnapshot {
  readonly top: number;
  readonly max: number;
}

function isScrollable(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const win = el.ownerDocument.defaultView;
  if (!win) return false;
  return el.scrollHeight > el.clientHeight && /auto|scroll/.test(win.getComputedStyle(el).overflowY);
}

function scrollDelta(el: HTMLElement, by: number): number {
  const max = Math.max(0, el.scrollHeight - el.clientHeight);
  const before = el.scrollTop;
  el.scrollTop = Math.max(0, Math.min(max, before + by));
  return by - (el.scrollTop - before);
}

function scrollFrom(start: HTMLElement | null, el: HTMLElement, by: number): void {
  let remaining = by;
  if (isScrollable(start)) {
    remaining = scrollDelta(start, remaining);
    if (Math.abs(remaining) < 0.5) return;
  }
  for (let up: HTMLElement | null = el; up; up = up.parentElement) {
    if (up !== start && isScrollable(up)) {
      remaining = scrollDelta(up, remaining);
      if (Math.abs(remaining) < 0.5) return;
    }
  }
}

function captureScroll(primary: HTMLElement | null, fallback: HTMLElement): ScrollSnapshot | null {
  if (isScrollable(primary)) {
    return { top: primary.scrollTop, max: Math.max(0, primary.scrollHeight - primary.clientHeight) };
  }
  if (isScrollable(fallback)) {
    return { top: fallback.scrollTop, max: Math.max(0, fallback.scrollHeight - fallback.clientHeight) };
  }
  return null;
}

function applyScroll(target: HTMLElement, snap: ScrollSnapshot): void {
  const max = Math.max(0, target.scrollHeight - target.clientHeight);
  if (max <= 0) return;
  const desired = snap.max > 0 ? Math.round((snap.top / snap.max) * max) : snap.top;
  target.scrollTop = Math.max(0, Math.min(max, desired));
}

function editorTextOf(text: string, shape: Shape): string {
  return shape === "line" ? flattenOneLine(text).replace(/\r/g, " ") : text.replace(/\r\n?/g, "\n");
}

export class OrbitText extends Writer implements Text {
  protected readonly action = "save";
  readonly el: HTMLElement;
  field: OrbitField | null = null;
  readonly #rest: HTMLElement;
  readonly #strip: HTMLElement | undefined;
  readonly #show: BarRenderer;
  readonly #onTick: ((tick: Tick) => Promise<Ticked>) | undefined;
  #base: Base;
  #drawn: Component | undefined;
  #openedAt = 0;
  #tickError: string | undefined;
  #stopFocusOut: (() => void) | undefined;

  constructor(host: FieldHost, parent: HTMLElement, options: TextOptions, shared: Shared) {
    super(host, options, shared);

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

    parent.appendChild(this.el);

    this.#rest = doc.createElement("div");
    this.#rest.className = "orbit-shown markdown-rendered";
    this.#rest.setAttribute("data-shape", shape);
    this.el.appendChild(this.#rest);
    if (options.askAbout) this.#strip = this.el.createDiv("orbit-composer-strip");
    this.#show = this.bar(this.el);

    lively(
      host.app,
      this,
      this.#rest,
      this.note,
      this.#onTick
        ? (box, event) =>
            handleCheckboxTick(box, event, {
              el: this.#rest, language: () => this.language,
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

    const translate = () => {
      if (this.fieldFrame?.ids?.label) this.el.setAttribute("aria-labelledby", this.fieldFrame.ids.label);
      else setAccessibleLabel(this.el, options.label, this.el);
      this.el.setAttribute("aria-description", say(FIELD_WORDS.enterToEdit, this.language));
      const hint = this.#rest.querySelector<HTMLElement>(".orbit-hint");
      if (hint) hint.textContent = options.hint ?? "";
      this.refresh();
    };
    if (host.language) this.register(host.language.subscribe(translate));
    else translate();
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

  protected override restore(text: string, picks?: readonly Picked[], lapsed?: readonly Picked[]): void {
    super.restore(text, picks, lapsed);
    if (!this.field && !this.gone && (text !== this.#base.text || this.writing.sending)) this.#open();
  }

  edit(at?: { readonly x: number; readonly y: number }): OrbitField {
    if (this.field) return this.field;
    const restSnap = captureScroll(this.#rest, this.el);
    const word = at ? sourceAt(this.#rest, this.#base.text, at) : null;
    const field = this.#open();
    field.focus(word ?? at ?? "end");
    const { view } = field;
    const scroller = view.scrollDOM ?? null;
    if (restSnap && scroller) applyScroll(scroller, restSnap);
    if (at) {
      const alignDelta = (): number | null => {
        const head = view.state.selection.main.head;
        const caret = view.coordsAtPos(head);
        if (caret) {
          const center = (caret.top + caret.bottom) / 2;
          return restSnap && restSnap.top > 0 || at.y < caret.top || at.y > caret.bottom ? center - at.y : 0;
        }
        if (scroller && isScrollable(scroller) && typeof view.lineBlockAt === "function") {
          const box = scroller.getBoundingClientRect();
          const block = view.lineBlockAt(head);
          return block.top + block.height / 2 - (at.y - box.top) - scroller.scrollTop;
        }
        return null;
      };
      const initial = alignDelta();
      if (initial !== null && Math.abs(initial) >= 0.5) scrollFrom(scroller, this.el, initial);
      if (typeof view.requestMeasure === "function") {
        let passes = 2;
        const refine = (): void => {
          if (this.field !== field || this.gone) return;
          view.requestMeasure({
            read: () => alignDelta(),
            write: delta => {
              if (this.field !== field || this.gone || delta === null) return;
              if (Math.abs(delta) >= 0.5) {
                scrollFrom(scroller, this.el, delta);
                if (--passes > 0) refine();
              }
            },
          });
        };
        refine();
      }
    } else if (restSnap && restSnap.top > 0 && scroller && typeof view.requestMeasure === "function") {
      view.requestMeasure({
        read: () => undefined,
        write: () => {
          if (this.field !== field || this.gone) return;
          applyScroll(scroller, restSnap);
        },
      });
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
    this.#stopFocusOut?.();
    this.#stopFocusOut = this.life.on(this.el, "focusout", this.#left);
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
    if (!this.writing.mine) return true;
    const shape = this.options.shape ?? "short";
    return this.field?.text === editorTextOf((this.writing.base ?? this.#base).text, shape);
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
    const base = this.writing.theirs ?? this.writing.base ?? this.#base;
    this.#base = base;
    await this.writing.forget(base, { withdraw: true });
    this.writing.tell();
    await this.#close();
  }

  async #close(): Promise<void> {
    const { field } = this;
    await this.#draw();
    if (!field || field !== this.field || this.writing.mine) return;
    const editSnap = captureScroll(field.view.scrollDOM ?? null, this.el);
    this.#stopFocusOut?.();
    this.#stopFocusOut = undefined;
    const had = this.el.contains(this.el.ownerDocument.activeElement);
    this.shut(field);
    this.#strip?.empty();
    this.field = null;
    this.#rest.style.display = "";
    this.el.classList.remove("is-edited");
    if (editSnap) {
      const restTarget = isScrollable(this.#rest) ? this.#rest : isScrollable(this.el) ? this.el : null;
      if (restTarget) applyScroll(restTarget, editSnap);
    }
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
      this.say(this.#show);
      return;
    }
    const away = Boolean(writing.away);
    if (field && field.locked !== away) field.locked = away;
    if (field && this.#strip) this.drawStrip(field, this.#strip);
    const lang = this.language;
    if (field && writing.restored && !writing.theirs) {
      const when = stampText(writing.restored, lang);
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
    this.#stopFocusOut?.();
    this.#stopFocusOut = undefined;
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
