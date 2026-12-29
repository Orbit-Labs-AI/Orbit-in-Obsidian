import { anchorModule, moveAnchor, passages, quoteOf, type AnchorKey, type Evidence, type PassageRow, type Shown, type Span } from "../../../contracts/anchor.ts";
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
  same: ["改动不在这处原文的附近。", "What changed is not near this passage."], took: ["{person}，{time}", "{person}, {time}"], under: ["在“{heading}”下", "Below “{heading}”"],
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
export const nowAround = (text: string, { from, to }: Span): Excerpt =>
  within(text.slice(Math.max(0, from - BESIDE), from), text.slice(from, to), text.slice(to, to + BESIDE), [from > BESIDE, to + BESIDE < text.length]);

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
}

export interface StoriesNeed {
  readonly env: CommentEnv;
  row(anchor: AnchorKey): PassageRow | undefined;
  shownOf(anchor: AnchorKey): Shown | undefined;
}

export function storiesOf({ env, row, shownOf }: StoriesNeed): Stories {
  const { around, stay, life, host, on, whoOf, attempt } = env;
  const opened = state<ReadonlySet<AnchorKey>>(new Set()), compared = state<ReadonlyMap<AnchorKey, { readonly before: string; readonly after: string }>>(new Map());
  const evidence = (anchor: AnchorKey): Evidence | null => { const one = row(anchor); return one?.chosen ?? one?.read ?? null; };
  const differs = ({ now }: Shown) => now.is === "rewritten" || now.is === "here" && (now.words === "changed" || now.around === "changed");
  const asked = derived(() => [...opened.value].flatMap(anchor => { const shown = shownOf(anchor), read = evidence(anchor); return shown && read && differs(shown) ? [{ anchor, shown, read }] : []; }));
  life.effect(() => {
    const note = on.value, wanted = asked.value;
    if (!note || !wanted.length) return;
    let over = false;
    void around.snapshot(note as FileKey).then(seen => {
      if (over || !seen) return;
      compared.value = new Map([...compared.peek(), ...wanted.flatMap(({ anchor, shown, read }) => {
        const now = shown.now.is === "rewritten" ? { text: shown.now.text, cut: [false, false] as const } : shown.span && seen.version === shown.version ? nowAround(seen.text, shown.span) : null;
        return now ? [[anchor, sideBySide(thenAround(read), now)] as const] : [];
      })]);
    }, error => host.report(error));
    return () => { over = true; };
  });

  const point = (anchor: AnchorKey, to: { readonly span: Span; readonly version: string } | null) => attempt(() => {
    const file = on.peek() as FileKey;
    return stay.call(moveAnchor, { anchor, to: to && { at: file, since: to.version, span: to.span } });
  });
  const quoted = (text: string) => fill(shared.passage, { words: drawnQuote(text) });
  /** A possible place: its words lead there, and one press says that it is the one. */
  const possible = (key: string, text: string, beside: Child, onTake: (() => unknown) | null, onShow?: () => unknown): Child =>
    h(ActionRow, { key, label: quoted(text), ...onTake && { end: h(Button, { label: words.take, onPress: onTake }) } },
      onShow ? h(Button, { label: quoted(text), onPress: onShow }) : sentence(asWritten(shared.passage[1].replace("{words}", drawnQuote(text))), {}, "side"), beside);

  const alike = (anchor: AnchorKey, { standing, now, version }: Shown, canChoose: boolean): Child => standing.is === "unsure" && now.is === "unsure" && version !== null && standing.among.map(({ words: span }, at) => {
    const one = now.among[at], heading = one?.headings.at(-1);
    return one && possible(String(at), one.text, heading ? sentence(words.under, { heading: asWritten(heading) }, "side") : null,
      span && canChoose ? () => point(anchor, { span, version }) : null, span ? () => env.away(() => around.show(on.peek() as Key, span, version)) : undefined);
  });
  const rivals = (anchor: AnchorKey, { choices }: Shown, canChoose: boolean): Child => choices.map(({ take, text, at, by, original }, nth) => {
    const wrote = nth === 0 ? stay.wrote(passages, anchor, "chosen") : row(anchor)?.$.open.flatMap(one => one.is === "other-value" && one.field === "chosen" && one.wrote.act === take ? [one.wrote] : [])[0];
    const person = original ? words.original : wrote ? whoOf(wrote).words : asWritten(stay.nameOf(by));
    return possible(take, text, at ? sentence(words.took, { person, time: h(Time, { at }) }, "side") : sentence(person as Words, {}, "side"),
      canChoose ? () => attempt(() => stay.call(resolveConflict, { of: passages.id, key: anchor, field: "chosen", take })) : null);
  });
  const gone = ({ now }: Shown): Child => now.is === "gone" && [
    now.last?.text && h(Diff, { key: "last", before: now.last.text, after: now.last.text, names: { before: words.then, after: words.then } }),
    now.last?.at ? sentence(words.last, { time: h(Time, { at: now.last.at }) }, "side") : !now.last && sentence(words.noHistory, {}, "side"),
  ];
  const anew = (anchor: AnchorKey, canChoose: boolean): Child => {
    const one = row(anchor), first = one?.read ?? null;
    return one?.chosen && first && h(ActionRow, { key: "original", label: words.original, ...canChoose && { end: h(Button, { label: words.back, onPress: () => point(anchor, null) }) } },
      sentence(words.original, {}, "side"), sentence(asWritten(shared.passage[1].replace("{words}", drawnQuote(quoteOf(first)))), {}, "side"));
  };

  return {
    says(anchor) {
      const wrote = row(anchor)?.chosen ? stay.wrote(passages, anchor, "chosen") : null;
      if (!wrote) return null;
      const { you, words: person } = whoOf(wrote);
      return fill(words.chosen, { person: you ? shared.you : person });
    },
    unfold(anchor, shown, canChoose) {
      const draws: (() => Child)[] = [];
      if (shown && differs(shown)) draws.push(() => {
        const now = compared.value.get(anchor);
        return !now ? sentence(words.looking, {}, "side") : now.before === now.after ? sentence(words.same, {}, "side") : h(Diff, { key: "diff", ...now, names: { before: words.then, after: words.now } });
      });
      else if (shown?.now.is === "unsure") draws.push(() => shown.choices.length > 1 ? rivals(anchor, shown, canChoose) : alike(anchor, shown, canChoose));
      else if (shown?.now.is === "gone") draws.push(() => gone(shown));
      if (row(anchor)?.chosen && row(anchor)?.read && !(shown && shown.choices.length > 1)) draws.push(() => anew(anchor, canChoose));
      if (!draws.length) return undefined;
      return {
        open: opened.value.has(anchor), draw: () => draws.map(draw => draw()),
        onToggle: () => { const next = new Set(opened.peek()); if (!next.delete(anchor)) next.add(anchor); opened.value = next; },
      };
    },
  };
}
