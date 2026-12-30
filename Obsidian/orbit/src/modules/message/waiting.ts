import { decisions, type DecisionKey } from "../../contracts/decision.ts";
import { act, openItem } from "../../contracts/detail.ts";
import { pagePrivacy, registeredFiles, type FileKey, type FileRegister } from "../../contracts/document.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { limits as inboxLimits, readMarkState, type Found, type Markable, type MarkState, type MarkTarget, type WaitingSource } from "../../contracts/inbox.ts";
import { coSenderConfirmOf, coSenderConfirms, coSenderKey, itemsOf, markedAs, messages, replyWaits, standsUntil, waitOf, type Concern, type Message, type MessageKey, type Mine } from "../../contracts/message.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import type { By, Context, Eye, Key } from "../../kernel/index.ts";
import { authorOf, writtenAt } from "../../shared/author.ts";
import { classifyTarget } from "../../shared/privacy.ts";
import { proofNeedsSign, proofOf, provenBy, provenStamps } from "./proof.ts";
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

export function waitsInInbox(
  row: Message,
  by: By,
  mine: Mine,
  look: Pick<Eye, "get">,
  alone: boolean,
  concern: Concern | null,
  state: Pick<MarkState, "read" | "away">,
  proof?: { readonly identity?: IdentityReads | undefined; readonly workspace: "solo" | "team" },
): boolean {
  if (concern !== "to-me") return false;
  if (row.$.made.old && !row.asWritten?.late) return false;
  if (row.asWritten && !row.asWritten.sure) return false;
  if (state.away) return false;
  if (!state.read) return true;
  if (alone) return false;
  const proven = proof ? (stamps: readonly Message["$"]["made"][], privateRow?: boolean) => provenStamps(proof.identity, proof.workspace, stamps, privateRow) : undefined;
  if (!by.agent) {
    const wait = look.get(replyWaits, waitOf(row.message, by.person));
    if (wait?.status === "waiting" && (!proven || proven([wait.$.made, wait.$.last], wait.$.private))) return true;
  }
  return (row.coSenders ?? []).some(one => {
    const matches = by.agent
      ? one.to === "agent" && mine(one.person, row.$.made) && one.agent === by.agent.id
      : one.to === "person" && mine(one.person, row.$.made);
    if (!matches) return false;
    const confirm = look.get(coSenderConfirms, coSenderConfirmOf(row.message, coSenderKey(one)));
    return !confirm || confirm.confirmed !== true || Boolean(proven && !proven([confirm.$.made, confirm.$.last], confirm.$.private));
  });
}

export function waitingMessages({ context, register, identity }: WaitingDeps): WaitingSource {
  return {
    read(look: Eye) {
      const alone = context.workspace.kind === "solo";
      const idReads = identity();
      const mine = mineOf(context.workspace.kind, look.by.person, idReads);
      const waitCounts = (wait: import("../../contracts/message.ts").ReplyWait) => provenBy(idReads, context.workspace.kind, wait);
      const proofCheck = { identity: idReads, workspace: context.workspace.kind };
      const reg = register();
      const entries: Found[] = [];

      for (const row of look.all(messages)) {
        const concern = messageConcern(row, look.by, mine, look, alone, waitCounts);
        const { entry, round } = markedAs(row.message);
        const state = readMarkState(look, entry, round, look.by, alone, Boolean(row.$.private));
        if (!waitsInInbox(row, look.by, mine, look, alone, concern, state, proofCheck)) continue;
        const proof = proofOf(row.$.made, { workspace: context.workspace.kind, private: row.$.private, identity: idReads });
        const author = proofNeedsSign(proof) ? null : authorOf(row.$.made);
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
        const waitCounts = (wait: import("../../contracts/message.ts").ReplyWait) => provenBy(identity(), context.workspace.kind, wait);
        if (messageConcern(row, look.by, mine, look, alone, waitCounts) === null) continue;
        found.push({ entry, round, private: Boolean(row.$.private) });
      }
      return found;
    },
    opens: ({ item }) => act(openItem, { item }, []),
  };
}
