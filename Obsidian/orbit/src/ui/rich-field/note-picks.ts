import { Prec, StateEffect, Transaction, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { NotePaneId, NotePickAction, NoteParagraph, PicksChangeReason } from "../../contracts/editor.ts";
import { digest } from "../../kernel/index.ts";
import type { Life } from "../life.ts";
import { isComposingKey } from "./core.ts";
import { NoteEffects, type EditorCalls } from "./editor-calls.ts";
import { setAccessibleLabel } from "./frame.ts";
import { Platform, setIcon } from "./internals.ts";
import { isVimNormalMode, noteInfoOf, paneIdOf, paragraphAt, rectFromCoords } from "./paragraph.ts";
import { addPicks, dropPicks, picked, picksChangeReason, picksEqual, picksOf, pickStands } from "./picks.ts";
import { fieldLife } from "./ports.ts";
import type { Picked, Trigger } from "./types.ts";

export interface NotePicksPaneHandle {
  refresh(): void;
  clear(): void;
}

export interface NotePicksRuntime {
  readonly calls: EditorCalls;
  isActive(): boolean;
  triggers(): readonly Trigger[];
  isSuggestOpen(): boolean;
  registerPane(handle: NotePicksPaneHandle): () => void;
}

export const refreshWaiting = StateEffect.define<void>();
export const clearNotePicks = StateEffect.define<void>();

function isModEnter(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" || event.altKey || event.shiftKey) return false;
  return Platform.isMacOS ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

class PickActionWidget extends WidgetType {
  readonly #calls: EditorCalls;
  readonly #pick: Picked;
  readonly #trigger: Trigger;
  readonly #action: NotePickAction;
  readonly #note: string;
  readonly #pane: NotePaneId;
  readonly #refresh: () => void;
  #life: Life | undefined;

  constructor(
    calls: EditorCalls,
    pick: Picked,
    trigger: Trigger,
    action: NotePickAction,
    note: string,
    pane: NotePaneId,
    refresh: () => void,
  ) {
    super();
    this.#calls = calls;
    this.#pick = pick;
    this.#trigger = trigger;
    this.#action = action;
    this.#note = note;
    this.#pane = pane;
    this.#refresh = refresh;
  }

  override eq(other: WidgetType): boolean {
    if (!(other instanceof PickActionWidget)) return false;
    return (
      other.#pick.id === this.#pick.id
      && other.#pick.from === this.#pick.from
      && other.#pick.to === this.#pick.to
      && other.#pick.value === this.#pick.value
      && other.#action.label === this.#action.label
      && other.#action.ariaLabel === this.#action.ariaLabel
      && other.#action.icon === this.#action.icon
      && other.#action.title === this.#action.title
      && other.#note === this.#note
      && other.#pane === this.#pane
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const doc = view.dom.ownerDocument;
    const button = doc.createElement("button");
    button.type = "button";
    button.className = "orbit-note-pick-action clickable-icon";
    button.contentEditable = "false";
    button.tabIndex = 0;
    button.setAttribute("data-orbit-pick-id", this.#pick.id);
    if (this.#action.title) button.title = this.#action.title;
    if (this.#action.icon) {
      const iconHost = doc.createElement("span");
      iconHost.className = "orbit-note-pick-action-icon";
      setIcon(iconHost, this.#action.icon);
      button.appendChild(iconHost);
    }
    if (this.#action.label) {
      const text = doc.createElement("span");
      text.textContent = this.#action.label;
      button.appendChild(text);
    }
    if (this.#action.ariaLabel) {
      setAccessibleLabel(button, this.#action.ariaLabel, button);
    }
    const life = fieldLife(button);
    this.#life = life;
    life.on(button, "mousedown", event => {
      event.preventDefault();
    });
    life.on(button, "click", event => {
      event.preventDefault();
      event.stopPropagation();
      const livePick = picksOf(view.state).find(p => p.id === this.#pick.id);
      const info = noteInfoOf(view.state);
      if (!livePick || !info) return;
      const paragraph = paragraphAt(view.state.doc, livePick.from);
      this.#calls.run(this.#trigger.id, "act", () => this.#trigger.act?.({
        note: info.note,
        pane: this.#pane,
        paragraph,
        picks: [livePick],
        pick: livePick,
        how: "button",
        at: livePick.from,
        text: () => view.state.doc.toString(),
        event,
        target: button,
        rect: button.getBoundingClientRect(),
        refresh: this.#refresh,
      }));
    });
    return button;
  }

  override ignoreEvent(): boolean {
    return true;
  }

  override destroy(): void {
    this.#life?.end();
    this.#life = undefined;
  }
}

export interface NotePicksExtension {
  readonly extension: Extension;
  handleModEnter(event: KeyboardEvent): boolean;
}

export function createNotePicksExtension(runtime: NotePicksRuntime): NotePicksExtension {
  const findTrigger = (id: string): Trigger | undefined =>
    runtime.triggers().find(trigger => trigger.id === id);
  const paneRefreshes = new WeakMap<EditorView, () => void>();
  const liveViews = new Set<EditorView>();
  type Saved = readonly { pick: Picked; question: string }[];
  const left = new WeakMap<object, Saved>();

  const buildDecorations = (
    view: EditorView,
    note: string,
    pane: NotePaneId,
    refresh: () => void,
  ): DecorationSet => {
    if (!runtime.isActive()) return Decoration.none;
    const picks = picksOf(view.state);
    if (!picks.length) return Decoration.none;
    const sorted = [...picks].sort((a, b) => a.to - b.to || a.from - b.from);
    const paraCache = new Map<number, NoteParagraph>();
    const paragraphFor = (pos: number): NoteParagraph => {
      const lineFrom = view.state.doc.lineAt(Math.max(0, Math.min(pos, view.state.doc.length))).from;
      const cached = paraCache.get(lineFrom);
      if (cached) return cached;
      const para = paragraphAt(view.state.doc, pos);
      paraCache.set(lineFrom, para);
      return para;
    };
    const ranges = [];
    /** One action at the end of the line, where one stops typing; between the name and the question it would read as a word of the sentence. */
    const offered = new Set<string>();
    for (const pick of sorted) {
      const trigger = findTrigger(pick.trigger);
      if (!trigger?.waiting) continue;
      const action = runtime.calls.run(trigger.id, "waiting", () => trigger.waiting?.({
        note, pane, pick,
        get paragraph() { return paragraphFor(pick.from); },
        text: () => view.state.doc.toString(),
      }));
      const { to } = view.state.doc.lineAt(Math.min(pick.to, view.state.doc.length)), seat = `${trigger.id} ${to}`;
      if (!action || offered.has(seat)) continue;
      offered.add(seat);
      ranges.push(
        Decoration.widget({
          side: 1,
          widget: new PickActionWidget(runtime.calls, pick, trigger, action, note, pane, refresh),
        }).range(to),
      );
    }
    return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
  };

  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none;
      readonly #view: EditorView;
      readonly #pane: NotePaneId;
      readonly #unregister: () => void;
      #file: object | undefined;
      #passing: Saved | undefined;
      #note = "";
      #lastPicks: readonly Picked[] = [];
      readonly #effects: NoteEffects;
      #alive = true;

      constructor(view: EditorView) {
        this.#view = view;
        this.#effects = new NoteEffects(view);
        this.#pane = paneIdOf(view);
        const info = noteInfoOf(view.state);
        if (info) {
          this.#file = info.file;
          this.#note = info.note;
          this.#lastPicks = picksOf(view.state);
          this.decorations = buildDecorations(view, this.#note, this.#pane, this.#refresh);
        }
        if (info) this.#return([]);
        liveViews.add(view);
        paneRefreshes.set(view, this.#refresh);
        this.#unregister = runtime.registerPane({
          refresh: this.#refresh,
          clear: this.#clear,
        });
      }

      #leave(doc = this.#view.state.doc): void {
        if (this.#file && this.#passing && !doc.length && !left.has(this.#file)) left.set(this.#file, this.#passing);
        this.#passing = undefined;
        if (!this.#file || !this.#lastPicks.length) return;
        left.set(this.#file, this.#lastPicks.map(pick => ({
          pick, question: digest(paragraphAt(doc, pick.from).text),
        })));
        this.#tellTriggers(this.#lastPicks, [], "closed", this.#note);
      }

      #return(stale: readonly Picked[]): void {
        const file = this.#file;
        if (!file) return;
        const saved = left.get(file);
        if (!stale.length && !saved) return;
        left.delete(file);
        const snapshot = this.#view.state.doc;
        if (!snapshot.length) {
          this.#passing = saved;
          return;
        }
        Promise.resolve().then(() => {
          if (!this.#alive || this.#file !== file) return;
          const { state } = this.#view;
          const back = saved && state.doc === snapshot ? saved
            .filter(({ pick, question }) => pickStands(snapshot, pick) && digest(paragraphAt(snapshot, pick.from).text) === question)
            .map(({ pick }) => pick) : [];
          const still = picksOf(state).filter(pick => stale.some(({ id }) => id === pick.id));
          if (!still.length && !back.length) return;
          this.#view.dispatch({
            effects: [dropPicks.of(still), addPicks.of(back)],
            annotations: Transaction.addToHistory.of(false),
          });
        });
      }

      readonly #refresh = (): void => {
        if (!this.#alive || !noteInfoOf(this.#view.state)) return;
        this.#effects.send(refreshWaiting.of(undefined));
      };

      readonly #clear = (): void => {
        this.#passing = undefined;
        if (!this.#alive) return;
        const had = this.#lastPicks;
        this.#lastPicks = [];
        if (had.length) {
          this.#tellTriggers(had, [], "closed", this.#note);
        }
        const current = picksOf(this.#view.state);
        if (current.length || this.decorations !== Decoration.none) {
          this.#effects.send(clearNotePicks.of(undefined));
          if (current.length) this.#effects.send(dropPicks.of(current));
        }
      };

      #tellTriggers(
        prev: readonly Picked[],
        next: readonly Picked[],
        why: PicksChangeReason,
        note: string,
        renamed = false,
      ): void {
        for (const trigger of runtime.triggers()) {
          if (!trigger.onPicks) continue;
          const before = prev.filter(p => p.trigger === trigger.id);
          const after = next.filter(p => p.trigger === trigger.id);
          if ((renamed && after.length) || !picksEqual(before, after)) {
            runtime.calls.run(trigger.id, "onPicks", () => trigger.onPicks?.({
              where: "note",
              note,
              pane: this.#pane,
              picks: after,
              why,
              refresh: this.#refresh,
            }));
          }
        }
      }

      update(update: ViewUpdate): void {
        const info = noteInfoOf(update.state);
        if (!info) {
          this.decorations = Decoration.none;
          return;
        }
        if (info.file !== this.#file) {
          this.#leave(update.startState.doc);
          this.#file = info.file;
          this.#note = info.note;
          this.#lastPicks = [];
          this.decorations = Decoration.none;
          this.#return(picksOf(update.state));
          return;
        }
        if (update.docChanged) this.#passing = undefined;
        const renamed = info.note !== this.#note;
        this.#note = info.note;
        const forced = update.transactions.some(tr =>
          tr.effects.some(effect => effect.is(refreshWaiting) || effect.is(clearNotePicks)),
        );
        const nextPicks = picksOf(update.state);
        if (!forced && !nextPicks.length && !this.#lastPicks.length) {
          return;
        }
        const changed = renamed || !picksEqual(this.#lastPicks, nextPicks);
        if (changed) {
          const prev = this.#lastPicks;
          this.#lastPicks = nextPicks;
          const why = picksChangeReason(update.transactions);
          this.#tellTriggers(prev, nextPicks, why, this.#note, renamed);
        }
        if (forced || changed || update.docChanged) {
          this.decorations = buildDecorations(update.view, this.#note, this.#pane, this.#refresh);
        }
      }

      destroy(): void {
        this.#alive = false;
        this.#effects.drop();
        liveViews.delete(this.#view);
        paneRefreshes.delete(this.#view);
        this.#unregister();
        this.#leave();
        this.#lastPicks = [];
      }
    },
    {
      decorations: value => value.decorations,
    },
  );

  const runModEnter = (event: KeyboardEvent, view: EditorView): boolean => {
    if (event.defaultPrevented || !runtime.isActive()) return false;
    if (!isModEnter(event) || event.target !== view.contentDOM) return false;
    if (isComposingKey(event, view) || runtime.isSuggestOpen() || isVimNormalMode(view)) return false;
    const info = noteInfoOf(view.state);
    if (!info) return false;
    const allPicks = picksOf(view.state);
    if (!allPicks.length) return false;
    const head = view.state.selection.main.head;
    const paragraph = paragraphAt(view.state.doc, head);
    const pane = paneIdOf(view);
    const text = (): string => view.state.doc.toString();
    const byTrigger = new Map<Trigger, Picked[]>();
    for (const pick of allPicks) {
      if (pick.from < paragraph.from || pick.to > paragraph.to) continue;
      const trigger = findTrigger(pick.trigger);
      if (!trigger?.waiting || !trigger.act) continue;
      const action = runtime.calls.run(trigger.id, "waiting", () => trigger.waiting?.({ note: info.note, pane, pick, paragraph, text }));
      if (!action) continue;
      const list = byTrigger.get(trigger) ?? [];
      list.push(pick);
      byTrigger.set(trigger, list);
    }
    if (!byTrigger.size) return false;
    event.preventDefault();
    event.stopPropagation();
    const rect = rectFromCoords(view.coordsAtPos(head));
    const refresh = paneRefreshes.get(view) ?? (() => {
      if (!noteInfoOf(view.state)) return;
      view.dispatch({ effects: refreshWaiting.of(undefined) });
    });
    for (const [trigger, waitingPicks] of byTrigger) {
      runtime.calls.run(trigger.id, "act", () => trigger.act?.({
        note: info.note,
        pane,
        paragraph,
        picks: waitingPicks,
        how: "key",
        at: head,
        text,
        event,
        ...(rect ? { rect } : {}),
        refresh,
      }));
    }
    return true;
  };

  const keyHandler = Prec.high(
    EditorView.domEventHandlers({
      keydown(event, view) {
        return runModEnter(event, view);
      },
    }),
  );

  const handleModEnter = (event: KeyboardEvent): boolean => {
    if (event.defaultPrevented || !runtime.isActive() || !isModEnter(event)) return false;
    for (const view of liveViews) {
      if (event.target === view.contentDOM) return runModEnter(event, view);
    }
    return false;
  };

  return {
    extension: [picked, plugin, keyHandler],
    handleModEnter,
  };
}
