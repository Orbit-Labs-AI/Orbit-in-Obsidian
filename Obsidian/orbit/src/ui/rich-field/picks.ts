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

const isDelimitedPick = (text: string): boolean =>
  (text.startsWith("[") && text.endsWith(")"))
  || (text.startsWith("[[") && text.endsWith("]]"))
  || (text.startsWith("@{") && text.endsWith("}"));

export const pickStands = (doc: Text, { from, to, text }: Picked): boolean => {
  if (from < 0 || from >= to || to > doc.length || doc.sliceString(from, to) !== text) return false;
  if (isDelimitedPick(text)) return true;
  return (
    (from === 0 || !BEFORE_PICK.test(doc.sliceString(from - 1, from)))
    && !LONGER_NAME.test(doc.sliceString(to, to + 1))
  );
};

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
  if (tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop")) return tr.changes;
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

const after = (picks: readonly Picked[], tr: Transaction): readonly Picked[] =>
  tr.docChanged && picks.length ? moved(picks, changed(tr)).filter(pick => pickStands(tr.newDoc, pick)) : picks;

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

const field = StateField.define<readonly Picked[]>({
  create: () => [],
  update(picks, tr) {
    let next = after(picks, tr);
    for (const effect of tr.effects) {
      if (effect.is(addPicks)) {
        next = [
          ...next.filter(({ id }) => !effect.value.some(pick => pick.id === id)),
          ...effect.value.filter(pick => pickStands(tr.newDoc, pick)),
        ];
      } else if (effect.is(dropPicks)) {
        next = next.filter(({ id }) => !effect.value.some(pick => pick.id === id));
      }
    }
    return next.length || picks.length ? next : picks;
  },
  provide: stateField =>
    EditorView.decorations.compute([stateField], state =>
      buildPickChipDecorations(state.field(stateField), state.doc.length),
    ),
});

export const picked: Extension = [
  field,
  invertedEffects.of(tr => {
    const before = tr.startState.field(field, false) ?? [];
    const kept = after(before, tr);
    const lost = before.filter(({ id }) => !kept.some(pick => pick.id === id));
    return lost.length ? [addPicks.of(lost)] : [];
  }),
];

export const picksOf = (state: EditorState): readonly Picked[] => state.field(field, false) ?? [];
