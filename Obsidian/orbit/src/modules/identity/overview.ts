import { devices, identityChanged, known, page } from "../../contracts/identity.ts";
import type { IdentityReads } from "../../contracts/identity.ts";
import type { Line, Name, Stay } from "../../kernel/index.ts";
import { asWritten, type Words } from "../../ui/index.ts";
import { pending, type Unanswered } from "./status.ts";
import { deviceLabel, W } from "./words.ts";

const named = ([zh, en]: Words): Name => ({ zh, en });

export function drawOverview(reads: IdentityReads, unanswered: Unanswered) {
  return (stay: Stay, show: (lines: readonly Line[]) => void) => {
    const render = () => {
      const info = reads.here(), asks = pending(info, unanswered);
      show([
        ...asks ? [{ kind: "todo", id: "identity.pending", says: named(asks), act: { opens: page, name: named(W.review) } } as const] : [],
        {
          kind: "item",
          id: "identity.this",
          icon: "laptop",
          name: named(deviceLabel(info.name, W.thisDevice)),
          beside: named(W.thisDevice),
          opens: { opens: page, name: named(W.manageDevices) },
        },
        ...info.agents.map(agent => ({
          kind: "item",
          id: `identity.agent.${agent.id}`,
          icon: "sparkles",
          name: named(asWritten(agent.name)),
          ...info.key && agent.answers && { beside: named(W.agentOn) },
          opens: { opens: page, name: named(W.manageAgents) },
        } as const)),
        { kind: "act", id: "identity.open-page", act: { opens: page, name: named(W.openPage) } },
      ]);
    };
    render();
    stay.on(identityChanged, render);
    stay.live(known, {}, render);
    stay.live(devices, {}, render);
  };
}
