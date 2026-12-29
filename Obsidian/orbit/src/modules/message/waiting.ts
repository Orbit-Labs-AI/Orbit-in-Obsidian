import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { act, openItem } from "../../contracts/detail.ts";
import { pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { limits as inboxLimits, readMarkState, type Found, type Markable, type MarkTarget, type WaitingSource } from "../../contracts/inbox.ts";
import { coSenderConfirmOf, coSenderConfirms, coSenderKey, itemsOf, markedAs, messages, replyWaits, standsUntil, waitOf, type MessageKey, type Mine } from "../../contracts/message.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import type { Context, Eye, Key } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { classifyTarget } from "../../shared/privacy.ts";
import { bodyStart, clip, messageConcern, mineOf, noteTitle } from "./words.ts";

export interface WaitingDeps {
  readonly context: Context;
  readonly register: () => FileRegister | undefined;
  readonly identity: () => IdentityReads | undefined;
}

function whereOf(keys: readonly Key[], look: Eye, context: Context, reg: FileRegister | undefined): string | null {
  for (const item of keys) {
    if (item.startsWith("file:")) {
      const fileKey = item as FileKey;
      const row = look.get(registeredFiles, fileKey);
      if (row?.$.private) continue;
      const info = reg?.about(fileKey, look);
      if (info?.is === "here" && !info.private && classifyTarget(context.workspace, reg, fileKey, undefined, look) === "shared") {
        return clip(noteTitle(info.path), inboxLimits.title);
      }
      if (row && !row.gone && pagePrivacy(context.workspace, row.path) === "shared") {
        return clip(noteTitle(row.path), inboxLimits.title);
      }
      continue;
    }
    if (item.startsWith("task:")) {
      const task = look.get(tasks, item as TaskKey);
      if (task && !task.$.private) return clip(task.title, inboxLimits.title);
      continue;
    }
    if (item.startsWith("decision:")) {
      const decision = look.get(decisions, item as DecisionKey);
      if (decision && !decision.$.private) return clip(decision.question, inboxLimits.title);
    }
  }
  return null;
}

const isMessageKey = (value: string): value is MessageKey => value.startsWith("message:");

export function waitingMessages({ context, register, identity }: WaitingDeps): WaitingSource {
  return {
    read(look: Eye) {
      const alone = context.workspace.kind === "solo";
      const mine = mineOf(context.workspace.kind, look.by.person, identity());
      const reg = register();
      const now = context.now();
      const entries: Found[] = [];

      for (const row of look.all(messages)) {
        if (messageConcern(row, look.by, mine, look, alone) !== "to-me") continue;
        if (row.$.made.old && !row.asWritten?.late) continue;
        if (row.asWritten && !row.asWritten.sure) continue;
        if (standsUntil(row) <= now) continue;
        const { entry, round } = markedAs(row.message);
        const state = readMarkState(look, entry, round, look.by, alone, Boolean(row.$.private));
        const waitingReply = !alone && !look.by.agent && look.get(replyWaits, waitOf(row.message, look.by.person))?.status === "waiting";
        const pendingCoSender = !alone && (row.coSenders ?? []).some(one => {
          const matches = look.by.agent
            ? one.to === "agent" && mine(one.person, row.$.made) && one.agent === look.by.agent.id
            : one.to === "person" && mine(one.person, row.$.made);
          if (!matches) return false;
          return look.get(coSenderConfirms, coSenderConfirmOf(row.message, coSenderKey(one)))?.confirmed !== true;
        });
        if (state.away) continue;
        if (state.read && !waitingReply && !pendingCoSender) continue;
        const author = authorOf(row.$.made);
        const snippet = bodyStart(row);
        entries.push({
          entry,
          round,
          kind: "message",
          item: row.message,
          title: clip(row.title, inboxLimits.title),
          line: snippet ? clip(snippet, inboxLimits.line) : null,
          where: whereOf(itemsOf(row), look, context, reg),
          since: writtenAt(row.$.made),
          due: null,
          from: row.automatic ? null : author ? { person: author.person, agent: author.agent?.id ?? null } : null,
          revision: row.$.revision,
          private: Boolean(row.$.private),
        });
      }

      return { entries };
    },
    resolve(look: Eye, wanted: readonly MarkTarget[]) {
      const alone = context.workspace.kind === "solo";
      const now = context.now();
      let mine: Mine | undefined;
      const found: Markable[] = [];
      for (const { entry, round } of wanted) {
        if (round !== "sent" || !entry.startsWith("message/")) continue;
        const key = entry.slice("message/".length);
        if (!isMessageKey(key)) continue;
        const row = look.get(messages, key);
        if (!row) continue;
        if (row.asWritten && !row.asWritten.sure) continue;
        if (standsUntil(row) <= now) continue;
        mine ??= mineOf(context.workspace.kind, look.by.person, identity());
        if (messageConcern(row, look.by, mine, look, alone) === null) continue;
        found.push({ entry, round, private: Boolean(row.$.private) });
      }
      return found;
    },
    opens: ({ item }) => act(openItem, { item }, []),
  };
}
