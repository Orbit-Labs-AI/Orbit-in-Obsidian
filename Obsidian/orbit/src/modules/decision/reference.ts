import { localRights, type Known } from "../../contracts/access.ts";
import {
  archiveDecision, decisions, deleteDecision, restoreDecision, updateDecision,
  type Decision, type DecisionKey,
} from "../../contracts/decision.ts";
import { fileRegister, registeredFiles, type FileKey } from "../../contracts/document.ts";
import type { Reference, References } from "../../contracts/reference.ts";
import { Refusal, type Context, type Look } from "../../kernel/index.ts";
import type { Who } from "./poll.ts";
import { mayChangeDecision } from "./write.ts";

const stay = {
  archived: { en: "Already archived.", zh: "已经归档。" },
  open: { en: "Two versions of it wait for a choice.", zh: "有两个版本等待选择。" },
  shared: { en: "Another note uses it too.", zh: "还有其他笔记关联它。" },
  scope: { en: "Stored in a different privacy scope than this note.", zh: "这条记录的私密范围与这篇笔记不同。" },
  outdated: { en: "Something changed since the preview. Look at it again.", zh: "预览之后内容有变化，请重新查看。" },
};

const changed = () => new Refusal("outdated", stay.outdated);

function filesOf(row: Decision): FileKey[] {
  return row.related.filter((key): key is FileKey => key.startsWith("file:"));
}

function scopeMismatch(look: Look, files: readonly FileKey[], isPrivate: boolean): boolean {
  for (const file of files) {
    const row = look.get(registeredFiles, file);
    if (row && row.$.private !== isPrivate) return true;
  }
  return false;
}

export function decisionReferences(context: Context, who?: Who): References {
  let hasFiles = false;
  context.defer(context.items(fileRegister, items => { hasFiles = items.length > 0; }));

  return (keys, look, action) => {
    const found: Reference[] = [];
    if (!keys.length) return found;
    const actorFor = (eye: Look) => ({ ...eye.by, ...localRights(context, eye.by), now: context.now(), restores: false });
    const actor = actorFor(look);
    const known = (before: Decision, eye = look): Known<typeof decisions> => ({
      before, wrote: (field, member) => eye.wrote(decisions, before.key, field, member),
    });
    const matches = new Set<string>(keys);

    if (action === "restore") {
      const owned = [...look.deletedOf(decisions)];
      const trash = owned.length ? owned : [...context.deletedOf(decisions)].filter(row => look.fate(decisions, row.key) === "deleted");
      const candidates = [
        ...trash.map(row => ({ row, gone: true })),
        ...[...look.all(decisions)].filter(row => row.archived).map(row => ({ row, gone: false })),
      ];
      for (const { row, gone } of candidates) {
        const matched = filesOf(row).filter(file => matches.has(file));
        if (!matched.length) continue;
        const allowed = mayChangeDecision({ is: "restore", ...known(row) }, actor, who);
        found.push({
          id: row.key,
          title: { en: row.question, zh: row.question },
          files: matched,
          revisions: [row.$.revision],
          stays: !allowed.yes ? allowed.says
            : row.$.open.length ? stay.open
            : hasFiles && scopeMismatch(look, matched, row.$.private) ? stay.scope
            : null,
          take(tx) {
            const now = gone ? tx.deleted(decisions, row.key) : tx.get(decisions, row.key);
            if (!now || now.$.revision !== row.$.revision) throw changed();
            tx.do(restoreDecision, { decisions: [row.key] });
          },
        });
      }
      return found;
    }

    const other = (of: typeof decisions, key: DecisionKey) => {
      const before = look.get(of, key);
      return before ? { before } : null;
    };
    for (const row of look.all(decisions)) {
      const allFiles = filesOf(row);
      const matched = allFiles.filter(file => matches.has(file));
      if (!matched.length) continue;
      const allowed = action === "delete"
        ? mayChangeDecision({ is: "delete", ...known(row) }, actor, who)
        : mayChangeDecision({ is: "change", ...known(row), field: "archived", new: true, other }, actor, who);
      found.push({
        id: row.key,
        title: { en: row.question, zh: row.question },
        files: matched,
        revisions: [row.$.revision],
        stays: !allowed.yes ? allowed.says
          : row.archived ? stay.archived
          : row.$.open.length ? stay.open
          : hasFiles && scopeMismatch(look, matched, row.$.private) ? stay.scope
          : allFiles.some(file => !matches.has(file)) ? stay.shared
          : null,
        take(tx, choice) {
          if (tx.need(decisions, row.key).$.revision !== row.$.revision) throw changed();
          tx.do(choice === "archive" ? archiveDecision : deleteDecision, { decisions: [row.key] });
        },
        attach(tx, from, to) {
          if (tx.need(decisions, row.key).$.revision !== row.$.revision) throw changed();
          const permission = mayChangeDecision({
            is: "change", ...known(row, tx.visible), field: "related", new: row.related.map(key => key === from ? to : key), other,
          }, actorFor(tx.visible), who);
          if (!permission.yes) throw new Refusal(permission.code, permission.says);
          tx.do(updateDecision, { decision: row.key, set: { related: { remove: [from], add: [to] } } });
        },
      });
    }
    return found;
  };
}
