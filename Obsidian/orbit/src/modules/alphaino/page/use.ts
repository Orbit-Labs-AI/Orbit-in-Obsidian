import { anchors, type Anchors } from "../../../contracts/anchor.ts";
import { drawsOnPrivate } from "../../../contracts/answer.ts";
import { createComment } from "../../../contracts/comment.ts";
import { getBlocks, patchNote } from "../../../contracts/docmodel.ts";
import { createNote, ensureFile, pagePrivacy } from "../../../contracts/document.ts";
import type { RequestKey } from "../../../contracts/mention.ts";
import { Refusal, undo, type Item, type Stay } from "../../../kernel/index.ts";
import { closing } from "../../../shared/markdown/close.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import { nameOf, placeOf, spotOf, type FileKey } from "../../../shared/markdown/place.ts";
import { isUnit } from "../../../shared/markdown/units.ts";
import {
  confirm, fill, pair, toast,
  type From, type ThreadEntryAction, type Words,
} from "../../../ui/index.ts";
import { hasPrivateSources } from "../sources.ts";
import type { UsesOf } from "./parts.ts";

const HERE = "" as FileKey;
const letters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const MAX_TITLE = 60;
const MAX_TRIES = 20;

const words = {
  insert: ["放进笔记", "Put into the note"],
  copy: ["复制", "Copy"],
  comment: ["发表为评论", "As a comment"],
  newNote: ["存为新笔记", "New note"],
  undo: ["撤销", "Undo"],
  copied: ["回答已复制", "Answer copied"],
  cannotCopy: ["无法访问剪贴板。请选中回答手动复制。", "The clipboard is unavailable. Select the answer and copy it manually."],
  inserted: ["已放入笔记", "Added to the note"],
  undone: ["已撤销", "Undone"],
  commented: ["已发表为评论", "Posted as a comment"],
  noteCreated: ["已新建笔记《{title}》", "Created note “{title}”"],
  openNote: ["先打开一篇笔记", "Open a note first"],
  noCreate: ["新建笔记暂不可用", "Creating notes is not available yet"],
  defaultTitle: ["AlphainO 笔记", "AlphainO note"],
  confirmInsert: ["把回答放进这篇笔记？", "Put this answer into the note?"],
  confirmComment: ["把回答发表为评论？", "Post this answer as a comment?"],
  confirmNewNote: ["把回答存为新笔记？", "Save this answer as a new note?"],
  failed: ["没有完成：{why}", "That did not work: {why}"],
} as const satisfies Record<string, Words>;

const why = (error: unknown): Words =>
  error instanceof Refusal ? pair(error.says) : [String(error instanceof Error ? error.message : error), String(error instanceof Error ? error.message : error)];

const folderOf = (path: string | undefined): string => {
  if (!path) return "";
  const slash = path.lastIndexOf("/");
  return slash > 0 ? path.slice(0, slash) : "";
};

const closedText = (text: string): string => {
  const tail = closing(text);
  return tail === null ? text : text + tail;
};

export function blockAtOffset(text: string, offset: number | null): string | null {
  if (offset === null) return null;
  const tree = parse(text);
  if (!tree.roots.length) return null;
  const clamped = Math.max(0, Math.min(offset, text.length));
  let block = tree.blockAt(clamped) ?? (clamped > 0 ? tree.blockAt(clamped - 1) : null);
  if (!block) {
    for (const root of tree.roots) {
      if (tree.locate(root).from <= clamped) block = root;
      else break;
    }
  }
  if (!block) return null;
  while (block && (block.kind === "cell" || block.kind === "row")) {
    block = tree.locate(block).parent;
  }
  if (!block) return null;
  if (block.kind === "paragraph") {
    const parent = tree.locate(block).parent;
    if (parent && !isUnit(tree, block)) block = parent;
  }
  return isUnit(tree, block) ? nameOf(tree, block) : placeOf(tree, HERE, spotOf([block]));
}

export function noteTitleOf(source: string, fallback: string): string {
  let line = "";
  for (const [raw] of source.matchAll(/[^\r\n]+/g)) {
    line = raw.trim().slice(0, 2_000)
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^[\s#>*+-]+|\*\*|__|~~|`/g, "")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/[. ]+$/g, "")
      .trim();
    if (line) break;
  }
  if (!line) return fallback;
  let count = 0;
  let end = 0;
  for (const { index, segment } of letters.segment(line)) {
    if (++count > MAX_TITLE) {
      line = line.slice(0, end).replace(/[. ]+$/g, "").trim();
      break;
    }
    end = index + segment.length;
  }
  if (!line || RESERVED.test(line)) return fallback;
  return line;
}

export function privateNotice(stay: Pick<Stay, "get" | "workspace">, request: RequestKey | null, targetPath: string | null): Words | null {
  if (stay.workspace.kind !== "team") return null;
  if (!hasPrivateSources(stay, request)) return null;
  if (targetPath && pagePrivacy(stay.workspace, targetPath) === "private") return null;
  return pair(drawsOnPrivate);
}

function loadAnchors(stay: Stay): Promise<Anchors | undefined> {
  return new Promise(resolve => {
    let settled = false;
    let stop: (() => void) | undefined;
    stop = stay.items(anchors, (items: readonly Item<Record<never, never>, Anchors>[]) => {
      if (settled) return;
      settled = true;
      stop?.();
      const [one] = items;
      if (!one) resolve(undefined);
      else if (one.code) resolve(one.code);
      else void one.load().then(resolve, () => resolve(undefined));
    });
    if (settled) stop?.();
  });
}

class Confirmations {
  readonly #byStay = new WeakMap<Stay, Set<string>>();

  of(stay: Stay): Set<string> {
    const known = this.#byStay.get(stay);
    if (known) return known;
    const made = new Set<string>();
    this.#byStay.set(stay, made);
    stay.leaving(() => { this.#byStay.delete(stay); });
    return made;
  }
}

const confirmations = new Confirmations();

export const usesOf: UsesOf = (around, answer): readonly ThreadEntryAction[] => {
  const { surface, screens } = around;
  const { stay, ground } = surface;
  const say = (text: Words): string => text[ground.host.language.peek() === "zh" ? 0 : 1];

  const guarded = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      if (!stay.signal.aborted) {
        toast(ground, { tone: "crit", text: fill(words.failed, { why: why(error) }) });
      }
    }
  };

  const withPrivateCheck = (
    from: From,
    targetPath: string | null,
    title: Words,
    actLabel: Words,
    perform: (active: From) => Promise<void>,
  ): Promise<void> | void => {
    const notice = privateNotice(stay, answer.request, targetPath);
    const confirmed = confirmations.of(stay);
    const key = answer.request ?? answer.turn;
    if (!notice || confirmed.has(key)) return guarded(() => perform(from));
    confirm(() => ({
      title,
      says: notice,
      tone: "main",
      act: {
        label: actLabel,
        onPress: async (next: From) => {
          confirmed.add(key);
          await guarded(() => perform(next));
        },
      },
    }))(from);
  };

  const openNotePath = (): string | null => {
    const path = screens.note.value?.path;
    return path && path.toLowerCase().endsWith(".md") ? path : null;
  };
  const currentNote = openNotePath();
  const canCreate = stay.may(createNote).yes;
  const commentMay = stay.may(createComment);
  const patchMay = stay.may(patchNote);
  const insertBlocked = !currentNote ? words.openNote : !patchMay.yes ? pair(patchMay.says) : undefined;
  const commentBlocked = !currentNote ? words.openNote : !commentMay.yes ? pair(commentMay.says) : undefined;

  const insertAction: ThreadEntryAction = {
    id: "insert",
    icon: "file-input",
    label: words.insert,
    section: "change",
    ...(insertBlocked ? { blocked: insertBlocked } : {}),
    onPress: from => {
      const cursor = screens.notes.cursor();
      if (!cursor) {
        toast(ground, { tone: "warn", text: words.openNote });
        return;
      }
      return withPrivateCheck(from, cursor.path, words.confirmInsert, words.insert, async active => {
        const read = (await stay.call(getBlocks, { file: cursor.path, budget: 200_000 })).out;
        const at = blockAtOffset(cursor.text, cursor.offset);
        const text = closedText(answer.words);
        const { out: written } = await stay.call(
          patchNote,
          {
            file: cursor.path,
            since: read.version,
            edits: [at ? { do: "insert", at, where: "after", text } : { do: "insert", where: "end", text }],
          },
          { press: screens.pressed(active.event) },
        );
        toast(ground, {
          key: `alphaino.insert.${answer.turn}`,
          text: words.inserted,
          ...(written.back.length
            ? {
              action: {
                label: words.undo,
                onPress: backFrom => guarded(async () => {
                  await stay.call(
                    patchNote,
                    { file: written.path, since: written.version, edits: [...written.back] },
                    { press: screens.pressed(backFrom.event) },
                  );
                  toast(ground, { key: `alphaino.insert.${answer.turn}`, text: words.undone });
                }),
              },
            }
            : {}),
        });
      });
    },
  };

  const copyAction: ThreadEntryAction = {
    id: "copy",
    icon: "copy",
    label: words.copy,
    section: "share",
    onPress: () => guarded(async () => {
      try {
        const clip = ground.win.peek().navigator?.clipboard;
        if (!clip?.writeText) throw new Error("clipboard unavailable");
        await clip.writeText(answer.words);
      } catch {
        throw new Refusal("no-clipboard", { zh: words.cannotCopy[0], en: words.cannotCopy[1] });
      }
      toast(ground, { key: `alphaino.copy.${answer.turn}`, text: words.copied });
    }),
  };

  const commentAction: ThreadEntryAction = {
    id: "comment",
    icon: "message-square",
    label: words.comment,
    section: "talk",
    ...(commentBlocked ? { blocked: commentBlocked } : {}),
    onPress: from => {
      const picked = screens.notes.picked();
      const targetPath = picked?.path ?? screens.note.peek()?.path ?? null;
      if (!targetPath || !targetPath.toLowerCase().endsWith(".md")) {
        toast(ground, { tone: "warn", text: words.openNote });
        return;
      }
      return withPrivateCheck(from, targetPath, words.confirmComment, words.comment, async active => {
        const { out: { file } } = await stay.call(ensureFile, { path: targetPath });
        const spans = picked && picked.path === targetPath
          ? picked.spans.filter(({ from: start, to: end }) => picked.text.slice(start, end).trim().length > 0)
          : [];
        const engine = spans.length ? await loadAnchors(stay) : undefined;
        const on = engine && spans.length
          ? (() => {
            const { version } = engine.see(file, picked!.text);
            return { passages: spans.map(span => ({ at: file, since: version, span })) };
          })()
          : { item: file };
        const done = await stay.call(createComment, { on, text: answer.words }, { press: screens.pressed(active.event) });
        toast(ground, {
          key: `alphaino.comment.${answer.turn}`,
          text: words.commented,
          ...(done.act
            ? {
              action: {
                label: words.undo,
                onPress: backFrom => guarded(async () => {
                  await stay.call(undo, { act: done.act! }, { press: screens.pressed(backFrom.event) });
                  toast(ground, { key: `alphaino.comment.${answer.turn}`, text: words.undone });
                }),
              },
            }
            : {}),
        });
      });
    },
  };

  const newNoteAction: ThreadEntryAction = {
    id: "new-note",
    icon: "file-plus-2",
    label: words.newNote,
    section: "change",
    ...(canCreate ? {} : { blocked: words.noCreate }),
    onPress: from => {
      const folder = folderOf(screens.note.peek()?.path);
      const baseTitle = noteTitleOf(answer.words, say(words.defaultTitle));
      const previewPath = folder ? `${folder}/${baseTitle}.md` : `${baseTitle}.md`;
      return withPrivateCheck(from, previewPath, words.confirmNewNote, words.newNote, async active => {
        let createdPath: string | null = null;
        let finalTitle = baseTitle;
        for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
          const title = attempt === 1 ? baseTitle : `${baseTitle} ${attempt}`;
          try {
            const { out } = await stay.call(
              createNote,
              { title, ...(folder ? { path: folder } : {}), text: answer.words },
              { ...(attempt === 1 ? { press: screens.pressed(active.event) } : {}) },
            );
            createdPath = out.path;
            finalTitle = title;
            break;
          } catch (error) {
            if (error instanceof Refusal && error.code === "taken" && attempt < MAX_TRIES) continue;
            throw error;
          }
        }
        if (createdPath) {
          await screens.notes.show(createdPath);
          toast(ground, { key: `alphaino.new-note.${answer.turn}`, text: fill(words.noteCreated, { title: finalTitle }) });
        }
      });
    },
  };

  return [insertAction, copyAction, commentAction, newNoteAction];
};
