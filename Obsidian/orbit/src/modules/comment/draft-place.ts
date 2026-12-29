import {
  comments, openNew, openThread, selections, visibleThread,
  type CommentKey, type ItemRule, type SelectionKey, type ThreadKey,
} from "../../contracts/comment.ts";
import { pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { DraftKey, DraftPlaceCode } from "../../contracts/editor.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { Refusal, type Context, type Key, type Name, type Stay } from "../../kernel/index.ts";
import { noteTitle } from "../../shared/path.ts";
import { screens } from "../../ui/host.ts";
import { matchesScope, type CurrentPrivacy, type PrivacyCheck } from "./privacy.ts";
import { taskBarrier } from "./rules.ts";

export interface CommentDraftPlaceEnv {
  readonly context: Context;
  readonly currentPrivacy?: CurrentPrivacy | undefined;
  readonly privacy?: PrivacyCheck | undefined;
  readonly register: () => FileRegister | undefined | Promise<FileRegister | undefined>;
  readonly registerNow: () => FileRegister | undefined;
  readonly itemRule: (kind: string) => Promise<ItemRule | undefined>;
  readonly itemRuleNow: (kind: string) => ItemRule | undefined;
}

interface TargetInfo {
  readonly title: string;
  readonly scope: "shared" | "private";
  readonly writable: boolean;
}

const FALLBACKS: Readonly<Record<string, Name>> = {
  reply: { zh: "回复", en: "Reply" },
  on: { zh: "评论", en: "Comment" },
  new: { zh: "评论", en: "Comment" },
  edit: { zh: "修改评论", en: "Edit comment" },
};

export function commentDraftPlace(env: CommentDraftPlaceEnv): DraftPlaceCode {
  const { context, currentPrivacy, privacy, register, registerNow, itemRule, itemRuleNow } = env;
  let liveStay: Stay | undefined;
  const speaker = () => (liveStay ??= context.has(screens) ? context.use(screens).stay(context.signal) : undefined) ?? context.own;
  context.defer(() => { liveStay = undefined; });

  const parse = (parts: DraftKey) => {
    if (parts.length < 4 || parts[0] !== "comment") return null;
    const [, person, kind, id] = parts;
    if (!person || !kind || !id || person !== context.me) return null;
    if (kind !== "on" && kind !== "new" && kind !== "reply" && kind !== "edit") return null;
    return { kind, id };
  };

  const resolveSync = (on: Key, reg: FileRegister | undefined, scopeHint?: "shared" | "private" | "unknown", rule?: ItemRule): TargetInfo | null => {
    const scope = scopeHint ?? currentPrivacy?.(on, "content", context);
    if (scope === "unknown") return null;
    if (on.startsWith("file:")) {
      const file = on as FileKey;
      if (reg) {
        const info = reg.about(file, context);
        if (info.is !== "here" || !info.path) return null;
        const resolvedScope = scope ?? reg.privacy(info.path, context);
        if (resolvedScope === "unknown") return null;
        return { title: noteTitle(info.path), scope: resolvedScope, writable: true };
      }
      const row = context.get(registeredFiles, file);
      if (row) {
        if (row.gone) return null;
        const resolvedScope = scope ?? pagePrivacy(context.workspace, row.path);
        if (resolvedScope === "unknown") return null;
        return { title: noteTitle(row.path), scope: resolvedScope, writable: true };
      }
      const raw = context.nameOf(on);
      if (raw && raw !== on) return { title: raw, scope: scope ?? "shared", writable: true };
      return null;
    }
    if (on.startsWith("task:")) {
      const row = context.get(tasks, on as TaskKey);
      if (!row || taskBarrier(context.workspace, on as TaskKey, row)) return null;
      return { title: row.title, scope: scope ?? (row.$.private ? "private" : "shared"), writable: true };
    }
    const colon = on.indexOf(":");
    if (colon <= 0) return null;
    const activeRule = rule ?? itemRuleNow(on.slice(0, colon));
    if (activeRule) {
      const talk = activeRule.of(on, context);
      if (talk.is === "missing" || talk.is === "deleted" || !("private" in talk)) return null;
      const raw = context.nameOf(on);
      return { title: raw && raw !== on ? raw : "", scope: talk.private ? "private" : "shared", writable: talk.is === "open" };
    }
    const raw = context.nameOf(on);
    return raw && raw !== on ? { title: raw, scope: scope ?? "shared", writable: true } : null;
  };

  const resolveAsync = async (on: Key): Promise<TargetInfo | null> => {
    const reg = await register();
    const scope = privacy ? await privacy(on, context as never, "content") : currentPrivacy?.(on, "content", context);
    const colon = on.indexOf(":");
    const rule = !on.startsWith("file:") && !on.startsWith("task:") && colon > 0 ? await itemRule(on.slice(0, colon)) : undefined;
    return resolveSync(on, reg, scope, rule);
  };

  const format = (kind: "on" | "new" | "reply" | "edit", title: string): Name => {
    if (!title) return FALLBACKS[kind]!;
    if (kind === "reply") return { zh: `回复 · ${title}`, en: `Reply in ${title}` };
    if (kind === "edit") return { zh: `修改评论 · ${title}`, en: `Edit comment in ${title}` };
    return { zh: `评论 · ${title}`, en: `Comment on ${title}` };
  };

  return {
    name(parts) {
      const parsed = parse(parts);
      if (!parsed) return undefined;
      const reg = registerNow();
      if (parsed.kind === "reply") {
        const thread = visibleThread(context, parsed.id as ThreadKey);
        if (!thread) return FALLBACKS.reply;
        const target = resolveSync(thread.on, reg);
        if (!target || !matchesScope(target.scope, thread)) return FALLBACKS.reply;
        return format("reply", target.title);
      }
      if (parsed.kind === "on") {
        const target = resolveSync(parsed.id as Key, reg);
        return target ? format("on", target.title) : FALLBACKS.on;
      }
      if (parsed.kind === "new") {
        const row = context.get(selections, parsed.id as SelectionKey);
        if (!row || row.$.made.by?.person !== context.me || !row.file) return FALLBACKS.new;
        const target = resolveSync(row.file, reg);
        return target ? format("new", target.title) : FALLBACKS.new;
      }
      const comment = context.get(comments, parsed.id as CommentKey);
      const thread = comment?.thread ? visibleThread(context, comment.thread) : undefined;
      if (!comment || !thread) return FALLBACKS.edit;
      const target = resolveSync(thread.on, reg);
      if (!target || !matchesScope(target.scope, thread)) return FALLBACKS.edit;
      return format("edit", target.title);
    },
    async open(parts) {
      const parsed = parse(parts);
      if (!parsed) return false;
      try {
        if (parsed.kind === "reply") {
          const thread = visibleThread(context, parsed.id as ThreadKey);
          if (!thread) return false;
          const target = await resolveAsync(thread.on);
          if (!target || !target.writable || !matchesScope(target.scope, thread)) return false;
          await speaker().call(openThread, { thread: thread.thread });
          return true;
        }
        if (parsed.kind === "on") {
          const target = await resolveAsync(parsed.id as Key);
          if (!target || !target.writable) return false;
          await speaker().call(openNew, { on: parsed.id as Key });
          return true;
        }
        if (parsed.kind === "new") {
          const row = context.get(selections, parsed.id as SelectionKey);
          if (!row || row.$.made.by?.person !== context.me || !row.file) return false;
          const target = await resolveAsync(row.file);
          if (!target || !target.writable) return false;
          await speaker().call(openNew, { on: row.file, selection: row.selection });
          return true;
        }
        const comment = context.get(comments, parsed.id as CommentKey);
        const thread = comment?.thread ? visibleThread(context, comment.thread) : undefined;
        if (!comment || !thread) return false;
        const target = await resolveAsync(thread.on);
        if (!target || !target.writable || !matchesScope(target.scope, thread)) return false;
        await speaker().call(openThread, { thread: thread.thread, comment: comment.comment });
        return true;
      } catch (error) {
        if (error instanceof Refusal) return false;
        throw error;
      }
    },
  };
}
