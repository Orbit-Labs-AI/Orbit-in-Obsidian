import { anchorModule, getPassage, moveAnchor, passages, quoteOf, type AnchorKey, type Evidence, type PassageNow, type PassageRow, type Shown, type Span } from "../../../contracts/anchor.ts";
import { commentModule } from "../../../contracts/comment.ts";
import type { FileKey } from "../../../contracts/document.ts";
import { resolveConflict, type Key, type Name } from "../../../kernel/index.ts";
import { ActionRow, asWritten, Button, derived, Diff, fill, h, sentence, state, Time, wordRanges, type Child, type ThreadPassage, type Words } from "../../../ui/index.ts";
import { drawnQuote } from "../window/standing.ts";
import { words as shared } from "../window/words.ts";
import type { CommentEnv } from "./ground.ts";

const both = ({ zh, en }: Name): Words => [zh, en], said = anchorModule.labels;
const words = {
  then: both(commentModule.labels.then), now: both(commentModule.labels.now), looking: both(said.looking), noHistory: both(said["no-history"]), last: both(said.last),
  chosen: both(said.chosen), original: both(said.original), back: both(said.back), take: both(said["this-one"]),
  same: ["改动不在这处原文的附近。", "What changed is not near this passage."], middle: ["改动在中间，评论时只保存了开头和结尾。", "What changed lies in the middle; only the beginning and the end were kept."],
  lastThere: ["最后一次还在时", "When it was last there"], onItsWay: ["较早的版本还没到这台设备。", "Earlier versions of the note aren’t on this device yet."], unreadable: ["较早的版本读不出来。", "Earlier versions of the note can’t be read."],
  took: ["{person}，{time}", "{person}, {time}"], under: ["在“{heading}”下", "Below “{heading}”"],
} as const satisfies Record<string, Words>;

/** The paragraph around a passage, or as much of it as is known. */
export interface Excerpt {
  readonly text: string;
  /** More of the paragraph stood before or after it. */
  readonly cut: readonly [start: boolean, end: boolean];
}
/** So much is kept on each side of a passage when somebody points at it. */
const BESIDE = 200, BREAK = /\n[ \t]*\n/;
function within(before: string, words: string, after: string, more: readonly [boolean, boolean]): Excerpt {
  const lead = before.split(BREAK), tail = after.split(BREAK);
  return { text: (lead.at(-1)! + words + tail[0]!).replace(/^\n+|\n+$/g, ""), cut: [lead.length === 1 && more[0], tail.length === 1 && more[1]] };
}
export const thenAround = (read: Evidence): Excerpt =>
  within(read.before, quoteOf(read), read.after, [read.before.length >= BESIDE - 1, read.after.length >= BESIDE - 1]);
/** Of a long passage only the beginning and the end are kept. What stands there now is cut the same way, or its middle would look new. */
const cutAs = ({ words, end }: Evidence, text: string): string =>
  end && text.length > words.length + end.length ? quoteOf({ words: text.slice(0, words.length), end: text.slice(-end.length) }) : text;
export const nowAround = (text: string, { from, to }: Span, read: Evidence): Excerpt =>
  within(text.slice(Math.max(0, from - BESIDE), from), cutAs(read, text.slice(from, to)), text.slice(to, to + BESIDE), [from > BESIDE, to + BESIDE < text.length]);

/** Both beside each other. Where one was cut they begin and end with what they share, so that the cut itself doesn't look like a change. */
export function sideBySide(then: Excerpt, now: Excerpt): { readonly before: string; readonly after: string } {
  const { removed, added } = wordRanges(then.text, now.text), start = then.cut[0] || now.cut[0], end = then.cut[1] || now.cut[1];
  const kept = (text: string, changes: readonly (readonly [number, number])[]) => {
    const first = changes[0], last = changes.at(-1), from = start && first?.[0] === 0 ? first[1] : 0, to = end && last?.[1] === text.length ? last[0] : text.length;
    const rest = from < to ? text.slice(from, to) : text;
    return (start ? "…" : "") + rest.trim() + (end ? "…" : "");
  };
  return { before: kept(then.text, removed), after: kept(now.text, added) };
}

export type Unfold = NonNullable<ThreadPassage["unfold"]>;
export interface Stories {
  /** What is said of a passage beyond its state, such as who chose it anew. */
  says(anchor: AnchorKey): Words | null;
  /** What can be read about it: then and now, the places or choices that are possible, when it was last there. */
  unfold(anchor: AnchorKey, shown: Shown | undefined, canChoose: boolean): Unfold | undefined;
  /** Lets every open story go when the thread is left or another one is shown. */
  close(): void;
}

export interface StoriesNeed {
  readonly env: CommentEnv;
  row(anchor: AnchorKey): PassageRow | undefined;
  shownOf(anchor: AnchorKey): Shown | undefined;
}

export function storiesOf({ env, row, shownOf }: StoriesNeed): Stories {
  const { around, stay, life, host, on, whoOf, attempt } = env;
  const opened = state<ReadonlyMap<AnchorKey, string>>(new Map()), compared = state<ReadonlyMap<AnchorKey, { readonly fold: string; readonly basis: string; readonly before: string; readonly after: string }>>(new Map());
  const evidence = (anchor: AnchorKey): Evidence | null => { const one = row(anchor); return one?.chosen ?? one?.read ?? null; };
  const differs = ({ now }: Shown) => now.is === "rewritten" || now.is === "here" && (now.words === "changed" || now.around === "changed");
  const story = (anchor: AnchorKey, shown: Shown | undefined): string => {
    const kinds: string[] = [];
    if (shown && differs(shown)) kinds.push("differs");
    if (shown?.now.is === "unsure") kinds.push(`unsure:${shown.now.why}:${shown.choices.length > 1 ? "rivals" : "alike"}`);
    if (shown?.now.is === "gone") kinds.push("gone");
    const one = row(anchor), chosen = one?.chosen;
    if (chosen && one?.read && !(shown && shown.choices.length > 1)) kinds.push(`anew:${chosen.version}:${chosen.span?.from ?? ""}:${chosen.span?.to ?? ""}`);
    return kinds.join(" ");
  };
  const basisOf = (shown: Shown): string => shown.now.is === "rewritten" ? `rewritten:${shown.now.version}:${shown.now.text}`
    : shown.now.is === "here" ? `here:${shown.now.version}:${shown.version}:${shown.span?.from ?? ""}:${shown.span?.to ?? ""}:${shown.now.words}:${shown.now.around}` : "";
  const unfolded = derived(() => [...opened.value].flatMap(([anchor, fold]) => {
    const shown = shownOf(anchor);
    return story(anchor, shown) === fold ? [{ anchor, shown, fold }] : [];
  }));
  const asked = derived(() => unfolded.value.flatMap(({ anchor, shown, fold }) => {
    const read = evidence(anchor);
    return shown && read && differs(shown) ? [{ anchor, shown, read, fold, basis: basisOf(shown) }] : [];
  }));
  life.effect(() => {
    const note = on.value, wanted = asked.value;
    if (!note || !wanted.length) return;
    let over = false;
    void around.snapshot(note as FileKey).then(seen => {
      if (over || !seen) return;
      compared.value = new Map([...compared.peek(), ...wanted.flatMap(({ anchor, shown, read, fold, basis }) => {
        const now = shown.now.is === "rewritten" ? { text: cutAs(read, shown.now.text), cut: [false, false] as const } : shown.span && seen.version === shown.version ? nowAround(seen.text, shown.span, read) : null;
        return now ? [[anchor, { fold, basis, ...sideBySide(thenAround(read), now) }] as const] : [];
      })]);
    }, error => host.report(error));
    return () => { over = true; };
  });

  /** When it was last there takes a search through the versions of the note; it begins when somebody looks. */
  const told = state<ReadonlyMap<AnchorKey, PassageNow>>(new Map());
  const lost = derived(() => unfolded.value.flatMap(({ anchor, shown }) => shown?.now.is === "gone" ? [anchor] : []).sort().join(" "));
  life.effect(() => {
    const all = lost.value.split(" ").filter(Boolean) as AnchorKey[];
    return all.length ? stay.answer(getPassage, { anchors: all }, ({ passages: found }) => { told.value = new Map(found.map(({ anchor, now }) => [anchor, now])); }, error => {
      told.value = new Map(all.map(anchor => [anchor, { is: "gone", version: "", history: "unreadable" }]));
      host.report(error);
    }) : undefined;
  });

  /** An open story ends when there is nothing left to tell of the passage. An answer that a later one supersedes, as the one in the middle of an edit that says the passage is lost, keeps the story open. */
  life.effect(() => {
    const stale = [...opened.value].filter(([anchor]) => {
      const shown = shownOf(anchor);
      return shown !== undefined && shown.standing.is !== "looking" && !story(anchor, shown);
    }).map(([anchor]) => anchor);
    if (!stale.length) return;
    const drop = new Set(stale);
    opened.value = new Map([...opened.peek()].filter(([anchor]) => !drop.has(anchor)));
    compared.value = new Map([...compared.peek()].filter(([anchor]) => !drop.has(anchor)));
    told.value = new Map([...told.peek()].filter(([anchor]) => !drop.has(anchor)));
  });

  const point = (anchor: AnchorKey, to: { readonly span: Span; readonly version: string } | null) => attempt(() => {
    const file = on.peek() as FileKey;
    return stay.call(moveAnchor, { anchor, to: to && { at: file, since: to.version, span: to.span } });
  });
  const quoted = (text: string) => fill(shared.passage, { words: drawnQuote(text) });
  const reading = (text: string) => sentence(shared.passage, { words: asWritten(drawnQuote(text)) }, "side");
  /** A possible place: its words lead there, and one press says that it is the one. */
  const possible = (key: string, text: string, beside: Child, onTake: (() => unknown) | null, onShow?: () => unknown): Child =>
    h(ActionRow, { key, label: quoted(text), ...onTake && { end: h(Button, { label: words.take, onPress: onTake }) } },
      onShow ? h(Button, { label: quoted(text), onPress: onShow }) : reading(text), beside);

  const alike = (anchor: AnchorKey, { standing, now, version }: Shown, canChoose: boolean): Child => standing.is === "unsure" && now.is === "unsure" && version !== null && standing.among.map(({ words: span }, at) => {
    const one = now.among[at], heading = one?.headings.at(-1);
    return one && possible(String(at), one.text, heading ? sentence(words.under, { heading: asWritten(heading) }, "side") : null,
      span && canChoose ? () => point(anchor, { span, version }) : null, span ? () => env.away(() => around.show(on.peek() as Key, span, version)) : undefined);
  });
  const rivals = (anchor: AnchorKey, { choices }: Shown, canChoose: boolean): Child => choices.map(({ take, text, at, by, original }, nth) => {
    const seen = row(anchor)?.$.revision;
    const wrote = nth === 0 ? stay.wrote(passages, anchor, "chosen") : row(anchor)?.$.open.flatMap(one => one.is === "other-value" && one.field === "chosen" && one.wrote.act === take ? [one.wrote] : [])[0];
    const person = original ? words.original : wrote ? whoOf(wrote).words : asWritten(stay.nameOf(by));
    return possible(take, text, at ? sentence(words.took, { person, time: h(Time, { at }) }, "side") : sentence(person as Words, {}, "side"),
      canChoose && seen ? () => attempt(() => stay.call(resolveConflict, { of: passages.id, key: anchor, field: "chosen", take }, { expect: seen })) : null);
  });
  const compare = (key: string, read: Evidence, text: string, after: Words): Child => {
    const before = quoteOf(read), now = cutAs(read, text);
    return before !== now && h(Diff, { key, brief: true, before, after: now, names: { before: words.then, after } });
  };
  const missing = { "no-source": words.noHistory, "not-here-yet": words.onItsWay, unreadable: words.unreadable } as const;
  const gone = (anchor: AnchorKey): Child => {
    const now = told.value.get(anchor), read = evidence(anchor);
    if (!now) return sentence(words.looking, {}, "side");
    if (now.is === "here" || now.is === "rewritten") return read && compare("found", read, now.text, words.now);
    if (now.is !== "gone") return null;
    const { last, history } = now;
    return [
      last?.at && sentence(words.last, { time: h(Time, { at: last.at }) }, "side"),
      read && last?.text && compare("last", read, last.text, words.lastThere),
      !last?.at && !last?.text && history && sentence(missing[history], {}, "side"),
    ];
  };
  const anew = (anchor: AnchorKey, canChoose: boolean): Child => {
    const one = row(anchor), first = one?.read ?? null;
    return one?.chosen && first && h(ActionRow, { key: "original", label: words.original, ...canChoose && { end: h(Button, { label: words.back, onPress: () => point(anchor, null) }) } },
      sentence(words.original, {}, "side"), reading(quoteOf(first)));
  };

  return {
    says(anchor) {
      const wrote = row(anchor)?.chosen ? stay.wrote(passages, anchor, "chosen") : null;
      if (!wrote) return null;
      const { you, words: person } = whoOf(wrote);
      return fill(words.chosen, { person: you ? shared.you : person });
    },
    unfold(anchor, shown, canChoose) {
      const fold = story(anchor, shown);
      if (!fold) return undefined;
      const draws: (() => Child)[] = [];
      if (shown && differs(shown)) draws.push(() => {
        const found = compared.value.get(anchor), now = found?.fold === fold && found.basis === basisOf(shown) ? found : undefined;
        const middle = shown.now.is === "here" && shown.now.words === "changed" && evidence(anchor)?.end;
        return !now ? sentence(words.looking, {}, "side") : now.before === now.after ? sentence(middle ? words.middle : words.same, {}, "side") : h(Diff, { key: "diff", brief: true, before: now.before, after: now.after, names: { before: words.then, after: words.now } });
      });
      else if (shown?.now.is === "unsure") draws.push(() => shown.choices.length > 1 ? rivals(anchor, shown, canChoose) : alike(anchor, shown, canChoose));
      else if (shown?.now.is === "gone") draws.push(() => gone(anchor));
      if (row(anchor)?.chosen && row(anchor)?.read && !(shown && shown.choices.length > 1)) draws.push(() => anew(anchor, canChoose));
      if (!draws.length) return undefined;
      return {
        open: opened.value.get(anchor) === fold, draw: () => draws.map(draw => draw()),
        onToggle: () => {
          const next = new Map(opened.peek());
          if (next.get(anchor) === fold) next.delete(anchor); else next.set(anchor, fold);
          opened.value = next;
        },
      };
    },
    close() {
      opened.value = new Map();
      compared.value = new Map();
      told.value = new Map();
    },
  };
}
