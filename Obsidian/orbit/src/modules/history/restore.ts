import type { ManagedNotes, NoteChange, NoteText } from "../../contracts/docmodel.ts";
import type { FileRegister } from "../../contracts/document.ts";
import { restoreVersion } from "../../contracts/history.ts";
import { files, Refusal, type Context, type Eye, type Files, type Of, type Speaker } from "../../kernel/index.ts";
import { FileText, splitsCharacter } from "../../shared/markdown/text.ts";
import { minimalChange } from "../../shared/markdown/tree.ts";
import { MAX_TEXT_CHARS } from "./texts.ts";
import type { HistoryTimeline, NoteResolver } from "./timeline.ts";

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

function safeWholeChange(before: string, after: string): readonly NoteChange[] {
  if (before === after) return [];
  let { from, to, insert } = minimalChange(before, after);
  if (splitsCharacter(before, from)) {
    insert = before[from - 1]! + insert;
    from -= 1;
  }
  if (splitsCharacter(before, to)) {
    insert = insert + before[to]!;
    to += 1;
  }
  return [{ from, to, insert }];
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

  async function waitForSaveEvent(path: string, ms: number, signal: AbortSignal): Promise<void> {
    if (ms <= 0 || signal.aborted) return;
    const waitKey = "history:restore-save:" + (++waitSeq).toString(36);
    await new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        offWatch();
        signal.removeEventListener("abort", done);
        deps.context.signal.removeEventListener("abort", done);
        deps.context.work.forget(waitKey);
        resolve();
      };
      const offWatch = deps.watchSaved(path, done);
      signal.addEventListener("abort", done, { once: true });
      deps.context.signal.addEventListener("abort", done, { once: true });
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

    const oldVersion = await deps.timeline.readVersionById(pinnedPath, input.version, turn, turn.signal, turn);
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

    const written = await managed.write({
      file: pinnedPath,
      undo: "own step",
      make(now) {
        verifyCurrent(now);
        if (input.passage) {
          const { from, to } = input.passage.now;
          if (now.text.slice(from, to) === insertText) return [];
          return [{ from, to, insert: insertText }];
        }
        return safeWholeChange(now.text, insertText);
      },
    }, { operation: restoreVersion, input, turn });

    return { version: written.version };
  };
}
