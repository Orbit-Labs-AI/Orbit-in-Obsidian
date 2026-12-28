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

interface InternalPickState extends PickState {
  readonly forced: ReadonlySet<string>;
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export const EMPTY_PICKS: PickState = { picks: [], lapsed: [] };
const EMPTY_STATE: InternalPickState = { picks: [], lapsed: [], forced: EMPTY_SET };

const isWholeLink = (text: string): boolean =>
  (text.startsWith("[") && text.endsWith(")"))
  || (text.startsWith("[[") && text.endsWith("]]"));

function oddBackslashesBefore(doc: Text, pos: number): boolean {
  let count = 0;
  let at = pos;
  while (at > 0 && doc.sliceString(at - 1, at) === "\\") {
    count++;
    at--;
  }
  return (count & 1) === 1;
}

export const pickIntact = (doc: Text, { from, to, text }: Picked): boolean =>
  from >= 0
  && from < to
  && to <= doc.length
  && doc.sliceString(from, to) === text;

export const pickStands = (doc: Text, pick: Picked): boolean => {
  if (!pickIntact(doc, pick)) return false;
  if (isWholeLink(pick.text)) {
    if (pick.from === 0) return true;
    const prev = doc.sliceString(pick.from - 1, pick.from);
    if (prev === "\\") return !oddBackslashesBefore(doc, pick.from);
    if (prev === "!") return oddBackslashesBefore(doc, pick.from - 1);
    return true;
  }
  return (
    (pick.from === 0 || !BEFORE_PICK.test(doc.sliceString(pick.from - 1, pick.from)))
    && !LONGER_NAME.test(doc.sliceString(pick.to, pick.to + 1))
  );
};

export function partitionPicks(
  doc: Text,
  all: readonly Picked[],
  forced?: ReadonlySet<string>,
): PickState {
  if (!all.length) return EMPTY_PICKS;
  const picks: Picked[] = [];
  const lapsed: Picked[] = [];
  for (const pick of all) {
    if (!pickIntact(doc, pick)) continue;
    if (!forced?.has(pick.id) && pickStands(doc, pick)) picks.push(pick);
    else lapsed.push(pick);
  }
  return picks.length || lapsed.length ? { picks, lapsed } : EMPTY_PICKS;
}

const isPasteOrDrop = (tr: Transaction): boolean =>
  tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop");

const isMoveDrop = (tr: Transaction): boolean => tr.isUserEvent("move.drop");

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
  if (isPasteOrDrop(tr) || isMoveDrop(tr)) return tr.changes;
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

function findInserted(tr: Transaction, needle: string, occupied: readonly Picked[]): number[] {
  const at: number[] = [];
  if (!needle.length) return at;
  tr.changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
    if (!inserted.length) return;
    const text = inserted.toString();
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
      const pos = fromB + i;
      const end = pos + needle.length;
      if (!occupied.some(other => other.from < end && other.to > pos)) at.push(pos);
    }
  });
  return at;
}

function closestPosition(positions: readonly number[], target: number): number {
  let best = positions[0]!;
  let bestDist = Math.abs(best - target);
  for (let i = 1; i < positions.length; i++) {
    const pos = positions[i]!;
    const dist = Math.abs(pos - target);
    if (dist < bestDist) {
      best = pos;
      bestDist = dist;
    }
  }
  return best;
}

function after(
  current: InternalPickState,
  tr: Transaction,
): { readonly next: readonly Picked[]; readonly forced: Set<string>; readonly dragged: readonly Picked[]; readonly dragDropped: readonly Picked[] } {
  const all = allOf(current);
  if (!tr.docChanged || !all.length) {
    return { next: all, forced: new Set(current.forced), dragged: [], dragDropped: [] };
  }
  if (isPasteOrDrop(tr)) {
    const retired = pasteRetired(all, tr);
    const surviving = retired.length ? all.filter(pick => !retired.includes(pick)) : all;
    if (!surviving.length) return { next: [], forced: new Set(), dragged: [], dragDropped: [] };
    const kept = moved(surviving, tr.changes).filter(pick => pickIntact(tr.newDoc, pick));
    const alive = new Set(kept.map(pick => pick.id));
    const forced = new Set<string>();
    for (const id of current.forced) if (alive.has(id)) forced.add(id);
    return { next: kept, forced, dragged: [], dragDropped: [] };
  }
  if (isMoveDrop(tr)) {
    const deleted: { from: number; to: number; text: string }[] = [];
    const inserted: { fromB: number; text: string }[] = [];
    tr.changes.iterChanges((fromA, toA, fromB, _toB, ins) => {
      if (fromA < toA) deleted.push({ from: fromA, to: toA, text: tr.startState.doc.sliceString(fromA, toA) });
      if (ins.length) inserted.push({ fromB, text: ins.toString() });
    });
    const untouched: Picked[] = [];
    const overlapping: Picked[] = [];
    for (const pick of all) {
      if (deleted.some(span => span.from < pick.to && span.to > pick.from)) overlapping.push(pick);
      else untouched.push(pick);
    }
    const kept = moved(untouched, tr.changes).filter(pick => pickIntact(tr.newDoc, pick));
    const dragged: Picked[] = [];
    const dragDropped: Picked[] = [];
    const forced = new Set<string>();
    for (const pick of kept) if (current.forced.has(pick.id)) forced.add(pick.id);
    for (const pick of overlapping) {
      let pos = -1;
      const enclosing = deleted.find(span => span.from <= pick.from && pick.to <= span.to);
      if (enclosing) {
        const match = inserted.find(ins => ins.text === enclosing.text);
        if (match) pos = match.fromB + (pick.from - enclosing.from);
      }
      if (pos < 0) {
        const at = findInserted(tr, pick.text, kept);
        if (at.length) pos = closestPosition(at, pick.from);
      }
      if (pos >= 0) {
        const relocated: Picked = { ...pick, from: pos, to: pos + pick.text.length };
        if (pickIntact(tr.newDoc, relocated)) {
          dragged.push(relocated);
          forced.add(pick.id);
          continue;
        }
      }
      dragDropped.push(pick);
    }
    return { next: [...kept, ...dragged], forced, dragged, dragDropped };
  }

  const kept = moved(all, changed(tr)).filter(pick => pickIntact(tr.newDoc, pick));
  const forced = new Set<string>();
  if (kept.length === all.length) {
    const alive = new Set(kept.map(pick => pick.id));
    for (const id of current.forced) if (alive.has(id)) forced.add(id);
    return { next: kept, forced, dragged: [], dragDropped: [] };
  }
  const alive = new Set(kept.map(pick => pick.id));
  const lost = all.filter(pick => !alive.has(pick.id));
  const lostByText = new Map<string, number>();
  for (const pick of lost) lostByText.set(pick.text, (lostByText.get(pick.text) ?? 0) + 1);
  const found: Picked[] = [];
  for (const pick of lost) {
    const at = findInserted(tr, pick.text, kept);
    if (!at.length) continue;
    const pos = at.length === 1 ? at[0]! : closestPosition(at, pick.from);
    const relocated: Picked = { ...pick, from: pos, to: pos + pick.text.length };
    if (!pickIntact(tr.newDoc, relocated)) continue;
    found.push(relocated);
    if (at.length > 1 || (lostByText.get(pick.text) ?? 0) > 1 || current.forced.has(pick.id)) {
      forced.add(pick.id);
    }
  }
  for (const pick of kept) if (current.forced.has(pick.id)) forced.add(pick.id);
  return { next: [...kept, ...found], forced, dragged: [], dragDropped: [] };
}

export const addPicks = StateEffect.define<readonly Picked[]>({ map: moved });
export const dropPicks = StateEffect.define<readonly Picked[]>();
export const lapsePicks = StateEffect.define<readonly Picked[]>({ map: moved });
const syncPicks = StateEffect.define<readonly Picked[]>({ map: moved });
const syncLapsedPicks = StateEffect.define<readonly Picked[]>({ map: moved });

const isAnyPickEffect = (effect: StateEffect<unknown>): boolean =>
  effect.is(addPicks)
  || effect.is(dropPicks)
  || effect.is(lapsePicks)
  || effect.is(syncPicks)
  || effect.is(syncLapsedPicks);

export const repicked = (transactions: readonly Transaction[]): boolean =>
  transactions.some(tr => tr.effects.some(isAnyPickEffect));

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

function updatePicks(current: InternalPickState, tr: Transaction): InternalPickState {
  const hasPickEffects = tr.effects.some(isAnyPickEffect);
  if (!tr.docChanged && !hasPickEffects) return current;
  const movedResult = after(current, tr);
  let next = [...movedResult.next];
  const forced = new Set(movedResult.forced);
  for (const effect of tr.effects) {
    if (effect.is(addPicks)) {
      const added = effect.value.filter(pick => pickIntact(tr.newDoc, pick));
      const addedIds = new Set(effect.value.map(pick => pick.id));
      next = [...next.filter(({ id }) => !addedIds.has(id)), ...added];
      for (const id of addedIds) forced.delete(id);
    } else if (effect.is(lapsePicks)) {
      const added = effect.value.filter(pick => pickIntact(tr.newDoc, pick));
      const addedIds = new Set(effect.value.map(pick => pick.id));
      next = [...next.filter(({ id }) => !addedIds.has(id)), ...added];
      for (const pick of added) forced.add(pick.id);
    } else if (effect.is(dropPicks)) {
      const droppedIds = new Set(effect.value.map(pick => pick.id));
      next = next.filter(({ id }) => !droppedIds.has(id));
      for (const id of droppedIds) forced.delete(id);
    } else if (effect.is(syncPicks) || effect.is(syncLapsedPicks)) {
      const isForced = effect.is(syncLapsedPicks);
      const updates = new Map(effect.value.map(pick => [pick.id, pick]));
      next = next.map(existing => {
        const updated = updates.get(existing.id);
        if (!updated) return existing;
        if (isForced) forced.add(existing.id);
        else forced.delete(existing.id);
        return { ...existing, value: updated.value, text: updated.text, trigger: updated.trigger };
      });
    }
  }
  const partitioned = partitionPicks(tr.newDoc, next, forced);
  if (!partitioned.picks.length && !partitioned.lapsed.length) return EMPTY_STATE;
  const alive = new Set([...partitioned.picks, ...partitioned.lapsed].map(pick => pick.id));
  const keptForced = new Set<string>();
  for (const id of forced) if (alive.has(id)) keptForced.add(id);
  return {
    picks: partitioned.picks,
    lapsed: partitioned.lapsed,
    forced: keptForced.size ? keptForced : EMPTY_SET,
  };
}

const field = StateField.define<InternalPickState>({
  create: () => EMPTY_STATE,
  update: updatePicks,
  provide: stateField =>
    EditorView.decorations.compute([stateField], state =>
      buildPickChipDecorations(state.field(stateField).picks, state.doc.length),
    ),
});

export function retiredPicks(tr: Transaction): readonly StateEffect<readonly Picked[]>[] {
  const beforeState = tr.startState.field(field, false) ?? EMPTY_STATE;
  const effects: StateEffect<readonly Picked[]>[] = [];
  for (const effect of tr.effects) {
    if (effect.is(lapsePicks) || effect.is(syncPicks) || effect.is(syncLapsedPicks)) {
      effects.push(effect);
    }
  }
  if (isPasteOrDrop(tr)) {
    const retired = pasteRetired(allOf(beforeState), tr);
    if (retired.length) effects.push(dropPicks.of(retired));
  } else if (isMoveDrop(tr)) {
    const movedResult = after(beforeState, tr);
    if (movedResult.dragged.length) effects.push(lapsePicks.of(movedResult.dragged));
    if (movedResult.dragDropped.length) effects.push(dropPicks.of(movedResult.dragDropped));
  }
  return effects;
}

export const picked: Extension = [
  field,
  invertedEffects.of(tr => {
    const beforeState = tr.startState.field(field, false) ?? EMPTY_STATE;
    const before = allOf(beforeState);
    const nextState = updatePicks(beforeState, tr);
    const now = allOf(nextState);
    const nowById = new Map(now.map(pick => [pick.id, pick]));
    const beforeIds = new Set(before.map(pick => pick.id));
    const restoreActive: Picked[] = [];
    const restoreLapsed: Picked[] = [];
    const syncActive: Picked[] = [];
    const syncLapsed: Picked[] = [];
    for (const pick of before) {
      const current = nowById.get(pick.id);
      if (!current) {
        if (!tr.docChanged) continue;
        if (beforeState.forced.has(pick.id)) restoreLapsed.push(pick);
        else restoreActive.push(pick);
        continue;
      }
      if (
        current.value !== pick.value
        || current.text !== pick.text
        || current.trigger !== pick.trigger
        || beforeState.forced.has(pick.id) !== nextState.forced.has(pick.id)
      ) {
        if (beforeState.forced.has(pick.id)) syncLapsed.push(pick);
        else syncActive.push(pick);
      }
    }
    const remove = now.filter(pick => !beforeIds.has(pick.id));
    const effects: StateEffect<readonly Picked[]>[] = [];
    if (restoreActive.length) effects.push(addPicks.of(restoreActive));
    if (restoreLapsed.length) effects.push(lapsePicks.of(restoreLapsed));
    if (syncActive.length) effects.push(syncPicks.of(syncActive));
    if (syncLapsed.length) effects.push(syncLapsedPicks.of(syncLapsed));
    if (remove.length) effects.push(dropPicks.of(remove));
    return effects;
  }),
];

export const picksOf = (state: EditorState): readonly Picked[] =>
  state.field(field, false)?.picks ?? EMPTY_PICKS.picks;

export const lapsedOf = (state: EditorState): readonly Picked[] =>
  state.field(field, false)?.lapsed ?? EMPTY_PICKS.lapsed;

export const forcedOf = (state: EditorState): ReadonlySet<string> =>
  state.field(field, false)?.forced ?? EMPTY_SET;
