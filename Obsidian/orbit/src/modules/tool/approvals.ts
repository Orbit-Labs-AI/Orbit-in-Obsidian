import { approvals, type Approval, type Outsider, type Reason } from "../../contracts/tool.ts";
import { Refusal, type Look, type Tx } from "../../kernel/index.ts";

type Decision = Approval["decision"];

interface Scope {
  readonly agent: string;
  readonly operation: string;
  readonly place?: string | undefined;
  readonly conversation?: string | undefined;
  readonly origin?: Outsider["way"] | undefined;
}

export function reasonsFor(look: Pick<Look, "all">, scope: Scope, required: readonly Reason[]): Reason[] {
  const reasons = new Set(required);
  if (scope.origin === "link") reasons.add("link");
  for (const { decision: { agent, rule } } of look.all(approvals)) {
    if (agent !== scope.agent) continue;
    if (rule.kind === "private") {
      if (scope.conversation && rule.conversation === scope.conversation) reasons.delete("private");
    } else if (rule.operation === scope.operation) {
      if (rule.kind === "ask") reasons.add("kind");
      else if (scope.place && rule.place === scope.place) reasons.delete(rule.kind);
    }
  }
  return [...reasons];
}

const valid = (value: string) => !!value && value === value.trim() && !/[\p{Cc}\p{Cf}]/u.test(value);

export const approvalOperations = {
  createApproval(tx: Tx, decision: Decision) {
    if (!valid(decision.agent) || !Object.values(decision.rule).every(valid)) {
      throw new Refusal("invalid", { zh: "请指定 Agent 和这条规则适用的范围。", en: "Name the agent and where this rule applies." });
    }
    for (const row of tx.all(approvals)) {
      if (row.decision.agent === decision.agent && JSON.stringify(row.decision.rule) === JSON.stringify(decision.rule)) return;
    }
    tx.create(approvals, { decision });
  },
  deleteApproval(tx: Tx, { approval }: Pick<Approval, "approval">) {
    if (tx.get(approvals, approval)) tx.delete(approvals, approval);
  },
};
