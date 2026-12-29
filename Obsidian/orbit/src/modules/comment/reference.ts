import {
  commentRefusals, deleteThread, readThread, restoreThread, threads,
  type Comment, type Thread,
} from "../../contracts/comment.ts";
import { fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import { moves } from "../../contracts/lifecycle.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import { Refusal, type By, type Context, type Eye, type Key, type Look, type Words } from "../../kernel/index.ts";
import type { TargetPrivacy } from "../../shared/privacy.ts";
import { matchesScope, type PrivacyCheck } from "./privacy.ts";
import { checkDeleteThreadRight, type AuthorCredit } from "./rules.ts";

const stay = {
  archive: { en: "Discussions stay with the archived note.", zh: "讨论会随归档的笔记保留。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  outdated: { en: "Something changed since the preview. Look at it again.", zh: "预览之后内容有变化，请重新查看。" },
  fallbackTitle: { en: "Discussion", zh: "讨论" },
};

const changed = () => new Refusal("outdated", stay.outdated);

function threadTitle(visible: readonly Comment[]): Words {
  const first = visible[0]?.said.text.replace(/\s+/gu, " ").trim() ?? "";
  if (!first) return stay.fallbackTitle;
  const chars = Array.from(first);
  const summary = chars.length > 80 ? chars.slice(0, 79).join("") + "…" : first;
  return { en: summary, zh: summary };
}

function scopeFits(
  row: Thread,
  look: Look,
  hasFiles: boolean,
  privacy?: PrivacyCheck,
  currentPrivacy?: (on: Key, includeGone?: boolean) => TargetPrivacy,
  includeGone = false,
): boolean {
  if (hasFiles) {
    const fileRow = look.get(registeredFiles, row.on as FileKey);
    if (fileRow && fileRow.$.private !== row.$.private) return false;
  }
  if (currentPrivacy) {
    const scope = currentPrivacy(row.on, includeGone);
    return scope !== "unknown" && matchesScope(scope, row);
  }
  if (privacy) {
    const resolved = privacy(row.on, look as Eye);
    return typeof resolved === "string" && resolved !== "unknown" && matchesScope(resolved, row);
  }
  return false;
}

function deletedByLifecycle(look: Look, row: Thread): boolean {
  const devices = Object.keys(row.covered);
  if (!devices.length) return false;
  const acts = new Set<string>();
  for (const move of look.all(moves)) {
    if (move.action === "delete" && move.taken.includes(row.thread)) acts.add(move.$.made.act);
  }
  if (!acts.size) return false;
  return devices.every(device => {
    const stamp = look.wrote(threads, row.thread, "covered", device);
    return !!stamp && acts.has(stamp.act);
  });
}

export interface CommentReferenceOptions {
  readonly creditOf: (by: By) => AuthorCredit;
  readonly privacy?: PrivacyCheck | undefined;
  readonly currentPrivacy?: ((on: Key, includeGone?: boolean) => TargetPrivacy) | undefined;
}

export function commentReferences(context: Context, options: CommentReferenceOptions): References {
  let hasFiles = false;
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    const matches = new Set<string>(keys);

    if (action === "restore") {
      for (const row of look.all(threads)) {
        if (!row.on || !matches.has(row.on)) continue;
        const view = readThread(look, row.thread);
        if (!view.deletedThread) continue;
        if (!deletedByLifecycle(look, row)) continue;
        const okScope = scopeFits(row, look, hasFiles, options.privacy, options.currentPrivacy);
        found.push({
          id: row.thread,
          title: threadTitle(view.visible),
          files: [row.on as FileKey],
          revisions: [row.$.revision],
          stays: row.$.open.length ? stay.open : !okScope ? commentRefusals.private : null,
          take(tx, choice) {
            if (choice !== "restore") throw new Refusal("not-allowed", stay.archive);
            if (tx.need(threads, row.thread).$.revision !== row.$.revision) throw changed();
            tx.do(restoreThread, { thread: row.thread });
          },
        });
      }
      return found;
    }

    for (const row of look.all(threads)) {
      if (!row.on || !matches.has(row.on)) continue;
      const view = readThread(look, row.thread);
      if (!view.thread) continue;
      const title = threadTitle(view.visible);
      if (action === "archive") {
        found.push({
          id: row.thread,
          title,
          files: [row.on as FileKey],
          revisions: [row.$.revision],
          stays: stay.archive,
          take() {
            throw new Refusal("not-allowed", stay.archive);
          },
        });
        continue;
      }
      const okScope = scopeFits(row, look, hasFiles, options.privacy, options.currentPrivacy, true);
      const problem = checkDeleteThreadRight(row, view.visible, look.by, options.creditOf(look.by));
      found.push({
        id: row.thread,
        title,
        files: [row.on as FileKey],
        revisions: [row.$.revision, ...view.visible.map(c => c.$.revision)],
        stays: row.$.open.length ? stay.open
          : !okScope ? commentRefusals.private
          : problem ? commentRefusals[problem]
          : null,
        take(tx, choice) {
          if (choice !== "delete") throw new Refusal("not-allowed", stay.archive);
          if (tx.need(threads, row.thread).$.revision !== row.$.revision) throw changed();
          tx.do(deleteThread, { thread: row.thread });
        },
      });
    }
    return found;
  };
}
