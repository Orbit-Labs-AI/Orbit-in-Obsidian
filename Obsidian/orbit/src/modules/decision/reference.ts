import { localRights, type Known } from "../../contracts/access.ts";
import {
  archiveDecision, decisions, deleteDecision, restoreDecision, updateDecision,
  type Decision, type DecisionKey,
} from "../../contracts/decision.ts";
import type { FileKey } from "../../contracts/document.ts";
import { fileReferences, type References } from "../../contracts/reference.ts";
import { Refusal, type Context, type Look } from "../../kernel/index.ts";
import type { Who } from "./poll.ts";
import { mayChangeDecision } from "./write.ts";

export function decisionReferences(context: Context, who?: Who): References {
  const actorFor = (eye: Look) => ({ ...eye.by, ...localRights(context, eye.by), now: context.now(), restores: false });
  const known = (before: Decision, eye: Look): Known<typeof decisions> => ({
    before,
    wrote: (field, member) => eye.wrote(decisions, before.key, field, member),
  });
  const otherFor = (eye: Look) => (of: typeof decisions, key: DecisionKey) => {
    const before = eye.get(of, key);
    return before ? { before } : null;
  };

  return fileReferences(context, {
    collection: decisions,
    filesOf: row => row.related.filter((key): key is FileKey => key.startsWith("file:")),
    titleOf: row => row.question,
    isArchived: row => row.archived,
    keyOf: row => row.key,
    mayRestore: (look, row) => mayChangeDecision({ is: "restore", ...known(row, look) }, actorFor(look), who),
    mayAct: (look, row, action) => action === "delete"
      ? mayChangeDecision({ is: "delete", ...known(row, look) }, actorFor(look), who)
      : mayChangeDecision({ is: "change", ...known(row, look), field: "archived", new: true, other: otherFor(look) }, actorFor(look), who),
    onRestore: (tx, row) => { tx.do(restoreDecision, { decisions: [row.key] }); },
    onTake: (tx, row, choice) => { tx.do(choice === "archive" ? archiveDecision : deleteDecision, { decisions: [row.key] }); },
    onAttach: (tx, row, from: FileKey, to: FileKey) => {
      const permission = mayChangeDecision({
        is: "change", ...known(row, tx.visible), field: "related",
        new: row.related.map(key => key === from ? to : key),
        other: otherFor(tx.visible),
      }, actorFor(tx.visible), who);
      if (!permission.yes) throw new Refusal(permission.code, permission.says);
      tx.do(updateDecision, { decision: row.key, set: { related: { remove: [from], add: [to] } } });
    },
  });
}
