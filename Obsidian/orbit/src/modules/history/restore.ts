import { noteRegions, type ManagedNotes, type NoteChange, type NoteRegion, type NoteText } from "../../contracts/docmodel.ts";
import type { FileRegister } from "../../contracts/document.ts";
import { restoreVersion } from "../../contracts/history.ts";
import { files, Refusal, type Context, type Eye, type Files, type Of, type Speaker } from "../../kernel/index.ts";
import { diffKeys } from "../../shared/diff.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { FileText, splitsCharacter } from "../../shared/markdown/text.ts";
import { minimalChange } from "../../shared/markdown/tree.ts";
import { MAX_TEXT_CHARS } from "./texts.ts";
import type { NoteResolver } from "./resolver.ts";
import type { HistoryTimeline } from "./timeline.ts";

const UNSAVED_WAIT_MS = 5_000;

export type RestoreInput = Of<typeof restoreVersion.input>;
export type RestoreOutput = Of<typeof restoreVersion.output>;
export type RestoreTurn = Eye & Speaker & { readonly key: string };

export interface RestoreDeps {
  readonly context: Context;
  readonly resolver: NoteResolver;
  readonly timeline: HistoryTimeline;
  readonly getManagedNotes: () => ManagedNotes | undefined;
  readonly getRegister: () => FileRegister | undefined;
  readonly watchSaved: (path: string, wake: () => void) => () => void;
}

function changedRefusal(): Refusal {
  return new Refusal("changed", restoreVersion.refuses.changed);
}

function noNoteRefusal(): Refusal {
  return new Refusal("no-note", restoreVersion.refuses["no-note"]);
}

function goneRefusal(): Refusal {
  return new Refusal("gone", restoreVersion.refuses.gone);
}

function tooLargeRefusal(): Refusal {
  return new Refusal("too-large", restoreVersion.refuses["too-large"]);
}

function validSpan(text: string, from: number, to: number): boolean {
  return Number.isInteger(from) && Number.isInteger(to)
    && from >= 0 && to >= from && to <= text.length
    && !splitsCharacter(text, from) && !splitsCharacter(text, to);
}

interface RootSlice {
  readonly kind: string;
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

function rootSlices(text: string): readonly RootSlice[] {
  const tree = parse(text);
  return tree.roots.map(block => {
    const { from, to } = tree.locate(block);
    return { kind: block.kind, from, to, text: text.slice(from, to) };
  });
}

function matchRoots(a: readonly RootSlice[], b: readonly RootSlice[], protectedParts: readonly NoteRegion[]): [number, number][] {
  const key = (root: RootSlice) => root.kind + "\0" + root.text;
  const before = a.map(key), after = b.map(key), matches: [number, number][] = [];
  let left = 0, right = 0;
  const compareUntil = (endA: number, endB: number) => {
    const hunks = diffKeys(before.slice(left, endA), after.slice(right, endB));
    let i = left, j = right;
    for (const hunk of hunks) {
      while (i < left + hunk.a0) matches.push([i++, j++]);
      i = left + hunk.a1;
      j = right + hunk.b1;
    }
    while (i < endA) matches.push([i++, j++]);
  };
  for (let i = 0; i < a.length && protectedParts.length; i++) {
    const root = a[i]!;
    if (!protectedParts.some(part => part.from < root.to && part.to > root.from)) continue;
    const j = after.indexOf(before[i]!, right);
    if (j < 0) break;
    compareUntil(i, j);
    matches.push([i, j]);
    left = i + 1;
    right = j + 1;
  }
  compareUntil(a.length, b.length);
  return matches;
}

function safeBounds(before: string, change: NoteChange): NoteChange {
  let { from, to, insert } = change;
  if (splitsCharacter(before, from)) {
    insert = before[from - 1]! + insert;
    from -= 1;
  }
  if (splitsCharacter(before, to)) {
    insert = insert + before[to]!;
    to += 1;
  }
  return { from, to, insert };
}

function gapChange(
  before: string,
  after: string,
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
  firstA: RootSlice | undefined,
  lastA: RootSlice | undefined,
): NoteChange | null {
  const was = before.slice(aFrom, aTo);
  const now = after.slice(bFrom, bTo);
  if (was === now) return null;
  if (!firstA || !lastA) {
    const part = minimalChange(was, now);
    return safeBounds(before, { from: aFrom + part.from, to: aFrom + part.to, insert: part.insert });
  }
  const maxHead = firstA.from - aFrom;
  const maxTail = aTo - lastA.to;
  let head = 0;
  while (head < maxHead && head < now.length && was.charCodeAt(head) === now.charCodeAt(head)) head++;
  let tail = 0;
  while (tail < maxTail && tail < now.length - head && was.charCodeAt(was.length - 1 - tail) === now.charCodeAt(now.length - 1 - tail)) tail++;
  return safeBounds(before, {
    from: aFrom + head,
    to: aTo - tail,
    insert: now.slice(head, now.length - tail),
  });
}

function wholeNoteChanges(before: string, after: string, protectedParts: readonly NoteRegion[]): readonly NoteChange[] {
  if (before === after) return [];
  const a = rootSlices(before);
  const b = rootSlices(after);
  const pairs = matchRoots(a, b, protectedParts);
  const out: NoteChange[] = [];
  let prevAIndex = -1;
  let prevAEnd = 0;
  let prevBEnd = 0;

  for (const [ai, bi] of pairs) {
    const firstA = ai > prevAIndex + 1 ? a[prevAIndex + 1] : undefined;
    const lastA = ai > prevAIndex + 1 ? a[ai - 1] : undefined;
    const change = gapChange(before, after, prevAEnd, a[ai]!.from, prevBEnd, b[bi]!.from, firstA, lastA);
    if (change) out.push(change);
    prevAIndex = ai;
    prevAEnd = a[ai]!.to;
    prevBEnd = b[bi]!.to;
  }

  const firstA = a.length > prevAIndex + 1 ? a[prevAIndex + 1] : undefined;
  const lastA = a.length > prevAIndex + 1 ? a[a.length - 1] : undefined;
  const tailChange = gapChange(before, after, prevAEnd, before.length, prevBEnd, after.length, firstA, lastA);
  if (tailChange) out.push(tailChange);
  return out;
}

function managedRefusal(error: Refusal, isPassage: boolean): Refusal {
  if (isPassage) return error;
  const detail = error.detail as { readonly refused?: readonly { readonly use?: string }[] } | null;
  const uses = [...new Set((detail?.refused ?? []).map(one => one.use).filter((use): use is string => Boolean(use)))];
  const list = uses.join(", ");
  return new Refusal("managed", {
    en: list
      ? `Nothing was written: this version differs in a protected part of the note that Orbit keeps by itself. Use ${list} for it.`
      : "Nothing was written: this version differs in a protected part of the note that Orbit keeps by itself.",
    zh: list
      ? `没有写入任何内容：这个版本与当前笔记在 Orbit 自行保护的区域存在差异，请改用 ${list}。`
      : "没有写入任何内容：这个版本与当前笔记在 Orbit 自行保护的区域存在差异。",
  }, error.detail);
}

async function diskState(
  resolver: NoteResolver,
  disk: Files,
  path: string,
  liveText: string,
  eye: Eye,
): Promise<"same" | "unsaved" | "gone"> {
  const read = await resolver.readCheckedDisk(path, eye, disk);
  if (read.is !== "ok") return read.is === "missing" ? "gone" : "unsaved";
  return new FileText(read.raw).text === liveText ? "same" : "unsaved";
}

export function createRestoreHandler(deps: RestoreDeps) {
  let waitSeq = 0;
  let protectedParts = (_text: string): NoteRegion[] => [];
  deps.context.defer(deps.context.items(noteRegions, items => {
    protectedParts = text => items.flatMap(({ code }) => code ? [...code(text)] : []);
  }));

  async function waitForSaveEvent(path: string, ms: number, signal: AbortSignal): Promise<void> {
    if (ms <= 0 || signal.aborted) return;
    const waitKey = "history:restore-save:" + (++waitSeq).toString(36);
    await new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        offWatch();
        deps.context.work.forget(waitKey);
        resolve();
      };
      const offWatch = deps.watchSaved(path, done);
      deps.context.work.after(ms, waitKey, () => { done(); }, deps.context.own);
    });
  }

  return async function runRestore(input: RestoreInput, turn: RestoreTurn): Promise<RestoreOutput> {
    const managed = deps.getManagedNotes();
    if (!managed) {
      throw new Refusal("off", { en: "Notes cannot be changed right now.", zh: "当前无法修改笔记。" });
    }
    const disk = deps.context.use(files, turn);
    const register = deps.getRegister();

    const initial = await managed.read({ file: input.path }, turn);
    const pinnedPath = initial.path;
    const pinnedKey = register?.keyOf(pinnedPath, turn);

    if (initial.version !== input.since) throw changedRefusal();
    if (input.passage && !validSpan(initial.text, input.passage.now.from, input.passage.now.to)) {
      throw changedRefusal();
    }

    const oldVersion = await deps.timeline.readVersionById(deps.resolver.resolve(pinnedPath, turn), input.version, turn, turn.signal, turn);
    let insertText: string;
    if (input.passage) {
      const { from, to } = input.passage.then;
      if (!validSpan(oldVersion.text, from, to)) throw goneRefusal();
      insertText = oldVersion.text.slice(from, to);
      const resultLen = initial.text.length - (input.passage.now.to - input.passage.now.from) + insertText.length;
      if (resultLen > MAX_TEXT_CHARS) throw tooLargeRefusal();
    } else {
      if (oldVersion.text.length > MAX_TEXT_CHARS) throw tooLargeRefusal();
      insertText = oldVersion.text;
    }

    const verifyCurrent = (now: NoteText) => {
      if (now.path !== pinnedPath || now.version !== input.since) throw changedRefusal();
      if (pinnedKey && register?.keyOf(now.path, turn) !== pinnedKey) throw changedRefusal();
      if (input.passage && !validSpan(now.text, input.passage.now.from, input.passage.now.to)) {
        throw changedRefusal();
      }
    };

    const deadline = deps.context.now() + UNSAVED_WAIT_MS;
    for (;;) {
      if (turn.signal.aborted) throw changedRefusal();
      const live = await managed.read({ file: input.path }, turn);
      verifyCurrent(live);
      const status = await diskState(deps.resolver, disk, pinnedPath, live.text, turn);
      if (status === "same") break;
      if (status === "gone") throw noNoteRefusal();
      const remaining = deadline - deps.context.now();
      if (remaining <= 0) throw changedRefusal();
      await waitForSaveEvent(pinnedPath, remaining, turn.signal);
    }

    let written;
    try {
      written = await managed.write({
        file: pinnedPath,
        undo: "own step",
        make(now) {
          verifyCurrent(now);
          if (input.passage) {
            const { from, to } = input.passage.now;
            if (now.text.slice(from, to) === insertText) return [];
            return [{ from, to, insert: insertText }];
          }
          return wholeNoteChanges(now.text, insertText, protectedParts(now.text));
        },
      }, { operation: restoreVersion, input, turn });
    } catch (error) {
      if (error instanceof Refusal && error.code === "managed") {
        throw managedRefusal(error, Boolean(input.passage));
      }
      throw error;
    }

    return { version: written.version };
  };
}
