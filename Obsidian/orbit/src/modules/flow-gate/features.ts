import type { Feature } from "../../shared/registry.ts";

export const features = [
  { id: "flow-gate.enforce", code: "src/modules/flow-gate/index.ts#default", zh: "关口始终生效", en: "Gates stay enforced", what: "Projects bound to a flow template keep their task completion, project close and note publishing gates enforced even when the flow module is switched off. Human-only steps, non-approval steps, open conflicts and agents cannot be waived.", platforms: "all" },
] as const satisfies readonly Feature[];
