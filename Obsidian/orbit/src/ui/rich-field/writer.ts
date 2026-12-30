import { Text, Transaction, type Extension, type TransactionSpec } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import type { Life } from "../life.ts";
import { byOrbit, flattenOneLine } from "./core.ts";
import type { Writing, Writings } from "./drafts.ts";
import { noteOf, OrbitField, type Inner } from "./field.ts";
import { frameBarParent, resolveFrame, setAccessibleLabel, syncFrameError } from "./frame.ts";
import { Component, Notice } from "./internals.ts";
import { addPicks, dropPicks, lapsedOf, lapsePicks, partitionPicks, picksOf, pickStands, retiredPicks } from "./picks.ts";
import {
  fieldLife,
  type ActionButton,
  type BannerHost,
  type ButtonHost,
  type FieldClock,
  type FieldFrame,
  type FieldFrameStatus,
  type MergeThree,
  type RenderPreview,
} from "./ports.ts";
import { bring, mergePicks, remapAllPicks } from "./remap.ts";
import { draw } from "./show.ts";
import type {
  AfterSave,
  Asked,
  Base,
  Draft,
  FieldHost,
  FieldOptions,
  Picked,
  SendingQuestion,
  Sent,
  SettleResult,
  Trigger,
  WritingOptions,
} from "./types.ts";
import { standalone, FIELD_WORDS, say, type FieldLanguage } from "./words.ts";

export interface Shared {
  readonly triggers: Iterable<Trigger>;
  readonly writings: Writings;
  readonly merge?: MergeThree;
  readonly banner?: BannerHost;
  readonly button?: ButtonHost;
  readonly render?: RenderPreview;
  readonly clock?: FieldClock;
  readonly pasting?: Extension;
  readonly frame?: (parent: HTMLElement) => FieldFrame | undefined;
  readonly notify?: (message: string, durationMs?: number) => void;
}

export type AskOutcome =
  | { readonly outcome: "back" }
  | { readonly outcome: SendingQuestion; readonly picks: readonly Picked[] };

export type BarSpec = FieldFrameStatus;

export type BarRenderer = (spec: BarSpec | null) => void;

export const SETTLE_TIMEOUT_MS = 10_000;
export const SLOW_SEND_MS = 4_000;

export const quietly = (what: "box" | "draft" | "empty"): TransactionSpec => ({
  userEvent: "set",
  annotations: [Transaction.addToHistory.of(false), byOrbit.of(what)],
});

export function errorWords(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function randomKey(): string {
  return crypto.randomUUID();
}

export function joinColon(prefix: string, detail: string, language: FieldLanguage): string {
  return language === "zh" ? `${prefix}${detail}` : `${prefix} ${detail}`;
}

function createButton(
  parent: HTMLElement,
  action: ActionButton,
  life: Life,
  host?: ButtonHost,
): HTMLButtonElement {
  if (host) return host.create(parent, action);
  const button = parent.ownerDocument.createElement("button");
  button.type = "button";
  button.textContent = action.label;
  if (action.primary) button.classList.add("mod-cta");
  if (!action.label && action.ariaLabel) setAccessibleLabel(button, action.ariaLabel, button);
  if (action.disabled) button.disabled = true;
  life.on(button, "click", action.onClick);
  parent.appendChild(button);
  return button;
}

export abstract class Writer extends Component {
  protected readonly host: FieldHost;
  protected readonly options: WritingOptions;
  protected readonly shared: Shared;
  protected readonly writing: Writing;
  protected readonly note: () => string;
  protected readonly clock: FieldClock;
  protected readonly life: Life;
  protected abstract readonly action: string;
  readonly ready: Promise<void>;
  protected gone = false;
  protected fieldFrame: FieldFrame | undefined;
  readonly #first: boolean;
  readonly #goodbye: () => Promise<void>;

  #retryingUnheard = false;
  #unheardEpoch = 0;

  constructor(host: FieldHost, options: WritingOptions, shared: Shared) {
    super();
    this.host = host;
    this.options = options;
    this.shared = shared;
    this.clock = shared.clock ?? shared.writings.clock;
    this.life = fieldLife(null, this.clock);
    this.note = noteOf(host.app, options.note);
    const { writing, first, leave } = shared.writings.take(options.draft);
    this.writing = writing;
    this.#first = first;
    this.#goodbye = leave;
    this.register(() => this.life.end());
    this.register(writing.watch(() => this.refresh()));
    this.ready = Promise.resolve().then(() => this.#start());
  }

  protected get language(): FieldLanguage {
    return (this.host.language ?? standalone).peek();
  }

  protected attachFrame(parent: HTMLElement): FieldFrame | undefined {
    this.fieldFrame = resolveFrame(parent, this.options.frame, this.shared.frame);
    return this.fieldFrame;
  }

  protected formatColon(prefix: string, detail: string): string {
    return joinColon(prefix, detail, this.language);
  }

  protected get unheardEpoch(): number {
    return this.#unheardEpoch;
  }

  protected abstract refresh(): void;
  protected abstract sent(base: Base | undefined): void;

  protected ask(picks: readonly Picked[], _asked: Asked): Promise<AskOutcome> {
    return Promise.resolve({ outcome: "none", picks });
  }

  protected hear(_asked: Asked, _made: string | undefined): void {}

  protected get empty(): boolean {
    return false;
  }

  protected get notDone(): string {
    return say(this.action === "send" ? FIELD_WORDS.notSent : FIELD_WORDS.notSaved, this.language);
  }

  protected get fresh(): string {
    return this.options.text ?? this.options.base?.text ?? "";
  }

  #mergeTexts(base: string, mine: string, theirs: string): string | null {
    if (mine === theirs) return mine;
    if (mine === base) return theirs;
    if (theirs === base) return mine;
    return this.shared.merge ? this.shared.merge(base, mine, theirs) : null;
  }

  async #start(): Promise<void> {
    const { writing, options } = this;
    const retained = this.#first && writing.mine;
    if (this.#first) {
      writing.base ??= options.base;
      await writing.load(found => this.#join(found));
      if (writing.kept === "only here") await writing.flush();
      if (retained && writing.mine) {
        this.restore(writing.read(), writing.picks, writing.lapsed);
      }
    } else if (writing.unread) {
      await writing.load(found => this.#join(found));
    } else {
      await writing.whenLoaded();
    }
    if (options.base && writing.base && options.base.revision !== writing.base.revision) {
      this.changed(options.base);
    }
    writing.tell();
  }

  #join(found: Draft): void {
    const { writing, fresh } = this;
    const typed = writing.mine ? writing.read() : null;
    const typedPicks = writing.mine ? [...writing.picks, ...writing.lapsed] : [];
    const typedForced = writing.mine ? new Set(writing.forced) : new Set<string>();
    const foundPicks = found.picks ?? [];
    const foundLapsed = found.lapsed ?? [];
    const foundDoc = Text.of(found.text.split("\n"));
    const foundForced = new Set<string>();
    for (const pick of foundLapsed) {
      if (pickStands(foundDoc, pick)) foundForced.add(pick.id);
    }
    const allFound = foundLapsed.length ? [...foundPicks, ...foundLapsed] : foundPicks;
    writing.adopt(found);
    if (typed === null) {
      const finalFound = this.options.shape === "line" ? flattenOneLine(found.text) : found.text;
      const remapped = remapAllPicks(found.text, finalFound, allFound, foundForced);
      writing.forced = foundForced;
      this.restore(finalFound, remapped.picks, remapped.lapsed);
      return;
    }
    writing.restored = undefined;
    writing.restoredSending = undefined;
    writing.sending = undefined;
    writing.sendingQuestion = undefined;
    const rawMerged = this.#mergeTexts(fresh, typed, found.text) ?? `${found.text}\n${typed}`;
    const merged = this.options.shape === "line" ? flattenOneLine(rawMerged) : rawMerged;
    const mergedForced = new Set<string>([...foundForced, ...typedForced]);
    const fromFound = remapAllPicks(found.text, merged, allFound, foundForced);
    const fromTyped = remapAllPicks(typed, merged, typedPicks, typedForced);
    const combined = mergePicks(
      [...fromFound.picks, ...fromFound.lapsed],
      [...fromTyped.picks, ...fromTyped.lapsed],
    );
    const remapped = partitionPicks(Text.of(merged.split("\n")), combined, mergedForced);
    writing.forced = mergedForced;
    this.restore(merged, remapped.picks, remapped.lapsed);
    writing.touch();
  }

  protected restore(
    text: string,
    picks: readonly Picked[] = this.writing.picks,
    lapsed: readonly Picked[] = this.writing.lapsed,
  ): void {
    const { writing } = this;
    writing.text = text;
    writing.picks = picks;
    writing.lapsed = lapsed;
    const forced = writing.forced;
    const normal = [...picks, ...lapsed.filter(pick => !forced.has(pick.id))];
    const stuck = lapsed.filter(pick => forced.has(pick.id));
    const effects = [
      ...(normal.length ? [addPicks.of(normal)] : []),
      ...(stuck.length ? [lapsePicks.of(stuck)] : []),
    ];
    for (const view of writing.views) {
      bring(view, text, { ...(effects.length ? { effects } : {}), ...quietly("draft") });
    }
  }

  protected createField(parent: HTMLElement, options: FieldOptions, inner: Inner): OrbitField {
    return new OrbitField(this.host, parent, options, inner);
  }

  protected open(parent: HTMLElement, options: FieldOptions): OrbitField {
    const words = this.options;
    const frame = options.frame ?? this.fieldFrame;
    const field = this.createField(
      parent,
      { ...options, get label() { return words.label; }, get hint() { return words.hint ?? ""; }, ...(frame ? { frame } : {}) },
      {
        triggers: this.shared.triggers,
        sends: this.action === "send" || !!this.options.askAbout, asksAgents: this.options.asksAgents ?? false,
        clock: this.clock,
        ...(this.shared.pasting ? { pasting: this.shared.pasting } : {}),
        onUpdate: (typed, update) => this.#mirror(typed, update),
      },
    );
    field.load();
    const { writing } = this;
    const forced = writing.forced;
    const normal = [...writing.picks, ...writing.lapsed.filter(pick => !forced.has(pick.id))];
    const stuck = writing.lapsed.filter(pick => forced.has(pick.id));
    const effects = [
      ...(normal.length ? [addPicks.of(normal)] : []),
      ...(stuck.length ? [lapsePicks.of(stuck)] : []),
    ];
    if (writing.mine && effects.length) {
      field.view.dispatch({ effects, ...quietly("box") });
    }
    writing.views.add(field.view);
    for (const cue of ["compositionstart", "focusout"] as const) this.life.on(field.el, cue, () => writing.save());
    if (writing.away) field.locked = true;
    return field;
  }

  protected shut(field: OrbitField): void {
    const { writing } = this;
    if (writing.mine) writing.read();
    writing.views.delete(field.view);
    field.unload();
  }

  protected goodbye(): void {
    this.gone = true;
    this.life.end();
    void this.#goodbye();
  }

  protected async awaitInFlight(): Promise<void> {
    while (this.writing.away) await this.writing.away;
  }

  protected unsettledResult(): SettleResult {
    return this.writing.kept === "kept" ? "kept" : "only here";
  }

  protected async runSettle(work: () => Promise<SettleResult>): Promise<SettleResult> {
    let cancel: (() => void) | undefined;
    const timeout = new Promise<SettleResult>(resolve => {
      cancel = this.clock.after(SETTLE_TIMEOUT_MS, () => {
        cancel = undefined;
        resolve(this.unsettledResult());
      });
    });
    try {
      return await Promise.race([
        work().catch((): SettleResult => this.unsettledResult()),
        timeout,
      ]);
    } finally {
      cancel?.();
    }
  }

  #mirror(typed: boolean, { changes, transactions, view }: ViewUpdate): void {
    if (transactions.some(tr => tr.annotation(byOrbit))) return;
    const { writing } = this;
    const effects = transactions.flatMap(tr => [
      ...tr.effects.filter(effect => effect.is(addPicks) || effect.is(dropPicks)),
      ...retiredPicks(tr),
    ]);
    for (const other of writing.views) {
      if (other !== view) other.dispatch({ changes, effects, ...quietly("box") });
    }
    if (typed && !transactions.some(tr => tr.isUserEvent("input.merge"))) {
      writing.failed = undefined;
      writing.restored = undefined;
      writing.restoredSending = undefined;
      writing.mergedNotice = false;
      writing.touch();
    }
    writing.tell();
  }

  protected revalue(view: EditorView, id: string, value: string): void {
    const pick = picksOf(view.state).find(each => each.id === id);
    if (pick && !this.writing.away) {
      view.dispatch({ effects: addPicks.of([{ ...pick, value }]) });
    }
  }

  protected notify(message: string, durationMs = 10000): void {
    if (this.shared.notify) this.shared.notify(message, durationMs);
    else new Notice(message, durationMs);
  }

  #lineKey = "";
  protected drawStrip(field: OrbitField, strip: HTMLElement, button?: HTMLButtonElement): void {
    const { state } = field.view, item = this.options.askAbout;
    const save = item ? { item, run: (after: AfterSave) => {
      const shown = field.text;
      return this.send("save-and-ask", async (text, sending) => {
        if (text === shown) await after(text, sending);
      });
    } } : undefined;
    // This runs at every key, and joining the text costs more the longer it is: only a trigger that looks at it pays, once.
    let whole: string | undefined;
    const lines = [...this.shared.triggers].flatMap(trigger => {
      if (!trigger.strip) return [];
      const own = (picks: readonly Picked[]): readonly Picked[] => picks.filter(pick => pick.trigger === trigger.id);
      const now = { ...(save && { save }), get text() { return whole ??= field.text; }, picks: own(picksOf(state)), lapsed: own(lapsedOf(state)) };
      const key = trigger.going ? trigger.going(now) : now.picks.map(({ id, value }) => `${id} ${value}`).join("\n");
      return key ? [{ trigger, now, key }] : [];
    });
    const all = lines.map(({ trigger, key }) => `${trigger.id} ${key}`).join("\n");
    if (all === this.#lineKey && (!all || strip.firstChild)) return;
    this.#lineKey = all;
    strip.empty();
    const change = (id: string, value: string): void => {
      this.revalue(field.view, id, value);
      this.life.after(0, () => { if (strip.doc.activeElement === strip.doc.body) field.view.focus(); });
    };
    for (const { trigger, now } of lines) trigger.strip!(now.picks, strip.createDiv(), change, now);
    if (button && lines.length && field.view.hasFocus) this.life.after(0, () => button.scrollIntoView({ block: "nearest" }));
  }

  async send(action = this.action, after?: AfterSave): Promise<void> {
    await this.#beginSend(action, 0, after);
  }

  async #beginSend(action: string, retries: number, after?: AfterSave): Promise<void> {
    const { writing, options } = this;
    if (writing.away || writing.theirs) return;
    if (writing.loaded && !writing.read().trim() && !options.base && !this.empty) return;
    const sendEpoch = writing.forgetGeneration;
    const loadVersion = writing.loadVersion;
    writing.failed = undefined;
    writing.mergedNotice = false;
    const away = this.#carry(action, sendEpoch, loadVersion, retries, after);
    writing.away = away;
    writing.tell();
    await away;
  }

  async #carry(
    action: string,
    sendEpoch: number,
    loadVersion: number,
    retries: number,
    after?: AfterSave,
  ): Promise<void> {
    const { writing, options } = this;
    const release = (): void => {
      writing.away = undefined;
      writing.tell();
    };
    const review = async (): Promise<void> => {
      writing.mergedNotice = true;
      await writing.flush();
      release();
    };
    const stopped = (key: string): (() => void | Promise<void>) | undefined => {
      if (writing.forgetGeneration !== sendEpoch || writing.isWithdrawn(key)) return release;
      if (writing.loadVersion !== loadVersion || writing.sending !== key) return review;
      return undefined;
    };

    await this.ready;
    await writing.whenLoaded();

    if (writing.forgetGeneration !== sendEpoch) return release();
    if (writing.loadVersion !== loadVersion) return review();
    if (writing.theirs) return release();

    const text = writing.read();
    const picks = [...writing.picks];
    const lapsed = [...writing.lapsed];
    const base = writing.base;
    if (!text.trim() && !options.base && !this.empty) return release();

    writing.mine = true;
    writing.restored = undefined;
    writing.restoredSending = undefined;
    writing.unheard = [];
    this.#unheardEpoch++;
    let sendingKey = writing.sending;
    if (!sendingKey || writing.isWithdrawn(sendingKey)) {
      writing.sending = sendingKey = randomKey();
      writing.sendingQuestion = undefined;
    }
    const at = new Date(this.clock.now()).toISOString();
    const buildAsked = (key: string, chosen: readonly Picked[]): Asked => ({
      picks: chosen,
      text,
      note: this.note(),
      key,
      action,
      at,
    });

    await writing.flush();
    const beforeAsking = stopped(sendingKey);
    if (beforeAsking) return beforeAsking();

    const askResult = await this.ask(picks, buildAsked(sendingKey, picks));
    const afterAsking = stopped(sendingKey);
    if (afterAsking) return afterAsking();

    if (askResult.outcome === "back") {
      writing.sending = undefined;
      writing.sendingQuestion = undefined;
      await writing.flush();
      return release();
    }

    let question: SendingQuestion = askResult.outcome;
    let going: readonly Picked[] = question === "skipped" ? [] : askResult.picks;
    if (question === "none" && going.length === 0 && writing.sendingQuestion === "skipped") {
      question = "skipped";
    }

    const keptIds = new Set(going.map(pick => pick.id));
    const dropped = [
      ...picks.filter(pick => !keptIds.has(pick.id)),
      ...(question === "skipped" ? lapsed : []),
    ];
    if (dropped.length) {
      for (const view of writing.views) {
        view.dispatch({ effects: dropPicks.of(dropped), ...quietly("box") });
      }
      writing.picks = going;
      if (question === "skipped") {
        writing.lapsed = [];
        writing.forced = new Set();
      }
      writing.sending = sendingKey = randomKey();
    }

    writing.sendingQuestion = question;
    await writing.flush();
    const beforeLeaving = stopped(sendingKey);
    if (beforeLeaving) return beforeLeaving();

    const key = sendingKey;
    writing.onItsWay = true;
    let backOut: (() => void) | undefined;
    const backed = new Promise<"back">(resolve => {
      backOut = () => resolve("back");
    });
    const slowHandle = { back: () => backOut?.() };
    const cancelSlow = this.clock.after(SLOW_SEND_MS, () => {
      if (writing.away && writing.forgetGeneration === sendEpoch && !writing.isWithdrawn(key)) {
        writing.slowSend = slowHandle;
        writing.tell();
      }
    });
    const sendCall: Promise<{ readonly value: Sent }> = Promise.resolve()
      .then(() =>
        options.send(
          text,
          question === "skipped"
            ? {
                key,
                picks: [],
                lapsed: [],
                base,
                action,
                question: "skipped",
              }
            : {
                key,
                picks: going,
                lapsed,
                base,
                action,
                question,
              },
        ),
      )
      .then(
        raw => ({
          value:
            raw && typeof raw === "object" && ("done" in raw || "failed" in raw || "changed" in raw)
              ? raw
              : { failed: say(FIELD_WORDS.noAnswer, this.language) },
        }),
        error => ({ value: { failed: errorWords(error) } }),
      );
    let result: Sent;
    try {
      const outcome = await Promise.race([sendCall, backed]);
      if (outcome === "back") {
        if (writing.slowSend === slowHandle) writing.slowSend = undefined;
        return release();
      }
      result = outcome.value;
    } finally {
      writing.onItsWay = false;
      cancelSlow();
      if (writing.slowSend === slowHandle) writing.slowSend = undefined;
    }

    if (writing.forgetGeneration !== sendEpoch || writing.isWithdrawn(key)) return release();

    if ("changed" in result && result.changed.revision === base?.revision) {
      result = { failed: say(FIELD_WORDS.changingRightNow, this.language) };
    }

    if ("done" in result) {
      const meanwhileAtDone = writing.meanwhile;
      writing.meanwhile = [];
      const saved = result.base;
      const last = meanwhileAtDone.at(-1);
      const now =
        saved && !meanwhileAtDone.some(({ revision }) => revision === saved.revision)
          ? saved
          : (last ?? (base && { text, revision: base.revision }));
      const told = buildAsked(key, going);
      const forgotten = await writing.confirmSent(text, now, () => {
        if (!options.base) {
          for (const view of writing.views) {
            view.dispatch({ changes: { from: 0, to: view.state.doc.length }, ...quietly("empty") });
          }
        }
      });
      writing.away = undefined;
      if (forgotten) this.sent(now);
      if (after && forgotten && !this.gone && now?.text === text && question !== "skipped") {
        await after(text, { key, picks: going, lapsed, base, action, question });
      }
      if (question !== "skipped" && going.length > 0) {
        this.hear(told, result.made);
      }
      const late = writing.meanwhile.at(-1);
      writing.meanwhile = [];
      if (late) this.changed(late);
      writing.tell();
      return;
    }

    writing.away = undefined;
    writing.tell();
    const missed = writing.meanwhile.at(-1);
    writing.meanwhile = [];

    if ("failed" in result) {
      writing.failed = { action, message: result.failed };
      if (missed) this.changed(missed);
    } else if (this.changed(result.changed)) {
      if (!missed || missed.revision === result.changed.revision || this.changed(missed)) {
        if (retries < 3) return this.#beginSend(action, retries + 1);
        writing.failed = { action, message: say(FIELD_WORDS.changingRightNow, this.language) };
      }
    } else if (missed && missed.revision !== result.changed.revision) {
      this.changed(missed);
    }

    if (!writing.views.size && (writing.failed || writing.theirs)) {
      const kept = writing.mine && await writing.flush() === "kept";
      const message = kept ? FIELD_WORDS.keptAndReturns : FIELD_WORDS.keptOnlyHere;
      const reason = writing.failed?.message ?? say(FIELD_WORDS.changedMeanwhile, this.language);
      this.notify(
        `${this.options.label}: ${joinColon(this.notDone, reason, this.language)} ${say(message, this.language)}`,
        10000,
      );
    }
    writing.tell();
  }

  async discard(): Promise<void> {
    const { writing } = this;
    if (writing.question) {
      writing.withdrawCurrent();
      writing.question.back();
      await writing.away;
    } else if (writing.away) {
      return;
    }
    writing.withdrawCurrent();
    for (const view of writing.views) {
      bring(view, writing.base?.text ?? "", quietly("empty"));
    }
    await writing.forget(writing.base, { withdraw: true });
    writing.tell();
  }

  changed(theirs: Base): boolean {
    const { writing } = this;
    if (writing.away) {
      writing.meanwhile = [...writing.meanwhile, theirs];
      return false;
    }
    const was = writing.base;
    const mine = writing.read();
    const composing = [...writing.views].find(view => view.composing);
    if (composing) {
      this.life.on(
        composing.contentDOM,
        "compositionend",
        () => {
          this.life.after(0, () => {
            this.changed(theirs);
          });
        },
        { once: true },
      );
      return false;
    }
    if (!was || was.revision === theirs.revision) {
      writing.base = theirs;
      return true;
    }
    const joined = this.#mergeTexts(was.text, mine, theirs.text);
    writing.sending = undefined;
    writing.sendingQuestion = undefined;
    writing.restoredSending = undefined;
    if (joined === null) {
      writing.theirs = theirs;
      writing.tell();
      return false;
    }
    writing.base = theirs;
    this.take(joined);
    return true;
  }

  protected take(text: string): void {
    const { writing } = this;
    const [view] = writing.views;
    writing.theirs = undefined;
    if (view) {
      bring(view, text, { userEvent: "input.merge" });
      writing.read();
    } else {
      const finalText = this.options.shape === "line" ? flattenOneLine(text) : text;
      const remapped = remapAllPicks(writing.text, finalText, [...writing.picks, ...writing.lapsed], writing.forced);
      writing.picks = remapped.picks;
      writing.lapsed = remapped.lapsed;
      writing.text = finalText;
    }
    if (writing.mine) writing.touch();
  }

  protected decide(keepMine: boolean): void {
    const { writing } = this;
    const { theirs } = writing;
    if (!theirs) return;
    writing.base = theirs;
    writing.theirs = undefined;
    writing.restored = undefined;
    writing.restoredSending = undefined;
    if (!keepMine) this.take(theirs.text);
    writing.touch();
    writing.tell();
  }

  protected async retryUnheard(): Promise<void> {
    if (this.#retryingUnheard) return;
    const entries = [...this.writing.unheard];
    if (!entries.length) return;
    this.#retryingUnheard = true;
    try {
      await Promise.all(entries.map(entry => entry.again()));
    } finally {
      this.#retryingUnheard = false;
      this.writing.tell();
    }
  }

  protected dismissUnheard(): void {
    this.#unheardEpoch++;
    this.writing.unheard = [];
    this.writing.tell();
  }

  #activeTextbox(): HTMLElement | undefined {
    const [view] = this.writing.views;
    return view?.contentDOM;
  }

  protected bar(parent: HTMLElement): BarRenderer {
    const hostParent = frameBarParent(parent, this.fieldFrame);
    const doc = hostParent.ownerDocument;
    const bar = doc.createElement("div");
    bar.className = "orbit-writing-bar is-empty";
    bar.setAttribute("role", "status");
    hostParent.appendChild(bar);
    const renderPreview = this.shared.render ?? draw;
    let barLife = this.life.child();
    let said = "";
    return spec => {
      const normalized = spec && spec.message ? spec : null;
      const actions = normalized?.actions ?? [];
      const theirs = normalized?.theirs ?? "";
      const signature = normalized
        ? [normalized.tone, normalized.message, theirs, ...actions.map(action => action.label)].join("\n")
        : "";
      if (signature === said) return;
      said = signature;
      barLife.end();
      barLife = this.life.child();
      syncFrameError(this.#activeTextbox(), this.fieldFrame, normalized?.tone === "error");
      if (this.fieldFrame?.onStatus?.(normalized) === true) {
        bar.replaceChildren();
        bar.classList.toggle("is-empty", true);
        return;
      }
      bar.replaceChildren();
      bar.classList.toggle("is-empty", !normalized);
      if (!normalized) return;
      if (this.shared.banner) {
        this.shared.banner.show(bar, {
          tone: normalized.tone,
          message: normalized.message,
          ...(actions.length ? { actions } : {}),
        });
      } else {
        const span = doc.createElement("span");
        span.textContent = normalized.message;
        bar.appendChild(span);
        for (const action of actions) createButton(bar, action, barLife, this.shared.button);
      }
      if (theirs) {
        const preview = doc.createElement("div");
        preview.className = "orbit-shown markdown-rendered";
        bar.appendChild(preview);
        void renderPreview(this.host.app, preview, theirs, this.options.shape ?? "short", this.note(), this);
      }
    };
  }

  protected say(show: BarRenderer): void {
    const { writing } = this;
    const { question } = writing;
    const lang = this.language;
    if (question?.failed || question?.late) {
      const actions: ActionButton[] = [
        ...(question.without
          ? [{ label: say(FIELD_WORDS.sendWithoutAsking, lang), onClick: () => question.without?.() }]
          : []),
        { label: say(FIELD_WORDS.backToText, lang), onClick: () => question.back() },
      ];
      show({
        tone: question.failed ? "error" : "info",
        message: question.failed
          ? joinColon(say(FIELD_WORDS.nobodyAsked, lang), question.failed, lang)
          : say(FIELD_WORDS.waitingForAnswer, lang),
        actions,
      });
    } else if (writing.slowSend) {
      const { back } = writing.slowSend;
      show({
        tone: "info",
        message: say(this.action === "send" ? FIELD_WORDS.stillSending : FIELD_WORDS.stillSaving, lang),
        actions: [{ label: say(FIELD_WORDS.backToText, lang), onClick: () => back() }],
      });
    } else if (writing.theirs) {
      show({
        tone: "warn",
        message: say(FIELD_WORDS.changedWhileWriting, lang),
        actions: [
          { label: say(FIELD_WORDS.keepMine, lang), onClick: () => this.decide(true) },
          { label: say(FIELD_WORDS.takeTheirs, lang), onClick: () => this.decide(false) },
        ],
        theirs: writing.theirs.text,
      });
    } else if (writing.failed) {
      const failure = writing.failed;
      show({
        tone: "error",
        message: joinColon(this.notDone, failure.message, lang),
        actions: [{ label: say(FIELD_WORDS.tryAgain, lang), onClick: () => {
          if (writing.failed === failure) void this.send(failure.action);
        } }],
      });
    } else if (writing.unheard.length) {
      show({
        tone: "warn",
        message: joinColon(say(FIELD_WORDS.sentButNobodyAsked, lang), writing.unheard.map(entry => entry.reason).join("; "), lang),
        actions: [
          { label: say(FIELD_WORDS.askAgain, lang), onClick: () => { void this.retryUnheard(); } },
          { label: say(FIELD_WORDS.leaveIt, lang), onClick: () => this.dismissUnheard() },
        ],
      });
    } else if (writing.mergedNotice) {
      show({
        tone: "info",
        message: say(FIELD_WORDS.loadedEarlierDraft, lang),
      });
    } else if (writing.restoredSending) {
      show({
        tone: "warn",
        message: say(
          writing.restoredSending.question === "skipped"
            ? FIELD_WORDS.interruptedSendWithoutAsking
            : FIELD_WORDS.interruptedSend,
          lang,
        ),
        actions: [{ label: say(FIELD_WORDS.throwAway, lang), onClick: () => { void this.discard(); } }],
      });
    } else if (writing.kept === "only here") {
      show({
        tone: "warn",
        message: say(FIELD_WORDS.keptOnlyHere, lang),
      });
    } else {
      show(null);
    }
  }
}
