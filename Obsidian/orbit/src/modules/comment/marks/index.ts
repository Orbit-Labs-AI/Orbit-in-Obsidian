import { passages, type AnchorKey, type EditStep, type Span, type Version } from "../../../contracts/anchor.ts";
import { showResolved, type CommentPassages, type NotePassage, type ThreadKey } from "../../../contracts/comment.ts";
import type { FileKey } from "../../../contracts/document.ts";
import type { NoteEditStep, NoteMarkHost, NoteMarksCode, NoteSpan } from "../../../contracts/editor.ts";
import type { Context, Stop } from "../../../kernel/index.ts";
import { Moves } from "../../../shared/markdown/place.ts";
import { marksOf, placedOf, type PassageMark } from "./rules.ts";

export interface MarksNeed {
  readonly passages: CommentPassages;
  keyOf(note: string): FileKey | undefined;
  /** Runs at once, and again whenever a note may have got another key. */
  onKeys(run: () => void): Stop;
  /** Tells anchor the text of a note and gets the name of this version; null while anchor is off. */
  see(file: FileKey, text: string, edits?: readonly EditStep[]): Version | null;
  open(thread: ThreadKey): void;
}

/** So long nobody has typed when anchor is asked again. Until then the editor carries the marks along. */
const REST_MS = 500;

interface Base { readonly text: string; readonly version: Version | null; readonly at: symbol }

export function noteMarksOf(context: Context, need: MarksNeed): NoteMarksCode {
  /** The version of each note that a pane has told last, and where the certain ones stand in it. The edits of another pane count only if they begin there. */
  const told = new Map<FileKey, { readonly version: Version; sure: ReadonlyMap<AnchorKey, Span> }>();
  let serial = 0;

  const tell = (file: FileKey, text: string, from: Base | null, edits: readonly EditStep[]): Version | null => {
    const last = told.get(file), follows = from?.version != null && last?.version === from.version;
    /** Somebody else may have told a later text meanwhile, for which these edits would be the wrong ones. */
    if (follows && edits.length) need.see(file, from.text);
    const version = need.see(file, text, follows ? edits : undefined);
    if (version !== null && told.get(file)?.version !== version) told.set(file, { version, sure: new Map() });
    return version;
  };

  return {
    onClick({ mark, event }) {
      /** Who presses a link that is discussed wants to go there. That is known once everybody has had the press. */
      context.work.after(0, "marks:press", () => { if (!event.defaultPrevented) need.open((mark as PassageMark).data.thread); });
    },
    watch(host: NoteMarkHost) {
      const resting = `marks:${++serial}`;
      let file: FileKey | undefined, stopPassages: Stop | undefined, stopTyping: Stop | undefined;
      let found: readonly NotePassage[] = [], base: Base | null = null, steps: EditStep[] = [];
      /** Given before anchor was told this text. Of the same text it may say less, because it didn't know the edits. */
      let stale: ReadonlySet<NotePassage["shown"]> = new Set();
      /** What stands in the note; null where nobody knows, because no step leads there from the text before. */
      let marks: readonly PassageMark[] | null = [], held: ReadonlyMap<AnchorKey, Span> = new Map();

      const set = (next: readonly PassageMark[], at: symbol) => {
        if (JSON.stringify(next) !== JSON.stringify(marks) && host.set(next, at)) marks = next;
      };
      const draw = () => {
        if (!file || !base || steps.length || found.some(({ shown }) => stale.has(shown) || shown.version !== base!.version)) return;
        const last = told.get(file), known = last?.version === base.version ? last : null;
        const placed = placedOf(found, base.text, new Map([...known?.sure ?? [], ...held]), anchor => context.get(passages, anchor)), resolvedToo = context.setting(showResolved);
        held = new Map(placed.flatMap(({ one, span, sure }) => sure ? [[one.anchor, span] as const] : []));
        if (known) known.sure = held;
        set(marksOf(placed.filter(({ one }) => resolvedToo || !one.resolved), words => context.say(words)), base.at);
      };
      const look = () => {
        if (!file) return;
        context.work.forget(resting);
        const text = host.slice(0, host.length), moves = new Moves(steps);
        marks = marks && marks.flatMap(mark => { const now = moves.span(mark); return now ? [{ ...mark, ...now }] : []; });
        held = new Map([...held].flatMap(([anchor, span]) => { const now = moves.span(span); return now ? [[anchor, now] as const] : []; }));
        stale = new Set(found.map(({ shown }) => shown));
        base = { text, at: host.version, version: tell(file, text, base, steps) };
        steps = [];
      };
      const afresh = () => { base = null; steps = []; held = new Map(); };
      const typed = (changed: readonly NoteSpan[], step?: NoteEditStep) => {
        /** A change from the disk replaces the whole note in one step, which then says nothing of where the words went. */
        const follows = step && !changed.some(({ from, to }) => from === 0 && to === host.length);
        if (follows && base) steps.push(step);
        else { afresh(); marks = null; }
        if (!context.signal.aborted) context.work.after(follows ? REST_MS : 0, resting, look);
      };
      const forget = () => {
        stopTyping?.();
        stopTyping = undefined;
        context.work.forget(resting);
        afresh();
      };
      const show = (all: readonly NotePassage[]) => {
        found = all;
        if (!all.length) { forget(); set([], host.version); return; }
        stopTyping ??= host.onChange(typed);
        if (base) draw(); else look();
      };
      const follow = () => {
        const now = need.keyOf(host.note);
        if (now === file) return;
        stopPassages?.();
        file = now;
        show([]);
        stopPassages = now && need.passages.watch(now, show);
      };
      const stops = [need.onKeys(follow), context.settings([showResolved], draw)];
      return () => { for (const stop of stops) stop(); stopPassages?.(); forget(); };
    },
  };
}
