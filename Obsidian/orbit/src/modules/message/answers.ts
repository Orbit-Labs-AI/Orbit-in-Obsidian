import type { ItemLook, ItemRule, ItemTalk } from "../../contracts/comment-items.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { messages, type MessageKey } from "../../contracts/message.ts";
import type { Context, Key } from "../../kernel/index.ts";
import { provenBy } from "./proof.ts";
import { messageConcern, mineOf } from "./words.ts";

export interface AnswerDeps {
  readonly context: Context;
  readonly identity: () => IdentityReads | undefined;
}

export function messageAnswers({ context, identity }: AnswerDeps): ItemRule {
  return {
    of(item: Key, look: ItemLook): ItemTalk {
      if (!item.startsWith("message:")) return { is: "missing" };
      const key = item as MessageKey;
      const alone = context.workspace.kind === "solo";
      const idReads = identity();
      const mine = mineOf(context.workspace.kind, look.by.person, idReads);
      const waitCounts = (wait: import("../../contracts/message.ts").ReplyWait) => provenBy(idReads, context.workspace.kind, wait);
      const row = look.get(messages, key);
      if (row) {
        if (messageConcern(row, look.by, mine, look, alone, waitCounts) === null) return { is: "missing" };
        return { is: "open", private: Boolean(row.$.private) };
      }
      if (look.fate(messages, key) === "deleted") {
        const deleted = context.deleted(messages, key);
        if (deleted && messageConcern(deleted, look.by, mine, look, alone, waitCounts) === null) return { is: "missing" };
        return { is: "deleted" };
      }
      return { is: "missing" };
    },
  };
}
