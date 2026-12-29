import type { ItemLook, ItemRule, ItemTalk } from "../../contracts/comment.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import { concernOf, messages, replyWaits, waitOf, type MessageKey } from "../../contracts/message.ts";
import type { Context, Key } from "../../kernel/index.ts";
import { mineOf } from "./words.ts";

export interface AnswerDeps {
  readonly context: Context;
  readonly identity: () => IdentityReads | undefined;
}

export function messageAnswers({ context, identity }: AnswerDeps): ItemRule {
  return {
    of(item: Key, look: ItemLook): ItemTalk {
      if (!item.startsWith("message:")) return { is: "missing" };
      const key = item as MessageKey;
      const mine = mineOf(context.workspace.kind, look.by.person, identity());
      const row = look.get(messages, key);
      if (row) {
        const concerned = concernOf(row, look.by, mine) !== null
          || (context.workspace.kind === "team" && !look.by.agent && look.get(replyWaits, waitOf(key, look.by.person))?.status !== undefined);
        if (!concerned) return { is: "missing" };
        return { is: "open", private: Boolean(row.$.private) };
      }
      if (look.fate(messages, key) === "deleted") {
        const deleted = context.deleted(messages, key);
        if (deleted && concernOf(deleted, look.by, mine) === null) return { is: "missing" };
        return { is: "deleted" };
      }
      return { is: "missing" };
    },
  };
}
