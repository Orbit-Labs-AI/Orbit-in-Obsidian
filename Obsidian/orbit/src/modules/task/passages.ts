import {
  passages as anchorPassages, saysOf as saidOf,
  type AnchorKey, type Anchors, type EditStep, type FileKey, type PassageRow, type Shown, type Span, type Version,
} from "../../contracts/anchor.ts";
import type { NoteMark, NoteMarkHost, NoteMarksCode } from "../../contracts/editor.ts";
import { statuses, tasks, type Passage, type Status, type Task, type TaskKey } from "../../contracts/task.ts";
import { digest, type Context, type Eye, type Key, type Look, type Name, type Stop, type Watch } from "../../kernel/index.ts";
import { besideOfRead, createMarksDriver, drawnQuote, groupMarks, placedPassages, type MarkHostLike, type PlacedPassage } from "../../shared/passage/index.ts";

export { drawnQuote };

export interface TaskNotePassage {
  readonly task: TaskKey;
  readonly title: string;
  readonly status: Status;
  readonly anchor: AnchorKey;
  readonly nth: number;
  readonly of: number;
  readonly shown: Shown;
}

export interface TaskPassageMark extends NoteMark {
  readonly data: { readonly task: TaskKey; readonly anchor: AnchorKey };
}

export type PlacedTaskPassage = PlacedPassage<TaskNotePassage>;

export const mentionTaskKey = (anchor: AnchorKey): TaskKey =>
  `task:m${digest(`mention:${anchor}`).slice(0, 20)}` as TaskKey;

const CHECKBOX_LINE = /^[ \t]*(?:>[ \t]*)*[-*+] +\[[ xX]\](?: +|$)/;

export function isPlainCheckboxLine(text: string, span: Span): boolean {
  const from = text.lastIndexOf("\n", Math.max(0, span.from - 1)) + 1;
  const end = text.indexOf("\n", Math.max(from, span.to > from ? span.to - 1 : from));
  const to = end < 0 ? text.length : end;
  const slice = text.slice(from, to).replace(/\r$/, "");
  if (slice.includes("\n")) return false;
  if (!CHECKBOX_LINE.test(slice)) return false;
  return !/\^orbit-[A-Za-z0-9_-]+\s*$/.test(slice);
}

export const visibleAnchor = (eye: Pick<Look, "get">, anchor: AnchorKey): PassageRow | undefined =>
  eye.get(anchorPassages, anchor);

export const canReadPassage = (eye: Pick<Look, "get">, anchor: AnchorKey, fileKnown?: (file: FileKey) => boolean): boolean => {
  const row = visibleAnchor(eye, anchor);
  if (!row) return false;
  return !row.file || !fileKnown || fileKnown(row.file);
};

export const visiblePassages = (
  eye: Pick<Look, "get">,
  list: readonly Passage[],
  fileKnown?: (file: FileKey) => boolean,
): { readonly shown: readonly Passage[]; readonly partial: boolean } => {
  const shown = list.filter(one => canReadPassage(eye, one.anchor, fileKnown));
  return { shown, partial: shown.length < list.length };
};

export const taskPassageFiles = (eye: Pick<Look, "get">, list: readonly Passage[]): readonly FileKey[] =>
  list.flatMap(one => {
    const file = visibleAnchor(eye, one.anchor)?.file;
    return file ? [file] : [];
  });

export const standingSays = (shown: Shown | undefined, looking: readonly [string, string]): { readonly says?: readonly [string, string]; readonly lost?: true } => {
  if (!shown) return {};
  if (shown.standing.is === "looking") return { says: looking };
  const said = saidOf(shown.now);
  return { ...said && { says: [said.zh, said.en] as const }, ...shown.now.is !== "here" && { lost: true as const } };
};

export type Same = (one: Key, other: Key) => boolean;

export function taskNotePassages(
  rows: readonly Task[],
  shown: ReadonlyMap<AnchorKey, Shown>,
  anchorFile: (anchor: AnchorKey) => FileKey | undefined,
  same: Same,
  file: FileKey,
): readonly TaskNotePassage[] {
  return rows.flatMap(({ key, title, status, passages }) => passages.flatMap(({ anchor }, index) => {
    const target = anchorFile(anchor);
    if (!target || !same(target, file)) return [];
    const now = shown.get(anchor);
    return now ? [{ task: key, title, status, anchor, nth: index + 1, of: passages.length, shown: now }] : [];
  }));
}

export function watchTaskPassages(
  context: Pick<Watch, "live" | "get">,
  anchors: Pick<Anchors, "watch">,
  same: Same,
  file: FileKey,
  show: (all: readonly TaskNotePassage[]) => void,
): Stop {
  let rows: readonly Task[] = [], shown: ReadonlyMap<AnchorKey, Shown> | null = null, stopAnchors: Stop | undefined, ended = false;
  const anchorFile = (anchor: AnchorKey) => context.get(anchorPassages, anchor)?.file ?? undefined;
  const tell = () => { if (shown && !ended) show(taskNotePassages(rows, shown, anchorFile, same, file)); };
  const showRows = (visible: readonly Task[]) => {
    rows = visible;
    if (!rows.length) {
      stopAnchors?.();
      stopAnchors = undefined;
      shown = new Map();
    } else stopAnchors ??= anchors.watch(file, all => { shown = all; tell(); });
    tell();
  };
  const stopRows = context.live(tasks, {
    where: row => !row.archived && row.passages.some(one => {
      const target = anchorFile(one.anchor);
      return !!target && same(target, file);
    }),
  }, showRows);
  return () => { ended = true; stopRows(); stopAnchors?.(); };
}

export interface TaskPassagesWatch {
  watch(file: FileKey, show: (all: readonly TaskNotePassage[]) => void): Stop;
}

export interface TaskMarksNeed {
  readonly passages: TaskPassagesWatch;
  keyOf(note: string): FileKey | undefined;
  onKeys(run: () => void): Stop;
  see(file: FileKey, text: string, edits?: readonly EditStep[]): Version | null;
  open(task: TaskKey): void;
}

const isDone = (status: Status) => status === "done" || status === "canceled";
const markRank = ({ one, sure }: PlacedTaskPassage) => isDone(one.status) ? 2 : sure ? 0 : 1;
const severalHere: Name = { zh: "此处关联多个任务", en: "Several tasks point here" };
const perhapsHere: Name = { zh: "可能是这一处", en: "Possibly this passage" };

export function taskMarksOf(placed: readonly PlacedTaskPassage[], say: (words: Name) => string): readonly TaskPassageMark[] {
  return groupMarks(placed, markRank, (lead, all) => {
    const { one, id, span, sure } = lead, { standing } = one.shown;
    const statusLabel = statuses[one.status];
    const standingLabel = saidOf(one.shown.now);
    const notes = [
      `${say(statusLabel)} · ${one.title}`,
      ...new Set(all.map(({ one: { task } }) => task)).size > 1 ? [say(severalHere)] : [],
      ...standingLabel ? [say(standingLabel)] : sure ? [] : [say(perhapsHere)],
    ];
    return {
      id, ...span,
      kind: sure && standing.is === "here" && standing.at && !standing.at.words ? "block" : "inline",
      tone: !sure ? "muted" : isDone(one.status) ? "resolved" : "accent",
      title: notes.join(" · "),
      data: { task: one.task, anchor: one.anchor },
    };
  });
}

export function createTaskNoteMarks(context: Context, need: TaskMarksNeed): NoteMarksCode {
  const driver = createMarksDriver<FileKey, TaskNotePassage, TaskPassageMark>({
    watch: (file, show) => need.passages.watch(file, show),
    keyOf: need.keyOf,
    onKeys: need.onKeys,
    see: need.see,
    open: mark => need.open(mark.data.task),
    marks(found, text, held) {
      const placed = placedPassages(found, text, held, anchor => besideOfRead(context.get(anchorPassages, anchor)));
      const sure = new Map(placed.flatMap(({ one, span, sure: ok }) => ok ? [[one.anchor, span] as const] : []));
      return {
        marks: taskMarksOf(placed, words => context.say(words)),
        sure,
      };
    },
    after: (ms, id, run) => { context.work.after(ms, id, run); },
    forget: id => { context.work.forget(id); },
    aborted: () => context.signal.aborted,
  });
  return {
    onClick: ({ mark, event }) => driver.onClick({ mark: mark as TaskPassageMark, event }),
    watch: (host: NoteMarkHost) => driver.watch(host as unknown as MarkHostLike<TaskPassageMark>),
  };
}
