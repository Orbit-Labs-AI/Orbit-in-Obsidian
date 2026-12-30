import { approvals, deleteApproval, type Approval } from "../../../contracts/tool.ts";
import type { AnyOperation, Key, Line, Lines, ModuleState, Name, Stay } from "../../../kernel/index.ts";
import { operationsMap } from "./list.ts";
import { agentLabel, clipText } from "./words.ts";

const DEFAULT_SOLO: Name = {
  zh: "能撤销的修改直接执行，随时可以撤销。以下几类先问你：归档、删除或恢复笔记，改动编辑规则、限额和重要设置，无法撤销的修改，把内容发到 Orbit 之外，以及来自外部链接的修改。批准、结论和锁定笔记只能由人来做。",
  en: "Changes that can be undone go ahead, with Undo at hand. Agents ask you first before they archive, delete or restore notes, change edit rules, limits or important settings, make changes that can’t be undone, send anything outside Orbit, or make a change that comes from an external link. Only people approve, conclude and lock notes.",
};

const DEFAULT_TEAM: Name = {
  zh: "能撤销的修改直接执行，随时可以撤销。以下几类先问你：归档、删除或恢复笔记，改动编辑规则、限额和重要设置，无法撤销的修改，把内容发到 Orbit 之外，读过私密内容后写入共享内容，以及来自外部链接的修改。投票、批准、结论和锁定笔记只能由人来做。",
  en: "Changes that can be undone go ahead, with Undo at hand. Agents ask you first before they archive, delete or restore notes, change edit rules, limits or important settings, make changes that can’t be undone, send anything outside Orbit, write to shared content after reading private content, or make a change that comes from an external link. Only people vote, approve, conclude and lock notes.",
};

const RESTORE_DEFAULT: Name = { zh: "恢复默认", en: "Restore default" };
const ASK_AGAIN: Name = { zh: "以后先问我", en: "Ask again" };

function placeLabel(stay: Stay, raw: string): string {
  if (raw.includes(":")) {
    const named = stay.nameOf(raw as Key);
    if (named && named !== raw) return clipText(named, 40);
  }
  return clipText(raw, 40);
}

function describeApproval(
  row: Approval,
  stay: Stay,
  operations: ReadonlyMap<string, AnyOperation>,
): { readonly name: Name; readonly beside: Name; readonly action: Name } {
  const { agent, rule } = row.decision;
  const [agentZh, agentEn] = agentLabel(agent);
  if (rule.kind === "private") {
    return {
      name: { zh: "私密内容写入", en: "Sharing private reads" },
      beside: {
        zh: `${agentZh} · 本次对话已同意`,
        en: `${agentEn} · Allowed for this conversation`,
      },
      action: ASK_AGAIN,
    };
  }
  const op = operations.get(rule.operation);
  const opName: Name = op ? op.name : { zh: rule.operation, en: rule.operation };
  if (rule.kind === "ask") {
    return {
      name: opName,
      beside: {
        zh: `${agentZh} · 每次先问我`,
        en: `${agentEn} · Ask me first`,
      },
      action: RESTORE_DEFAULT,
    };
  }
  const place = placeLabel(stay, rule.place);
  return {
    name: opName,
    beside: {
      zh: `${agentZh} · 已在“${place}”记住同意`,
      en: `${agentEn} · Allowed in “${place}”`,
    },
    action: ASK_AGAIN,
  };
}

function sortApprovals(rows: readonly Approval[]): readonly Approval[] {
  return [...rows].sort((a, b) => {
    const aFirst = a.decision.agent === "alphaino" ? 0 : 1;
    const bFirst = b.decision.agent === "alphaino" ? 0 : 1;
    if (aFirst !== bFirst) return aFirst - bFirst;
    const byAgent = a.decision.agent.localeCompare(b.decision.agent);
    if (byAgent !== 0) return byAgent;
    const byKind = a.decision.rule.kind.localeCompare(b.decision.rule.kind);
    if (byKind !== 0) return byKind;
    return a.approval.localeCompare(b.approval);
  });
}

export function drawApprovalsPart(seedOperations?: () => ReadonlyMap<string, AnyOperation>): Lines {
  return (stay, show) => {
    let operations: ReadonlyMap<string, AnyOperation> = seedOperations?.() ?? new Map();
    let rows: readonly Approval[] = [...stay.all(approvals)];

    const emit = () => {
      const lines: Line[] = [
        {
          kind: "row",
          id: "tool.approvals.default",
          name: { zh: "什么时候先问你", en: "When agents ask first" },
          what: stay.workspace.kind === "team" ? DEFAULT_TEAM : DEFAULT_SOLO,
        },
      ];
      for (const row of sortApprovals(rows)) {
        const shown = describeApproval(row, stay, operations);
        lines.push({
          kind: "item",
          id: `tool.approval.${row.approval}`,
          name: shown.name,
          beside: shown.beside,
          acts: [
            {
              by: deleteApproval,
              input: { approval: row.approval },
              expect: row.$.revision,
              icon: "rotate-ccw",
              name: shown.action,
            },
          ],
        });
      }
      show(lines);
    };

    emit();

    const stopApprovals = stay.live(approvals, {}, next => {
      rows = next;
      emit();
    });
    const stopModules = stay.modules((parts: readonly ModuleState[]) => {
      operations = operationsMap(parts);
      emit();
    });

    return () => {
      stopApprovals();
      stopModules();
    };
  };
}
