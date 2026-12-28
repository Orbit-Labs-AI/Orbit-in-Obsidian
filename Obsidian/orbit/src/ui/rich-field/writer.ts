import { Component, Notice, type App } from "obsidian";
import { Transaction, type TransactionSpec } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";
import { byOrbit } from "./core.ts";
import { standInMergeThree, type Writing, type WritingClock, type Writings } from "./drafts.ts";
import { noteOf, OrbitField } from "./field.ts";
import { addPicks, dropPicks, picksOf } from "./picks.ts";
import type { ActionButton, BannerHost, ButtonHost, MergeThree } from "./ports.ts";
import { draw } from "./show.ts";
import type {
  Asked,
  Base,
  Draft,
  FieldHost,
  FieldOptions,
  Picked,
  Sent,
  Shape,
  Trigger,
  WritingOptions,
} from "./types.ts";
import { detectLanguage, FIELD_WORDS, say, type FieldLanguage } from "./words.ts";

export interface Shared {
  readonly triggers: Iterable<Trigger>;
  readonly writings: Writings;
  readonly merge?: MergeThree;
  readonly banner?: BannerHost;
  readonly button?: ButtonHost;
  readonly render?: (
    app: App,
    parent: HTMLElement,
    text: string,
    shape: Shape,
    note: string,
    owner: Component,
  ) => void | Promise<void>;
  readonly clock?: WritingClock;
  readonly notify?: (message: string, timeoutMs?: number) => void;
}

const quietly = (what: "box" | "draft" | "empty"): TransactionSpec => ({
  userEvent: "set",
  annotations: [Transaction.addToHistory.of(false), byOrbit.of(what)],
});

const errorWords = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function bring(view: EditorView, text: string, spec: TransactionSpec): void {
  const now = view.state.doc.toString();
  let from = 0;
  let end = 0;
  while (from < now.length && now[from] === text[from]) from++;
  while (
    end < now.length - from
    && end < text.length - from
    && now[now.length - 1 - end] === text[text.length - 1 - end]
  ) {
    end++;
  }
  view.dispatch({
    ...(now === text ? {} : { changes: { from, to: now.length - end, insert: text.slice(from, text.length - end) } }),
    ...spec,
  });
}

function remapPicks(picks: readonly Picked[], joined: string): readonly Picked[] {
  const mapped: Picked[] = [];
  let cursor = 0;
  for (const pick of picks) {
    const exact = joined.slice(pick.from, pick.to) === pick.text ? pick.from : -1;
    const found = exact >= 0 ? exact : joined.indexOf(pick.text, cursor);
    if (found < 0) continue;
    mapped.push({ ...pick, from: found, to: found + pick.text.length });
    cursor = found + pick.text.length;
  }
  return mapped;
}

export type BarAction = readonly [label: string, run: () => void, primary?: boolean];
export type BarShow = (
  text: string,
  actions?: readonly BarAction[],
  theirs?: string,
  tone?: "info" | "warn" | "error",
) => void;

export abstract class Writer extends Component {
  protected readonly host: FieldHost;
  protected readonly options: WritingOptions;
  protected readonly shared: Shared;
  protected readonly writing: Writing;
  protected readonly note: () => string;
  protected abstract readonly action: string;
  readonly ready: Promise<void>;
  protected gone = false;
  readonly #first: boolean;
  readonly #goodbye: () => Promise<void>;
  #mergedOnLoad = false;

  constructor(host: FieldHost, options: WritingOptions, shared: Shared) {
    super();
    this.host = host;
    this.options = options;
    this.shared = shared;
    this.note = noteOf(host.app, options.note);
    const { writing, first, leave } = shared.writings.take(options.draft);
    this.writing = writing;
    this.#first = first;
    this.#goodbye = leave;
    this.register(writing.watch(() => this.refresh()));
    this.ready = Promise.resolve().then(() => this.#start());
  }

  protected abstract refresh(): void;
  protected abstract sent(base: Base | undefined): void;

  protected ask(picks: readonly Picked[], _asked: Asked): Promise<readonly Picked[] | null> {
    return Promise.resolve(picks);
  }

  protected hear(_asked: Asked, _made: string | undefined): void {}

  protected get empty(): boolean {
    return false;
  }

  protected language(el?: HTMLElement): FieldLanguage {
    return detectLanguage(el?.ownerDocument.defaultView ?? null);
  }

  protected notDone(el?: HTMLElement): string {
    const lang = this.language(el);
    return say(this.action === "send" ? FIELD_WORDS.notSent : FIELD_WORDS.notSaved, lang);
  }

  protected get fresh(): string {
    return this.options.text ?? this.options.base?.text ?? "";
  }

  protected mergeText(base: string, mine: string, theirs: string): string | null {
    return (this.shared.merge ?? standInMergeThree)(base, mine, theirs);
  }

  async #start(): Promise<void> {
    const { writing, options } = this;
    if (this.#first) {
      writing.base ??= options.base;
      await writing.load(found => this.#join(found));
    } else {
      await writing.loaded;
    }
    if (options.base && writing.base && options.base.revision !== writing.base.revision) {
      this.changed(options.base);
    }
    writing.tell();
  }

  #join(found: Draft): void {
    const { writing, fresh } = this;
    const typed = writing.mine ? writing.read() : null;
    const typedPicks = writing.mine ? writing.picks : [];
    writing.adopt(found);
    if (typed === null) return this.restore(found.text);
    this.#mergedOnLoad = true;
    writing.restored = writing.sending = undefined;
    const joined = this.mergeText(fresh, typed, found.text) ?? `${found.text}\n${typed}`;
    const mergedPicks = remapPicks([...writing.picks, ...typedPicks], joined);
    writing.picks = mergedPicks;
    this.restore(joined);
  }

  protected restore(text: string): void {
    const { writing } = this;
    const { picks } = writing;
    writing.text = text;
    for (const view of writing.views) {
      bring(view, text, { effects: addPicks.of(picks), ...quietly("draft") });
    }
  }

  protected open(parent: HTMLElement, options: FieldOptions): OrbitField {
    const field = new OrbitField(this.host, parent, options, {
      triggers: this.shared.triggers,
      sends: this.action === "send",
      onUpdate: (typed, update) => this.#mirror(typed, update),
    });
    field.load();
    const { writing } = this;
    if (writing.mine && writing.picks.length) {
      field.view.dispatch({ effects: addPicks.of(writing.picks), ...quietly("box") });
    }
    writing.views.add(field.view);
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
    void this.#goodbye();
  }

  #mirror(typed: boolean, { changes, transactions, view }: ViewUpdate): void {
    if (transactions.some(tr => tr.annotation(byOrbit))) return;
    const { writing } = this;
    const effects = transactions.flatMap(tr =>
      tr.effects.filter(effect => effect.is(addPicks) || effect.is(dropPicks)),
    );
    for (const other of writing.views) {
      if (other !== view) other.dispatch({ changes, effects, ...quietly("box") });
    }
    if (typed && !transactions.some(tr => tr.isUserEvent("input.merge"))) {
      writing.failed = writing.restored = undefined;
      writing.touch();
    }
    writing.tell();
  }

  protected revalue(view: EditorView, id: string, value: string): void {
    const pick = picksOf(view.state).find(each => each.id === id);
    if (pick && !this.writing.away) view.dispatch({ effects: addPicks.of([{ ...pick, value }]) });
  }

  async send(action = this.action): Promise<void> {
    const { writing } = this;
    if (writing.away) return;
    const away = this.#beginSend(action);
    writing.away = away;
    writing.tell();
    await away;
  }

  async #beginSend(action: string): Promise<void> {
    const { writing, options } = this;
    this.#mergedOnLoad = false;
    await writing.loaded;
    if (this.#mergedOnLoad) {
      this.#mergedOnLoad = false;
      writing.away = undefined;
      writing.tell();
      return;
    }
    if (!writing.read().trim() && !options.base && !this.empty) {
      writing.away = undefined;
      writing.tell();
      return;
    }
    writing.mine = true;
    writing.sending ??= crypto.randomUUID();
    writing.failed = writing.restored = undefined;
    writing.unheard = [];
    writing.tell();
    await this.#carry(action);
  }

  async #carry(action: string): Promise<void> {
    const { writing, options } = this;
    await writing.loaded;
    writing.read();
    const { text, picks, base } = writing;
    const at = new Date(this.shared.clock?.now() ?? Date.now()).toISOString();
    const asked = (chosen: readonly Picked[]): Asked => ({
      picks: chosen,
      text,
      note: this.note(),
      key: writing.sending!,
      action,
      at,
    });
    let result: Sent | null = null;
    let going: readonly Picked[] | null = picks;
    try {
      await writing.flush();
      going = await this.ask(picks, asked(picks));
      if (going && going.length < picks.length) {
        const words = picks.filter(pick => !going!.includes(pick));
        for (const view of writing.views) {
          view.dispatch({ effects: dropPicks.of(words), ...quietly("box") });
        }
        writing.sending = crypto.randomUUID();
        await writing.flush();
      }
      if (going) {
        result =
          (await options.send(text, { key: writing.sending!, picks: going, base, action })) ?? {
            done: true,
          };
      }
    } catch (error) {
      result = { failed: errorWords(error) };
    }
    if (result && "changed" in result && result.changed.revision === base?.revision) {
      result = { failed: say(FIELD_WORDS.changingNow, this.language()) };
    }

    if (result && "done" in result) {
      const { meanwhile } = writing;
      const saved = result.base;
      const last = meanwhile.at(-1);
      const told = asked(going ?? []);
      const now =
        saved && !meanwhile.some(({ revision }) => revision === saved.revision)
          ? saved
          : (last ?? (base && { text, revision: base.revision }));
      if (!options.base) {
        for (const view of writing.views) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length }, ...quietly("empty") });
        }
      }
      await writing.forget(now);
      writing.meanwhile = [];
      writing.away = undefined;
      this.sent(now);
      this.hear(told, result.made);
      writing.tell();
      return;
    }

    writing.away = undefined;
    writing.tell();
    const missed = writing.meanwhile.at(-1);
    writing.meanwhile = [];
    if (result && "failed" in result) {
      writing.failed = result.failed;
    } else if (result && "changed" in result && this.changed(result.changed)) {
      await this.send(action);
      return;
    }
    if (missed) this.changed(missed);
    if (!writing.views.size && (writing.failed || writing.theirs)) {
      const lang = this.language();
      const spacer = lang === "zh" ? "" : " ";
      const reason = writing.failed ?? say(FIELD_WORDS.changedMeanwhile, lang);
      const notice = `${this.options.label}: ${this.notDone()}${spacer}${reason} ${say(FIELD_WORDS.keptForNextOpen, lang)}`;
      if (this.shared.notify) this.shared.notify(notice, 10000);
      else new Notice(notice, 10000);
    }
    writing.tell();
  }

  async discard(): Promise<void> {
    const { writing } = this;
    if (writing.away) return;
    for (const view of writing.views) bring(view, writing.base?.text ?? "", quietly("empty"));
    await writing.forget(writing.base);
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
      const viewWin = composing.contentDOM.ownerDocument.defaultView;
      const schedule = (fn: () => void): void => {
        if (this.shared.clock) this.shared.clock.setTimeout(fn, 0);
        else viewWin?.setTimeout(fn, 0);
      };
      composing.contentDOM.addEventListener("compositionend", () => schedule(() => this.changed(theirs)), {
        once: true,
      });
      return false;
    }
    if (!was || was.revision === theirs.revision) {
      writing.base = theirs;
      return true;
    }
    const joined =
      mine === was.text || mine === theirs.text
        ? theirs.text
        : this.mergeText(was.text, mine, theirs.text);
    writing.sending = undefined;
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
    if (view) bring(view, text, { userEvent: "input.merge" });
    else writing.text = text;
    if (writing.mine) writing.touch();
  }

  protected decide(keepMine: boolean): void {
    const { writing } = this;
    const { theirs } = writing;
    if (!theirs) return;
    writing.base = theirs;
    writing.theirs = writing.restored = undefined;
    if (!keepMine) this.take(theirs.text);
    writing.touch();
    writing.tell();
  }

  protected bar(parent: HTMLElement): BarShow {
    const doc = parent.ownerDocument;
    const bar = doc.createElement("div");
    bar.className = "orbit-writing-bar is-empty";
    bar.setAttribute("role", "status");
    parent.appendChild(bar);
    let said = "";
    const renderPreview = this.shared.render ?? draw;
    return (text, actions = [], theirs = "", tone = "info") => {
      const all = [text, theirs, ...actions.map(([label]) => label)].join("\n");
      if (all === said) return;
      said = all;
      bar.replaceChildren();
      bar.classList.toggle("is-empty", !text);
      if (!text) return;
      const mapped: readonly ActionButton[] = actions.map(([label, onClick, primary]) => ({
        label,
        onClick,
        ...(primary !== undefined ? { primary } : {}),
      }));
      if (this.shared.banner) {
        this.shared.banner.show(bar, {
          tone,
          message: text,
          ...(mapped.length ? { actions: mapped } : {}),
        });
      } else {
        const span = doc.createElement("span");
        span.textContent = text;
        bar.appendChild(span);
        for (const action of mapped) {
          if (this.shared.button) {
            this.shared.button.create(bar, action);
          } else {
            const btn = doc.createElement("button");
            btn.type = "button";
            btn.textContent = action.label;
            btn.addEventListener("click", action.onClick);
            bar.appendChild(btn);
          }
        }
      }
      if (theirs) {
        const preview = doc.createElement("div");
        preview.className = "orbit-shown markdown-rendered";
        bar.appendChild(preview);
        void renderPreview(this.host.app, preview, theirs, this.options.shape ?? "short", this.note(), this);
      }
    };
  }

  protected say(show: BarShow, el?: HTMLElement): void {
    const { writing } = this;
    const { question } = writing;
    const lang = this.language(el);
    const spacer = lang === "zh" ? "" : " ";
    if (question?.failed || question?.late) {
      const message = question.failed
        ? `${say(FIELD_WORDS.nobodyAsked, lang)}${spacer}${question.failed}`
        : say(FIELD_WORDS.waitingAnswer, lang);
      show(
        message,
        [
          [say(FIELD_WORDS.sendWithoutAsking, lang), () => question.without()],
          [say(FIELD_WORDS.backToText, lang), () => question.back()],
        ],
        "",
        question.failed ? "error" : "info",
      );
    } else if (writing.theirs) {
      show(
        say(FIELD_WORDS.changedMeanwhile, lang),
        [
          [say(FIELD_WORDS.keepMine, lang), () => this.decide(true)],
          [say(FIELD_WORDS.takeTheirs, lang), () => this.decide(false)],
        ],
        writing.theirs.text,
        "warn",
      );
    } else if (writing.failed) {
      show(
        `${this.notDone(el)}${spacer}${writing.failed}`,
        [[say(FIELD_WORDS.tryAgain, lang), () => void this.send()]],
        "",
        "error",
      );
    } else if (writing.unheard.length) {
      const reasons = writing.unheard.map(entry => entry.reason).join("; ");
      show(
        `${say(FIELD_WORDS.sentUnheard, lang)}${spacer}${reasons}`,
        [
          [
            say(FIELD_WORDS.askAgain, lang),
            () => {
              for (const entry of [...writing.unheard]) entry.again();
            },
          ],
          [
            say(FIELD_WORDS.leaveIt, lang),
            () => {
              writing.unheard = [];
              writing.tell();
            },
          ],
        ],
        "",
        "warn",
      );
    } else if (writing.kept === "only here") {
      show(say(FIELD_WORDS.draftOnlyHere, lang), [], "", "warn");
    } else {
      show("");
    }
  }
}
