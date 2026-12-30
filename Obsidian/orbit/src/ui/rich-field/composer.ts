import type { Question, UnheardEntry } from "./drafts.ts";
import type { OrbitField } from "./field.ts";
import { setAccessibleLabel } from "./frame.ts";
import { setIcon } from "./internals.ts";
import type { ActionButton } from "./ports.ts";
import type { Asked, AtWork, Composer, ComposerOptions, FieldHost, Picked, SettleResult, Trigger } from "./types.ts";
import { FIELD_WORDS, say } from "./words.ts";
import { errorWords, Writer, type AskOutcome, type BarRenderer, type Shared } from "./writer.ts";

const LATE_QUESTION_MS = 400;
/** A second press that was still meant for Send ends nothing. */
const MEANT_MS = 500;

export class OrbitComposer extends Writer implements Composer {
  protected readonly action = "send";
  readonly el: HTMLElement;
  readonly field: OrbitField;
  readonly #send: HTMLButtonElement;
  readonly #show: BarRenderer;
  readonly #strip: HTMLElement;
  #question: Question | undefined;
  #work: AtWork | null = null;
  #endsSince: number | null = null;

  constructor(host: FieldHost, parent: HTMLElement, options: ComposerOptions, shared: Shared) {
    super(host, options, shared);

    this.attachFrame(parent);
    this.el = parent.createDiv("orbit-composer");
    const frame = this.el.createDiv("orbit-composer-frame");
    this.field = this.open(frame, {
      ...options,
      text: this.writing.mine ? this.writing.read() : this.fresh,
      onSubmit: () => {
        void this.send();
      },
      onInput: () => {},
    });
    this.#show = this.bar(frame);
    const foot = frame.createDiv("orbit-composer-foot");
    this.#strip = this.el.createDiv("orbit-composer-strip");
    for (const { id, label, icon } of options.more ?? []) {
      const button = this.#button(foot, {
        label: "",
        icon,
        ariaLabel: label,
        onClick: () => {
          void this.send(id);
        },
      });
      if (!this.shared.button) {
        button.addClass("clickable-icon");
        setIcon(button, icon);
      }
    }
    if (options.onCancel) {
      const cancel = this.#button(foot, {
        label: say(FIELD_WORDS.cancel, this.language),
        onClick: () => options.onCancel?.(),
      });
      if (host.language) this.register(host.language.subscribe(now => cancel.setText(say(FIELD_WORDS.cancel, now))));
    }
    this.#send = this.#button(foot, {
      label: options.sendLabel ?? say(FIELD_WORDS.send, this.language),
      primary: options.sendTone !== "quiet",
      onClick: () => {
        if (this.#endsSince === null) void this.send();
        else if (this.clock.now() - this.#endsSince > MEANT_MS) this.#work?.stop();
      },
    });
    if (host.language) this.register(host.language.subscribe(() => this.refresh()));
    else this.refresh();
  }

  atWork(end: AtWork | null): void {
    this.#work = end;
    this.refresh();
  }

  #button(parent: HTMLElement, action: ActionButton): HTMLButtonElement {
    if (this.shared.button) return this.shared.button.create(parent, action);
    const button = parent.createEl("button", {
      ...(action.label ? { text: action.label } : {}),
      ...(action.primary ? { cls: "mod-cta" } : {}),
    });
    if (!action.label && action.ariaLabel) setAccessibleLabel(button, action.ariaLabel, button);
    if (action.disabled) button.disabled = true;
    this.life.on(button, "click", action.onClick);
    return button;
  }

  protected override get empty(): boolean {
    return Boolean((this.options as ComposerOptions).sendEmpty);
  }

  get state(): Composer["state"] {
    const { writing } = this;
    return writing.question
      ? "asking"
      : writing.away
        ? "sending"
        : writing.theirs
          ? "changed"
          : writing.failed
            ? "failed"
            : this.field.empty
              ? "empty"
              : "draft";
  }

  protected refresh(): void {
    if (!this.#send) return;
    const { state, field } = this;
    const away = state === "sending" || state === "asking";
    if (field.locked !== away) field.locked = away;
    this.el.dataset.state = state;
    const { sendLabel = say(FIELD_WORDS.send, this.language), sendEmpty } = this.options as ComposerOptions;
    const ends = state === "empty" ? this.#work : null;
    this.#endsSince = ends && (this.#endsSince ?? this.clock.now());
    const label = ends?.label ?? (field.empty && sendEmpty ? sendEmpty : sendLabel);
    const sign = (this.options as ComposerOptions).sendSign ? ends ? "square" : "arrow-up" : undefined;
    if (this.#send.textContent !== label || this.#send.dataset.sign !== sign) {
      this.#send.setText(sign ? "" : label);
      if (sign) {
        this.#send.dataset.sign = sign;
        setIcon(this.#send, sign);
        setAccessibleLabel(this.#send, label, this.#send);
      }
    }
    this.#send.disabled = away || (state === "empty" && !sendEmpty && !ends);
    this.drawStrip(field, this.#strip, this.#send);
    this.say(this.#show);
  }

  #of(picks: readonly Picked[]): [Trigger, readonly Picked[]][] {
    return [...this.shared.triggers]
      .map((trigger): [Trigger, readonly Picked[]] => [
        trigger,
        picks.filter(pick => pick.trigger === trigger.id),
      ])
      .filter(([, own]) => own.length > 0);
  }

  protected override async ask(picks: readonly Picked[], asked: Asked): Promise<AskOutcome> {
    const known = this.#of(picks);
    const going = picks.filter(pick => known.some(([, own]) => own.includes(pick)));
    const allowWithoutAsking = (this.options as ComposerOptions).withoutAsking !== false;
    let anyAsked = false;
    for (const [trigger, own] of known) {
      if (!trigger.before) continue;
      if (this.gone) return { outcome: "back" };
      anyAsked = true;
      const answer = await this.#put(trigger, { ...asked, picks: own }, allowWithoutAsking);
      if (answer === "back") return { outcome: "back" };
      if (answer === "without") return { outcome: "skipped", picks: [] };
    }
    return { outcome: anyAsked ? "agreed" : "none", picks: going };
  }

  #put(
    trigger: Trigger,
    asked: Asked,
    allowWithoutAsking: boolean,
  ): Promise<"go" | "back" | "without"> {
    const { writing } = this;
    const stop = new AbortController();
    return new Promise(resolve => {
      let settled = false;
      const answer = (how: "go" | "back" | "without"): void => {
        if (settled) return;
        settled = true;
        cancelTimer();
        if (writing.question === question) writing.question = undefined;
        if (this.#question === question) this.#question = undefined;
        stop.abort();
        resolve(how);
      };
      const question: Question = allowWithoutAsking
        ? { late: false, without: () => answer("without"), back: () => answer("back") }
        : { late: false, back: () => answer("back") };
      const cancelTimer = this.life.after(LATE_QUESTION_MS, () => {
        if (settled) return;
        question.late = true;
        writing.tell();
      });
      this.#question = writing.question = question;
      writing.tell();
      Promise.resolve()
        .then(() => !settled && trigger.before!(asked, stop.signal))
        .then(
          yes => answer(yes ? "go" : "back"),
          error => {
            if (settled) return;
            question.failed = errorWords(error);
            writing.tell();
          },
        );
    });
  }

  protected override hear(asked: Asked, made: string | undefined): void {
    const { writing } = this;
    const epoch = this.unheardEpoch;
    const runOne = async (trigger: Trigger, picks: readonly Picked[], entryId: string): Promise<void> => {
      try {
        await trigger.sent?.({ ...asked, picks }, made);
        if (this.unheardEpoch !== epoch) return;
        if (writing.unheard.some(entry => entry.id === entryId)) {
          writing.unheard = writing.unheard.filter(entry => entry.id !== entryId);
          writing.tell();
        }
      } catch (error) {
        if (this.unheardEpoch !== epoch) return;
        const reason = errorWords(error);
        const entry: UnheardEntry = {
          id: entryId,
          reason,
          again: () => runOne(trigger, picks, entryId),
        };
        const rest = writing.unheard.filter(existing => existing.id !== entryId);
        writing.unheard = [...rest, entry];
        if (!writing.views.size) {
          this.notify(
            `${this.options.label}: ${say(FIELD_WORDS.sentUnheardNotice, this.language)} ${reason}`,
            10000,
          );
        }
        writing.tell();
      }
    };
    for (const [trigger, picks] of this.#of(asked.picks)) {
      if (!trigger.sent) continue;
      void runOne(trigger, picks, `${asked.key}:${trigger.id}`);
    }
  }

  settle(): Promise<SettleResult> {
    return this.runSettle(async () => {
      const { writing } = this;
      await this.ready;
      await writing.whenLoaded();
      await this.awaitInFlight();
      if (writing.mine && !writing.away) await writing.flush();
      const clean =
        !writing.away
        && !writing.mine
        && this.field.empty
        && !writing.failed
        && !writing.theirs
        && !writing.restoredSending
        && !writing.mergedNotice;
      return clean ? "saved" : this.unsettledResult();
    });
  }

  protected sent(): void {
    const { ownerDocument: doc } = this.el, win = doc.defaultView;
    if (!win) return;
    this.el.dispatchEvent(new win.Event("orbit-sent", { bubbles: true }));
    if (!win.matchMedia("(hover: none)").matches) this.life.after(0, () => { if (doc.activeElement === doc.body) this.field.view.focus(); });
  }

  override onunload(): void {
    this.#question?.back();
    this.shut(this.field);
    this.goodbye();
    this.el.remove();
  }
}

export function createComposer(
  host: FieldHost,
  parent: HTMLElement,
  options: ComposerOptions,
  shared: Shared,
): Composer {
  return host.owner.addChild(new OrbitComposer(host, parent, options, shared));
}
