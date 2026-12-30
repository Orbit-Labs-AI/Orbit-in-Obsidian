import type {
  App,
  Editor,
  EditorPosition,
  EditorSuggestTriggerInfo,
  Modifier,
} from "obsidian";
import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import type { EditorState, StateField, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import {
  canRunCommand,
  FIRST_TEXT_COMMANDS,
  INLINE_TEXT_COMMANDS,
  isSafeSlashCommand,
  prependScopeHandler,
} from "./commands.ts";
import { isComposingKey, orbitFenceAt } from "./core.ts";
import { EditorCalls } from "./editor-calls.ts";
import { setAccessibleLabel } from "./frame.ts";
import {
  editorInfoField,
  EditorSuggest,
  Platform,
  prepareFuzzySearch,
  setIcon,
  type EditorCommand,
  type InternalApp,
  type SuggestList,
} from "./internals.ts";
import { fieldLife } from "./ports.ts";
import type { Life } from "../life.ts";
import { addPicks, picksOf } from "./picks.ts";
import type { Asking, Picked, Shape, Trigger, TriggerFound } from "./types.ts";
import { FIELD_WORDS, say } from "./words.ts";

type WithView = Editor & { readonly cm?: EditorView; readonly inTableCell?: boolean };

interface Place {
  readonly at: Pick<Asking, "where" | "note" | "sends" | "asksAgents">;
  readonly main: EditorView;
  readonly signal?: AbortSignal;
  deferred?: Promise<Row[]>;
}

const fallbackTriggers = new WeakMap<App, Triggers>();

export function registeredTriggers(app: App): Iterable<Trigger> {
  return {
    *[Symbol.iterator]() {
      const seen = new Set<Trigger>();
      const suggests = (app.workspace as unknown as { editorSuggest?: { suggests?: readonly unknown[] } })
        ?.editorSuggest?.suggests;
      if (Array.isArray(suggests)) {
        for (const item of suggests) {
          if (item instanceof Triggers) {
            for (const trigger of item.all) {
              if (!seen.has(trigger)) {
                seen.add(trigger);
                yield trigger;
              }
            }
          }
        }
        return;
      }
      const fallback = fallbackTriggers.get(app);
      if (fallback) {
        for (const trigger of fallback.all) yield trigger;
      }
    },
  };
}

interface Row {
  readonly query: string;
  readonly trigger: Trigger;
  readonly item: unknown;
}

export interface Opened {
  readonly trigger: Trigger;
  readonly query: string;
  readonly from: number;
}

interface ProgressiveFound {
  readonly items: readonly unknown[];
  readonly more: Promise<readonly unknown[]> | AsyncIterable<readonly unknown[]>;
}

interface Open {
  readonly trigger: Trigger;
  readonly asking: Asking;
  readonly view: EditorView;
  readonly main: EditorView;
  readonly from: number;
  readonly tail: number;
  readonly found: TriggerFound;
  readonly rest: readonly Opened[];
  readonly place: Place;
  readonly noteBody: boolean;
}

function rowsFor({ trigger, asking }: Open, items: readonly unknown[]): Row[] {
  return asking.signal.aborted ? [] : items.map(item => ({ trigger, item, query: asking.query }));
}

export function isProgressiveFound<T>(found: TriggerFound<T>): found is {
  readonly items: readonly T[];
  readonly more: Promise<readonly T[]> | AsyncIterable<readonly T[]>;
} {
  return Boolean(found && typeof found === "object" && "items" in found && "more" in found);
}

export function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
  return Boolean(value && typeof value === "object" && Symbol.asyncIterator in value);
}

export async function collectTriggerFound<T>(found: TriggerFound<T>, signal?: AbortSignal): Promise<readonly T[]> {
  if (Array.isArray(found)) return found;
  if (found instanceof Promise) return await found;
  const progressive = found as { readonly items: readonly T[]; readonly more: Promise<readonly T[]> | AsyncIterable<readonly T[]> };
  const out = [...progressive.items];
  if (signal?.aborted) return out;
  if (isAsyncIterable<readonly T[]>(progressive.more)) {
    for await (const batch of progressive.more) {
      if (signal?.aborted) break;
      if (batch.length) out.push(...batch);
    }
  } else {
    const extra = await progressive.more;
    if (!signal?.aborted && extra.length) out.push(...extra);
  }
  return out;
}

export function readTriggerPrefix(doc: Text, head: number, maxBack = LONGEST + 20): string {
  const clamped = Math.max(0, Math.min(head, doc.length));
  const start = Math.max(0, clamped - maxBack);
  const chunk = doc.sliceString(start, clamped);
  const newline = chunk.lastIndexOf("\n");
  return newline >= 0 ? chunk.slice(newline + 1) : chunk;
}

const LITERAL = /codeblock|inline-code|math|comment|frontmatter/;
function triggerContext(state: EditorState, head: number, where: Asking["where"]) {
  const token = syntaxTree(state).resolveInner(head, -1).type.name;
  if ((where === "note" || where === "orbit-fence") && token.includes("codeblock")) {
    const block = orbitFenceAt(state.doc, head);
    return block && { where: "orbit-fence" as const, ...block };
  }
  if (LITERAL.test(token) || where === "orbit-fence") return null;
  return { where, prefix: readTriggerPrefix(state.doc, head), fence: undefined };
}

const LONGEST = 60;
const FREE = /[\s([{（【「『《〈“‘"'，。；：、！？]/;

export function openedAll(
  triggers: Iterable<Trigger>,
  before: string,
  where: Asking["where"],
): readonly Opened[] {
  if (where === "orbit-fence") {
    return Array.from(triggers)
      .filter(trigger => trigger.opens === "" && trigger.where?.includes(where))
      .map(trigger => ({ trigger, query: before, from: 0 }));
  }
  if (/\[\[[^\]]*$/.test(before)) return [];
  const matches: { readonly opened: Opened; readonly order: number }[] = [];
  let order = 0;
  for (const trigger of triggers) {
    order++;
    const from = before.lastIndexOf(trigger.opens);
    const prior = before[from - 1];
    const query = before.slice(from + trigger.opens.length);
    if (
      from < 0
      || (trigger.where && !trigger.where.includes(where))
      || query.length > LONGEST
      || /^\s/.test(query)
      || (!trigger.blanks && /\s/.test(query))
    ) {
      continue;
    }
    if (prior === undefined || (trigger.notAfter ? !trigger.notAfter.test(prior) : FREE.test(prior))) {
      matches.push({ opened: { trigger, query, from }, order });
    }
  }
  matches.sort((a, b) => {
    if (b.opened.from !== a.opened.from) return b.opened.from - a.opened.from;
    if (b.opened.trigger.opens.length !== a.opened.trigger.opens.length) {
      return b.opened.trigger.opens.length - a.opened.trigger.opens.length;
    }
    return a.order - b.order;
  });
  return matches.map(entry => entry.opened);
}

export function opened(
  triggers: Iterable<Trigger>,
  before: string,
  where: Asking["where"],
): Opened | null {
  return openedAll(triggers, before, where)[0] ?? null;
}

export function choose(
  view: EditorView,
  { trigger, item }: Pick<Row, "trigger" | "item">,
  asking: Asking,
  from: number,
  to: number,
  now = false,
  main = view,
  calls = new EditorCalls(),
): void {
  const choice = calls.run(trigger.id, "choice", () => ({
    insert: trigger.text(item, asking) ?? "",
    value: trigger.value?.(item),
  }));
  if (!choice) return;
  const { insert, value } = choice;
  const text = insert.trimEnd();
  const pickAt = (at: number): Picked | undefined =>
    value === undefined || !text
      ? undefined
      : { id: crypto.randomUUID(), trigger: trigger.id, value, text, from: at, to: at + text.length };
  let at = from;
  let pick = pickAt(at);
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: "input.complete",
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
    ...(pick && main === view ? { effects: addPicks.of([pick]) } : {}),
  });
  if (main !== view) {
    at = main.state.selection.main.head - insert.length;
    pick = pickAt(at);
    if (pick) main.dispatch({ effects: addPicks.of([pick]) });
  }
  calls.run(trigger.id, "chosen", () => trigger.chosen?.(item, { asking, view: main, at, now, ...(pick ? { pick } : {}) }));
}

export class Triggers extends EditorSuggest<Row> {
  readonly all = new Set<Trigger>();
  #asked = new AbortController();
  #openLife: Life | undefined;
  #menuLife: Life | undefined;
  #pressed: Promise<void> | undefined;
  #open: Open | null = null;
  #inside: (Pick<Open, "trigger" | "view" | "from"> & { readonly items: readonly unknown[] }) | null = null;
  #way: HTMLElement | null = null;
  #lookLabel: HTMLElement | null = null;

  readonly #calls: EditorCalls;

  constructor(app: App, calls = new EditorCalls()) {
    super(app);
    this.#calls = calls;
    fallbackTriggers.set(app, this);
    prependScopeHandler(this.scope, null, null, event => (isComposingKey(event) ? true : undefined));
    const key = (name: string, run: () => boolean, modifiers: Modifier[] = []): void => {
      this.scope.register(modifiers, name, event => isComposingKey(event) || run());
    };
    key("ArrowRight", () => !this.#into(this.#chosen()));
    key("ArrowLeft", () => !this.#back());
    key("Backspace", () => !this.#back());
    key(
      "Enter",
      () => {
        const row = this.#chosen();
        const open = this.#open;
        const now = Boolean(row?.trigger.now && !open?.asking.sends);
        if (now && row) this.#take(row, true);
        else this.close();
        if (!now && (open?.asking.where === "note" || open?.asking.where === "orbit-fence")) return false;
        return !now;
      },
      ["Mod"],
    );
  }

  dispose(): void {
    if (fallbackTriggers.get(this.app) === this) fallbackTriggers.delete(this.app);
    this.close();
    this.all.clear();
  }

  hasOpenList(): boolean {
    return this.#open !== null;
  }

  onEscapeKey(event: KeyboardEvent): void {
    if (isComposingKey(event)) return;
    this.close();
  }

  #abortAsked(): void {
    this.#openLife?.end();
    this.#openLife = undefined;
    this.#asked.abort();
  }

  override close(): void {
    this.#abortAsked();
    this.#menuLife?.end();
    this.#menuLife = undefined;
    this.#way?.remove();
    this.#way = null;
    this.#lookLabel?.remove();
    this.#lookLabel = null;
    this.#open = null;
    this.#inside = null;
    super.close();
  }

  add<T>(trigger: Trigger<T>): () => void {
    this.all.add(trigger as Trigger);
    return () => {
      this.all.delete(trigger as Trigger);
    };
  }

  #wayEl(menu: HTMLElement): HTMLElement {
    const doc = menu.ownerDocument;
    if (!this.#way || this.#way.ownerDocument !== doc) {
      this.#menuLife?.end();
      this.#way?.remove();
      const way = doc.createElement("div");
      way.className = "orbit-suggest-way";
      const life = this.#menuLife = fieldLife(menu);
      life.on(way, "click", () => { this.#back(); });
      life.on(menu, "pointerdown", event => {
        if (this.#pressed || !event.isPrimary || event.button !== 0 || !(event.target as Element).closest(".suggestion-item")) return;
        const press = life.child(), { promise, resolve } = Promise.withResolvers<void>();
        this.#pressed = promise;
        press.own(() => { this.#pressed = undefined; resolve(); });
        const end = () => press.end();
        // Obsidian replaces the pressed node on every redraw. The native click follows pointerup.
        press.on(doc, "pointerup", up => { if (up.pointerId === event.pointerId) press.frame(end); }, { capture: true });
        press.on(doc, "pointercancel", cancel => { if (cancel.pointerId === event.pointerId) end(); }, { capture: true });
        if (doc.defaultView) press.on(doc.defaultView, "blur", end);
      }, { capture: true });
      this.#way = way;
    }
    return this.#way;
  }

  #where({ cm }: WithView): Place | null {
    if (!cm) return null;
    const owner = (this.app.workspace as unknown as {
      activeEditor?: {
        editor?: WithView;
        file?: { path: string } | null;
        path?: string;
        orbitField?: true;
        shape?: Shape;
        sends?: boolean;
        asksAgents?: Asking["asksAgents"];
        signal?: AbortSignal;
      } | null;
    }).activeEditor;
    const main = owner?.editor?.cm;
    if (owner && main && main.dom.contains(cm.dom)) {
      return {
        main,
        ...(owner.signal ? { signal: owner.signal } : {}),
        at: owner.orbitField
          ? { where: owner.shape ?? "short", note: owner.path ?? "", sends: owner.sends ?? false, ...owner.asksAgents && { asksAgents: owner.asksAgents } }
          : { where: "note", note: owner.file?.path ?? "", sends: false },
      };
    }
    const info = cm.state.field(editorInfoField as unknown as StateField<unknown>, false) as
      | { file?: { path?: string } | null; orbitField?: true }
      | undefined;
    if (!info || info.orbitField) return null;
    return {
      main: cm,
      at: { where: "note", note: info.file?.path ?? "", sends: false },
    };
  }

  override onTrigger(cursor: EditorPosition, editor: Editor): EditorSuggestTriggerInfo | null {
    this.#open = this.#find(cursor, editor);
    if (!this.#open) {
      this.#abortAsked();
      this.#inside = null;
      return null;
    }
    const {
      trigger,
      asking: { query },
    } = this.#open;
    return {
      start: { line: cursor.line, ch: cursor.ch - query.length - trigger.opens.length },
      end: cursor,
      query,
    };
  }

  #find(_cursor: EditorPosition, editor: Editor): Open | null {
    const place = this.#where(editor);
    const { cm: view } = editor as WithView;
    if (!place || !view) return null;
    const head = view.state.selection.main.head;
    const context = triggerContext(view.state, head, place.at.where);
    if (!context) return null;
    const candidates = openedAll(this.all, context.prefix, context.where);
    if (!candidates.length) return null;
    const { main, at } = place;
    const noteBody = Boolean(at.note && main === view && !(editor as WithView).inTableCell);
    if (context.where === "orbit-fence" && !noteBody) return null;
    for (let i = 0; i < candidates.length; i += 1) {
      const chosen = candidates[i]!;
      const rest = candidates.slice(i + 1).filter(one => one.from === chosen.from && one.query === chosen.query);
      const open = this.#openCandidate(place, view, main, context.where, context.fence, view.state.doc.length - head, chosen, rest, noteBody);
      if (place.signal?.aborted) return null;
      if (open) return open;
    }
    return null;
  }

  #openCandidate(
    place: Place,
    view: EditorView,
    main: EditorView,
    where: Asking["where"],
    fence: string | undefined,
    tail: number,
    candidate: Opened,
    rest: readonly Opened[],
    noteBody: boolean,
  ): Open | undefined {
    const { trigger, query } = candidate;
    const head = view.state.selection.main.head;
    const length = query.length + trigger.opens.length;
    const from = head - length;
    const mainFrom = main.state.selection.main.head - length;
    if (picksOf(main.state).some(pick => pick.from === mainFrom)) return undefined;
    if (where === "orbit-fence" && !noteBody) return undefined;
    if (place.at.where === "note" && trigger.waiting && !noteBody) return undefined;
    const before = this.#inside;
    const inside =
      before?.trigger === trigger && before.view === view && before.from === from ? before.items : [];
    this.#abortAsked();
    if (place.signal?.aborted) return undefined;
    const asked = new AbortController();
    this.#asked = asked;
    this.#openLife = fieldLife(view.dom);
    if (place.signal) {
      this.#openLife.on(place.signal, "abort", () => {
        this.close();
      }, { once: true });
    }
    const asking: Asking = {
      ...place.at, query, where, inside, signal: asked.signal,
      ...(fence !== undefined && { fence }),
    };
    const found = this.#calls.run(trigger.id, "find", () => trigger.find(asking));
    if (!found) return undefined;
    if (isProgressiveFound(found)) {
      if (!found.items.length && !inside.length && /\s/.test(query)) {
        this.#abortAsked();
        return undefined;
      }
    } else if (found instanceof Promise ? where !== "orbit-fence" && /\s/.test(query) : !found.length && !inside.length) {
      this.#abortAsked();
      return undefined;
    }
    return { trigger, asking, view, main, from, tail, found, rest, place, noteBody };
  }

  #appendMore(open: Open, initial: Row[], more: ProgressiveFound["more"]): void {
    const live = [...initial];
    const apply = (batch: readonly unknown[]): void => {
      if (!batch.length || open.asking.signal.aborted || this.#open !== open) return;
      const added = rowsFor(open, batch);
      live.push(...added);
      const { suggestions } = this.#list;
      if (!suggestions) return;
      const marked = suggestions.selectedItem ?? 0;
      const hadRows = (suggestions.values?.length ?? 0) > 0;
      if (typeof suggestions.setSuggestions === "function") {
        suggestions.setSuggestions([...live]);
        if (hadRows && typeof suggestions.setSelectedItem === "function") {
          suggestions.setSelectedItem(Math.min(marked, live.length - 1), false);
        }
      } else if (Array.isArray(suggestions.values)) {
        suggestions.values.push(...added);
      }
    };
    const consume = async (): Promise<void> => {
      let yielded = false;
      const deliver = async (batch: readonly unknown[]): Promise<void> => {
        if (!yielded) {
          yielded = true;
          await Promise.resolve();
        }
        // Let the host install the replacement search before appending its later batches.
        if (open.place.deferred) await open.place.deferred;
        if (this.#pressed) await this.#pressed;
        apply(batch);
      };
      try {
        if (isAsyncIterable<readonly unknown[]>(more)) {
          for await (const batch of more) {
            if (open.asking.signal.aborted || this.#open !== open) return;
            await deliver(batch);
          }
        } else {
          const batch = await more;
          await deliver(batch);
        }
      } catch (error) {
        if (!open.asking.signal.aborted) this.#calls.fault(open.trigger.id, "more", error);
      }
    };
    void consume();
  }

  #progressive(open: Open, found: ProgressiveFound): Row[] | Promise<Row[]> {
    const { trigger, asking } = open;
    const initial = rowsFor(open, found.items);
    if (initial.length > 0) {
      this.#appendMore(open, initial, found.more);
      return initial;
    }
    return (async () => {
      if (isAsyncIterable<readonly unknown[]>(found.more)) {
        const iterator = found.more[Symbol.asyncIterator]();
        try {
          while (!asking.signal.aborted && this.#open === open) {
            const step = await iterator.next();
            if (step.done) return [];
            const first = rowsFor(open, step.value);
            if (first.length) {
              const rest: AsyncIterable<readonly unknown[]> = {
                [Symbol.asyncIterator]: () => iterator,
              };
              this.#appendMore(open, first, rest);
              return first;
            }
          }
        } catch (error) {
          if (!asking.signal.aborted) this.#calls.fault(trigger.id, "more", error);
          return [];
        }
        return [];
      }
      try {
        return rowsFor(open, await found.more);
      } catch (error) {
        if (!asking.signal.aborted) this.#calls.fault(trigger.id, "more", error);
        return [];
      }
    })();
  }

  async #settle(open: Open, found: Promise<readonly unknown[]>): Promise<Row[]> {
    let items: readonly unknown[];
    try { items = await found; } catch { items = []; }
    if (this.#open !== open) return [];
    if (items.length) return rowsFor(open, items);
    let current = open, rest = open.rest;
    while (rest.length) {
      const [candidate, ...others] = rest;
      const next = this.#openCandidate(current.place, current.view, current.main, current.asking.where, current.asking.fence, current.tail, candidate!, others, current.noteBody);
      if (!next) {
        if (this.#open !== current) return [];
        rest = others;
        continue;
      }
      this.#open = next;
      current = next;
      rest = others;
      const result = next.found;
      if (isProgressiveFound(result)) {
        const rows = await this.#progressive(next, result);
        if (this.#open !== next) return [];
        if (rows.length) return rows;
        continue;
      }
      let nextItems: readonly unknown[];
      if (result instanceof Promise) {
        try { nextItems = await result; } catch { nextItems = []; }
      } else nextItems = result;
      if (this.#open !== next) return [];
      if (nextItems.length) return rowsFor(next, nextItems);
    }
    return [];
  }

  override getSuggestions(): Row[] | Promise<Row[]> {
    const open = this.#open;
    if (!open) return [];
    const { trigger, asking, found } = open;
    const suggestEl = this.#list.suggestEl;
    if (suggestEl?.ownerDocument) {
      const way = this.#wayEl(suggestEl);
      way.empty();
      for (const item of asking.inside) {
        this.#calls.run(trigger.id, "show", () => trigger.show(item, way.createDiv("orbit-suggest-way-step")));
      }
      if (asking.inside.length) suggestEl.prepend(way);
      else way.detach();
    }
    this.setInstructions(
      !Platform.isMobile && trigger.now && !asking.sends
        ? [{ command: Platform.isMacOS ? "\u2318 \u21b5" : "Ctrl \u21b5", purpose: trigger.now }]
        : [],
    );
    const rows = isProgressiveFound(found) ? this.#progressive(open, found)
      : found instanceof Promise ? this.#settle(open, found) : rowsFor(open, found);
    if (!this.#pressed && !(rows instanceof Promise)) return rows;
    open.place.deferred = Promise.resolve(rows).then(async ready => {
      if (this.#pressed) await this.#pressed;
      return this.#open?.place === open.place ? ready : [];
    });
    return open.place.deferred;
  }

  override renderSuggestion(row: Row, el: HTMLElement): void {
    const { trigger, item } = row;
    const button = (label: string, icon: string | null, run: () => void): void => {
      const made = el.createEl("button", {
        cls: `orbit-suggest-button${icon ? " clickable-icon" : ""}`,
        attr: { tabindex: "-1" },
      });
      if (icon) {
        setIcon(made, icon);
        const host = this.#list.suggestEl;
        if (host) {
          if (!this.#lookLabel || this.#lookLabel.ownerDocument !== host.ownerDocument) {
            this.#lookLabel?.remove();
            const span = host.ownerDocument.createElement("span");
            span.className = "orbit";
            span.setAttribute("data-unseen", "");
            span.setAttribute("id", `orbit-suggest-label-${crypto.randomUUID()}`);
            host.appendChild(span);
            this.#lookLabel = span;
          }
          this.#lookLabel.textContent = label;
          made.setAttribute("aria-labelledby", this.#lookLabel.getAttribute("id")!);
        } else {
          setAccessibleLabel(made, label, made);
        }
      } else {
        made.setText(label);
      }
      this.#openLife ??= fieldLife(el);
      this.#openLife.on(made, "click", event => {
        event.stopPropagation();
        run();
      });
    };
    this.#calls.run(trigger.id, "show", () => trigger.show(item, el));
    if (Platform.isMobile && trigger.now && !this.#open?.asking.sends) {
      button(trigger.now, null, () => this.#take(row, true, "click"));
    }
    if (this.#list.suggestEl && this.#calls.run(trigger.id, "into", () => trigger.into?.(item))) {
      const lang = this.#calls.language.peek();
      button(say(FIELD_WORDS.lookInside, lang), "chevron-right", () => {
        this.#into(row);
      });
    }
  }

  override selectSuggestion(row: Row, event?: KeyboardEvent | MouseEvent): void {
    this.#take(row, false, event && "button" in event ? "click" : "key");
  }

  get #list(): SuggestList {
    return this as unknown as SuggestList;
  }

  #chosen(): Row | undefined {
    const { suggestions } = this.#list;
    return suggestions?.values?.[suggestions.selectedItem ?? -1] as Row | undefined;
  }

  #current(): Open | null {
    const open = this.#open;
    if (!open || open.asking.signal.aborted || !open.view.dom.isConnected || !open.main.dom.isConnected) return null;
    const { state } = open.view;
    const { head, empty } = state.selection.main;
    if (!empty || state.doc.length - head !== open.tail) return null;
    const context = triggerContext(state, head, open.asking.where);
    if (!context || context.where !== open.asking.where || context.fence !== open.asking.fence) return null;
    if (context.where === "orbit-fence" && context.prefix !== open.asking.query) return null;
    const match = opened([open.trigger], context.prefix, context.where);
    if (!match || open.from + open.trigger.opens.length + match.query.length !== head) return null;
    return { ...open, asking: { ...open.asking, query: match.query } };
  }

  #take(row: Row, now: boolean, by: "key" | "click" = "key"): void {
    if (by === "key" && this.#open) {
      const view = this.#open.view as unknown as { observer?: { forceFlush(): void } };
      view.observer?.forceFlush();
    }
    const open = this.#current();
    if (!open || row.trigger !== open.trigger) return this.close();
    const { trigger, asking, view } = open;
    if (by === "key" && row.query !== asking.query) {
      const found = this.#calls.run(trigger.id, "find", () => trigger.find(asking));
      if (!found || found instanceof Promise) return this.close();
      if (isProgressiveFound(found) && found.more instanceof Promise) {
        void found.more.catch(error => this.#calls.fault(trigger.id, "more", error));
      }
      const items = isProgressiveFound(found) ? found.items : found;
      if (!items.length) return this.close();
      row = { trigger, item: items[0], query: asking.query };
    }
    this.close();
    choose(view, row, asking, open.from, view.state.selection.main.head, now, open.main, this.#calls);
  }

  #into(row: Row | undefined): boolean {
    if (!row || !this.#open || !this.#calls.run(row.trigger.id, "into", () => row.trigger.into?.(row.item))) return false;
    this.#go([...this.#open.asking.inside, row.item]);
    return true;
  }

  #back(): boolean {
    const { query, inside } = this.#open?.asking ?? { query: "", inside: [] };
    if (query || !inside.length) return false;
    this.#go(inside.slice(0, -1));
    return true;
  }

  #go(items: readonly unknown[]): void {
    const open = this.#current();
    if (!open) return;
    const { trigger, view, from, asking } = open;
    const start = from + trigger.opens.length;
    this.#inside = { trigger, view, from, items };
    view.dispatch({
      changes: { from: start, to: start + asking.query.length },
      selection: { anchor: start },
      userEvent: "delete",
    });
  }
}

const MAX_RECENT_SLASH = 8;
const WORD_BREAK = /[\s:/\-([{"'（【「]/;

function slashQueryTier(name: string, query: string): number {
  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  if (lowerName === lowerQuery) return 3;
  if (lowerName.startsWith(lowerQuery)) return 2;
  let from = 0;
  while (from <= lowerName.length - lowerQuery.length) {
    const idx = lowerName.indexOf(lowerQuery, from);
    if (idx < 0) break;
    if (idx === 0 || WORD_BREAK.test(lowerName[idx - 1]!)) return 1;
    from = idx + 1;
  }
  return 0;
}

export function textCommands(app: App): Trigger<EditorCommand> {
  let recent: string[] = [];
  const commands = (app as InternalApp).commands;
  const usable = (command: EditorCommand | undefined, where: Shape): command is EditorCommand =>
    isSafeSlashCommand(command, where, app) && canRunCommand(command);

  return {
    id: "editor.text",
    opens: "/",
    where: ["note", "line", "short", "long"],
    find({ query, where }) {
      const shape: Shape = where === "note" || where === "orbit-fence" ? "short" : where;
      const all = commands?.editorCommands ?? {};
      const base = shape === "line" ? INLINE_TEXT_COMMANDS : FIRST_TEXT_COMMANDS;
      if (!query) {
        const seen = new Set<string>();
        const ordered: EditorCommand[] = [];
        for (const id of [...recent, ...base]) {
          if (seen.has(id)) continue;
          seen.add(id);
          const cmd = all[id];
          if (usable(cmd, shape)) ordered.push(cmd);
        }
        return ordered;
      }
      const recentRank = new Map(recent.map((id, idx) => [id, idx]));
      const baseRank = new Map(base.map((id, idx) => [id, idx]));
      const matches = prepareFuzzySearch(query);
      return Object.values(all)
        .filter(command => isSafeSlashCommand(command, shape, app))
        .map(command => ({
          command,
          score: matches(command.name)?.score,
          tier: slashQueryTier(command.name, query),
          recent: recentRank.get(command.id) ?? Number.MAX_SAFE_INTEGER,
          common: baseRank.get(command.id) ?? Number.MAX_SAFE_INTEGER,
        }))
        .filter((found): found is {
          command: EditorCommand;
          score: number;
          tier: number;
          recent: number;
          common: number;
        } => found.score !== undefined && canRunCommand(found.command))
        .sort((a, b) =>
          b.tier - a.tier
          || a.recent - b.recent
          || a.common - b.common
          || b.score - a.score
          || a.command.name.length - b.command.name.length
          || a.command.name.localeCompare(b.command.name),
        )
        .slice(0, 30)
        .map(found => found.command);
    },
    show(command, row) {
      row.addClass("mod-complex");
      setIcon(row.createDiv("suggestion-icon").createSpan("suggestion-flair"), command.icon ?? "text-cursor-input");
      row.createDiv("suggestion-content").createDiv({ cls: "suggestion-title", text: command.name });
    },
    text: () => undefined,
    chosen: command => {
      recent = [command.id, ...recent.filter(id => id !== command.id)].slice(0, MAX_RECENT_SLASH);
      commands?.executeCommandById?.(command.id);
    },
  };
}
