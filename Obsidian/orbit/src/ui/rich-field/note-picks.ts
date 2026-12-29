import { Prec, StateEffect, Transaction, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { NotePaneId, NotePickAction, NoteParagraph, PicksChangeReason } from "../../contracts/editor.ts";
import type { Life } from "../life.ts";
import { isComposingKey } from "./core.ts";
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
  readonly #pick: Picked;
  readonly #trigger: Trigger;
  readonly #action: NotePickAction;
  readonly #note: string;
  readonly #pane: NotePaneId;
  readonly #refresh: () => void;
  #life: Life | undefined;

  constructor(
    pick: Picked,
    trigger: Trigger,
    action: NotePickAction,
    note: string,
    pane: NotePaneId,
    refresh: () => void,
  ) {
    super();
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
      const livePick = picksOf(view.state).find(p => p.id === this.#pick.id) ?? this.#pick;
      const paragraph = paragraphAt(view.state.doc, livePick.from);
      void this.#trigger.act?.({
        note: this.#note,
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
      });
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
  const left = new Map<string, readonly Picked[]>();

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
    for (const pick of sorted) {
      const trigger = findTrigger(pick.trigger);
      if (!trigger?.waiting) continue;
      const paragraph = paragraphFor(pick.from);
      const action = trigger.waiting({ note, pane, pick, paragraph, text: () => view.state.doc.toString() });
      if (!action) continue;
      ranges.push(
        Decoration.widget({
          side: 1,
          widget: new PickActionWidget(pick, trigger, action, note, pane, refresh),
        }).range(pick.to),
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
      #note = "";
      #lastPicks: readonly Picked[] = [];
      #updating = false;
      #refreshPending = false;
      #alive = true;

      constructor(view: EditorView) {
        this.#view = view;
        this.#pane = paneIdOf(view);
        const info = noteInfoOf(view.state);
        if (info) {
          this.#note = info.note;
          this.#lastPicks = picksOf(view.state);
          this.#updating = true;
          try {
            this.decorations = buildDecorations(view, this.#note, this.#pane, this.#refresh);
          } finally {
            this.#updating = false;
          }
        }
        if (info) this.#return([]);
        liveViews.add(view);
        paneRefreshes.set(view, this.#refresh);
        this.#unregister = runtime.registerPane({
          refresh: this.#refresh,
          clear: this.#clear,
        });
      }

      #leave(note: string, had: readonly Picked[]): void {
        if (!had.length) return;
        left.set(note, had);
        this.#tellTriggers(had, [], "closed", note);
      }

      #return(stale: readonly Picked[]): void {
        const note = this.#note;
        if (!stale.length && !left.has(note)) return;
        Promise.resolve().then(() => {
          if (!this.#alive || this.#note !== note) return;
          const { state } = this.#view;
          const back = (left.get(note) ?? []).filter(pick => pickStands(state.doc, pick));
          if (back.length) left.delete(note);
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
        if (this.#updating) {
          if (this.#refreshPending) return;
          this.#refreshPending = true;
          Promise.resolve().then(() => {
            this.#refreshPending = false;
            if (!this.#alive || !noteInfoOf(this.#view.state)) return;
            this.#view.dispatch({ effects: refreshWaiting.of(undefined) });
          });
          return;
        }
        this.#view.dispatch({ effects: refreshWaiting.of(undefined) });
      };

      readonly #clear = (): void => {
        if (!this.#alive) return;
        const had = this.#lastPicks;
        this.#lastPicks = [];
        if (had.length) {
          this.#tellTriggers(had, [], "closed", this.#note);
        }
        const current = picksOf(this.#view.state);
        if (current.length || this.decorations !== Decoration.none) {
          this.#view.dispatch({
            effects: [
              clearNotePicks.of(undefined),
              ...(current.length ? [dropPicks.of(current)] : []),
            ],
          });
        }
      };

      #tellTriggers(
        prev: readonly Picked[],
        next: readonly Picked[],
        why: PicksChangeReason,
        note: string,
      ): void {
        for (const trigger of runtime.triggers()) {
          if (!trigger.onPicks) continue;
          const before = prev.filter(p => p.trigger === trigger.id);
          const after = next.filter(p => p.trigger === trigger.id);
          if (why === "closed" ? before.length > 0 : !picksEqual(before, after)) {
            trigger.onPicks({
              where: "note",
              note,
              pane: this.#pane,
              picks: after,
              why,
              refresh: this.#refresh,
            });
          }
        }
      }

      update(update: ViewUpdate): void {
        this.#updating = true;
        try {
          const info = noteInfoOf(update.state);
          if (!info) {
            this.decorations = Decoration.none;
            return;
          }
          if (info.note !== this.#note) {
            const prevNote = this.#note;
            const had = this.#lastPicks;
            this.#note = info.note;
            this.#lastPicks = [];
            this.#leave(prevNote, had);
            this.decorations = Decoration.none;
            this.#return(picksOf(update.state));
            return;
          }
          if (update.docChanged) this.#return([]);
          const forced = update.transactions.some(tr =>
            tr.effects.some(effect => effect.is(refreshWaiting) || effect.is(clearNotePicks)),
          );
          const nextPicks = picksOf(update.state);
          if (!forced && !nextPicks.length && !this.#lastPicks.length) {
            return;
          }
          const changed = !picksEqual(this.#lastPicks, nextPicks);
          if (changed) {
            const prev = this.#lastPicks;
            this.#lastPicks = nextPicks;
            const why = picksChangeReason(update.transactions);
            this.#tellTriggers(prev, nextPicks, why, this.#note);
          }
          if (forced || changed || update.docChanged) {
            this.decorations = buildDecorations(update.view, this.#note, this.#pane, this.#refresh);
          }
        } finally {
          this.#updating = false;
        }
      }

      destroy(): void {
        this.#alive = false;
        liveViews.delete(this.#view);
        paneRefreshes.delete(this.#view);
        this.#unregister();
        this.#leave(this.#note, this.#lastPicks);
        this.#lastPicks = [];
      }
    },
    {
      decorations: value => value.decorations,
    },
  );

  const runModEnter = (event: KeyboardEvent, view: EditorView): boolean => {
    if (event.defaultPrevented || !runtime.isActive()) return false;
    if (!isModEnter(event)) return false;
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
      const action = trigger.waiting({ note: info.note, pane, pick, paragraph, text });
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
      void trigger.act?.({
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
      });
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
    const target = event.target as Node | null;
    if (target) {
      for (const view of liveViews) {
        if (view.dom.contains(target)) return runModEnter(event, view);
      }
    }
    const targetDoc = target?.ownerDocument ?? null;
    for (const view of liveViews) {
      const doc = view.dom.ownerDocument;
      if (targetDoc && doc && doc !== targetDoc) continue;
      const activeEl = doc?.activeElement as Node | null;
      if (view.hasFocus || (activeEl && view.dom.contains(activeEl))) {
        return runModEnter(event, view);
      }
    }
    return false;
  };

  return {
    extension: [picked, plugin, keyHandler],
    handleModEnter,
  };
}
