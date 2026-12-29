import { passages } from "../../contracts/anchor.ts";
import { openThread, readThreads, threads } from "../../contracts/comment.ts";
import { pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { VersionMark } from "../../contracts/history.ts";
import type { Context, Key, Look, Moment } from "../../kernel/index.ts";
import { normalizePath, samePath } from "./read/scope.ts";

export interface CommentVersionsEnv {
  readonly context: Context;
  readonly register: () => FileRegister | undefined | Promise<FileRegister | undefined>;
  readonly same: (a: Key, b: Key, eye: Look) => boolean;
}

function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError");
}

function clipPreview(raw: string, max = 48): string {
  const flat = raw.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
}

function noteKeysOf(path: string, context: Context, register: FileRegister | undefined): ReadonlySet<FileKey> {
  const clean = normalizePath(path);
  const found = new Set<FileKey>();
  if (register) {
    for (const key of register.keysOf(clean, context)) found.add(key);
    const direct = register.keyOf(clean, context);
    if (direct) found.add(direct);
  }
  if (!found.size) {
    for (const row of context.all(registeredFiles)) {
      if (row.$.private && !context.readPrivate()) continue;
      if (samePath(row.path, clean)) {
        found.add(row.file);
        for (const shared of row.sharedKeys) found.add(shared);
      }
    }
  }
  return found;
}

export function commentVersionMarks(env: CommentVersionsEnv): (path: string, signal: AbortSignal) => Promise<readonly VersionMark[]> {
  return async (path, signal) => {
    if (signal.aborted) throw abortError(signal);
    const { context } = env;
    const clean = normalizePath(path);
    const register = await env.register();
    if (signal.aborted) throw abortError(signal);
    const shared = (at: string) => (register?.privacy(at, context) ?? pagePrivacy(context.workspace, at)) === "shared";
    if (!shared(clean) && !context.readPrivate()) return [];

    const keys = noteKeysOf(clean, context, register);
    if (!keys.size) return [];

    const viewOf = readThreads(context);
    const entries: { readonly mark: VersionMark; readonly timeMs: number }[] = [];

    for (const rawThread of context.all(threads)) {
      if (signal.aborted) throw abortError(signal);
      if (rawThread.$.private && !context.readPrivate()) continue;
      let matches = keys.has(rawThread.on as FileKey);
      if (!matches) {
        for (const key of keys) {
          if (env.same(rawThread.on, key, context)) {
            matches = true;
            break;
          }
        }
      }
      if (!matches) continue;
      const file = context.get(registeredFiles, rawThread.on as FileKey);
      if ((!file || file.$.private || !shared(file.path)) && !context.readPrivate()) continue;

      const view = viewOf(rawThread.thread);
      if (!view.thread || !view.visible.length) continue;

      const first = view.visible[0]!;
      const anchorKey = first.about ?? view.thread.anchors[0];
      const passage = anchorKey ? context.get(passages, anchorKey) : undefined;
      const version = passage?.read?.version ?? null;
      const at: Moment = (first.$.made.at ?? view.thread.$.made.at ?? "1970-01-01T00:00:00.000Z") as Moment;
      const count = view.visible.length;
      const preview = clipPreview(first.said.text);

      const words = preview
        ? {
          zh: `${count} 条评论：“${preview}”`,
          en: `${count} ${count === 1 ? "comment" : "comments"}: “${preview}”`,
        }
        : {
          zh: `${count} 条评论`,
          en: `${count} ${count === 1 ? "comment" : "comments"}`,
        };

      entries.push({
        timeMs: Date.parse(at) || 0,
        mark: {
          version,
          at,
          icon: "message-square",
          words,
          opens: {
            by: openThread,
            input: { thread: view.thread.thread },
            name: { zh: "打开讨论", en: "Open thread" },
            icon: "message-square",
          },
        },
      });
    }

    entries.sort((a, b) => b.timeMs - a.timeMs);
    return entries.map(entry => entry.mark);
  };
}
