import { invertedEffects } from "@codemirror/commands";
import {
  ChangeSet,
  StateEffect,
  StateField,
  type ChangeDesc,
  type EditorState,
  type Extension,
  type Range,
  type Text,
  type Transaction,
} from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";
import { byOrbit } from "./core.ts";
import type { Picked, PicksChangeReason } from "./types.ts";

const LONGER_NAME = /^[A-Za-z0-9_-]/;
const BEFORE_PICK = /[A-Za-z0-9_@/\\.+-]/;

export interface PickState {
  readonly picks: readonly Picked[];
  readonly lapsed: readonly Picked[];
}

export const EMPTY_PICKS: PickState = { picks: [], lapsed: [] };

export const pickIntact = (doc: Text, { from, to, text }: Picked): boolean =>
  from >= 0
  && from < to
  && to <= doc.length
  && doc.sliceString(from, to) === text;

export const pickStands = (doc: Text, pick: Picked): boolean =>
  pickIntact(doc, pick)
  && (pick.from === 0 || !BEFORE_PICK.test(doc.sliceString(pick.from - 1, pick.from)))
  && !LONGER_NAME.test(doc.sliceString(pick.to, pick.to + 1));

export function partitionPicks(doc: Text, all: readonly Picked[]): PickState {
  if (!all.length) return EMPTY_PICKS;
  const picks: Picked[] = [];
  const lapsed: Picked[] = [];
  for (const pick of all) {
    if (!pickIntact(doc, pick)) continue;
    if (pickStands(doc, pick)) picks.push(pick);
    else lapsed.push(pick);
  }
  return picks.length || lapsed.length ? { picks, lapsed } : EMPTY_PICKS;
}

const isPasteOrDrop = (tr: Transaction): boolean =>
  tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop") || tr.isUserEvent("move.drop");

function pasteRetired(picks: readonly Picked[], tr: Transaction): readonly Picked[] {
  if (!isPasteOrDrop(tr) || !tr.docChanged || !picks.length) return [];
  const replaced: { from: number; to: number }[] = [];
  tr.changes.iterChanges((fromA, toA) => {
    if (fromA < toA) replaced.push({ from: fromA, to: toA });
  });
  if (!replaced.length) return [];
  return picks.filter(pick => replaced.some(span => span.from < pick.to && span.to > pick.from));
}

export function picksChangeReason(transactions: readonly Transaction[]): PicksChangeReason {
  if (transactions.some(tr => tr.isUserEvent("input.complete") && tr.effects.some(effect => effect.is(addPicks)))) {
    return "picked";
  }
  if (
    transactions.some(
      tr => tr.isUserEvent("undo") || tr.isUserEvent("redo") || tr.annotation(byOrbit) === "draft",
    )
  ) {
    return "restored";
  }
  return "edited";
}

export function picksEqual(a: readonly Picked[], b: readonly Picked[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i]!;
    const right = b[i]!;
    if (
      left.id !== right.id
      || left.trigger !== right.trigger
      || left.value !== right.value
      || left.text !== right.text
      || left.from !== right.from
      || left.to !== right.to
    ) {
      return false;
    }
  }
  return true;
}

const moved = (picks: readonly Picked[], changes: ChangeDesc): readonly Picked[] =>
  picks
    .map(pick => ({ ...pick, from: changes.mapPos(pick.from, 1), to: changes.mapPos(pick.to, -1) }))
    .filter(({ from, to }) => from < to);

function changed(tr: Transaction): ChangeDesc {
  if (isPasteOrDrop(tr)) return tr.changes;
  const parts: { from: number; to: number; insert: string }[] = [];
  const { doc } = tr.startState;
  tr.changes.iterChanges((from, to, _from, _to, inserted) => {
    const old = doc.sliceString(from, to);
    const now = inserted.toString();
    let head = 0;
    let tail = 0;
    while (head < old.length && old[head] === now[head]) head++;
    while (
      tail < old.length - head
      && tail < now.length - head
      && old[old.length - 1 - tail] === now[now.length - 1 - tail]
    ) {
      tail++;
    }
    parts.push({ from: from + head, to: to - tail, insert: now.slice(head, now.length - tail) });
  });
  return ChangeSet.of(parts, doc.length);
}

function after(all: readonly Picked[], tr: Transaction): readonly Picked[] {
  if (!tr.docChanged || !all.length) return all;
  const retired = pasteRetired(all, tr);
  const surviving = retired.length ? all.filter(pick => !retired.includes(pick)) : all;
  if (!surviving.length) return [];
  return moved(surviving, changed(tr)).filter(pick => pickIntact(tr.newDoc, pick));
}

export const addPicks = StateEffect.define<readonly Picked[]>({ map: moved });
export const dropPicks = StateEffect.define<readonly Picked[]>();

export const repicked = (transactions: readonly Transaction[]): boolean =>
  transactions.some(tr => tr.effects.some(effect => effect.is(addPicks) || effect.is(dropPicks)));

export function buildPickChipDecorations(picks: readonly Picked[], docLength: number): DecorationSet {
  if (!picks.length) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  for (const pick of picks) {
    if (pick.from < 0 || pick.from >= pick.to || pick.to > docLength) continue;
    ranges.push(
      Decoration.mark({
        class: "orbit-pick-chip",
        attributes: {
          "data-orbit-pick-id": pick.id,
          "data-orbit-pick-trigger": pick.trigger,
        },
      }).range(pick.from, pick.to),
    );
  }
  return ranges.length ? Decoration.set(ranges, true) : Decoration.none;
}

const allOf = (state: PickState): readonly Picked[] =>
  state.lapsed.length ? [...state.picks, ...state.lapsed] : state.picks;

function updatePicks(current: PickState, tr: Transaction): PickState {
  const hasPickEffects = tr.effects.some(effect => effect.is(addPicks) || effect.is(dropPicks));
  if (!tr.docChanged && !hasPickEffects) return current;
  let next = after(allOf(current), tr);
  for (const effect of tr.effects) {
    if (effect.is(addPicks)) {
      const added = effect.value.filter(pick => pickIntact(tr.newDoc, pick));
      const addedIds = new Set(effect.value.map(pick => pick.id));
      next = [...next.filter(({ id }) => !addedIds.has(id)), ...added];
    } else if (effect.is(dropPicks)) {
      const droppedIds = new Set(effect.value.map(pick => pick.id));
      next = next.filter(({ id }) => !droppedIds.has(id));
    }
  }
  const partitioned = partitionPicks(tr.newDoc, next);
  return partitioned.picks.length || partitioned.lapsed.length ? partitioned : EMPTY_PICKS;
}

const field = StateField.define<PickState>({
  create: () => EMPTY_PICKS,
  update: updatePicks,
  provide: stateField =>
    EditorView.decorations.compute([stateField], state =>
      buildPickChipDecorations(state.field(stateField).picks, state.doc.length),
    ),
});

export function retiredPicks(tr: Transaction): readonly StateEffect<readonly Picked[]>[] {
  const before = allOf(tr.startState.field(field, false) ?? EMPTY_PICKS);
  const retired = pasteRetired(before, tr);
  return retired.length ? [dropPicks.of(retired)] : [];
}

export const picked: Extension = [
  field,
  invertedEffects.of(tr => {
    const beforeState = tr.startState.field(field, false) ?? EMPTY_PICKS;
    const before = allOf(beforeState);
    const now = allOf(updatePicks(beforeState, tr));
    const nowById = new Map(now.map(pick => [pick.id, pick]));
    const beforeIds = new Set(before.map(pick => pick.id));
    const restore = before.filter(pick => {
      const current = nowById.get(pick.id);
      return (
        !current
        || current.value !== pick.value
        || current.text !== pick.text
        || current.trigger !== pick.trigger
      );
    });
    const remove = now.filter(pick => !beforeIds.has(pick.id));
    const effects: StateEffect<readonly Picked[]>[] = [];
    if (restore.length) effects.push(addPicks.of(restore));
    if (remove.length) effects.push(dropPicks.of(remove));
    return effects;
  }),
];

export const picksOf = (state: EditorState): readonly Picked[] =>
  state.field(field, false)?.picks ?? EMPTY_PICKS.picks;

export const lapsedOf = (state: EditorState): readonly Picked[] =>
  state.field(field, false)?.lapsed ?? EMPTY_PICKS.lapsed;
