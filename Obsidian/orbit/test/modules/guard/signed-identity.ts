import { identityChanged, identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";
import type { SigningWorld } from "../../kit/world/platform/keys.ts";

export function stubIdentityModule(world: SigningWorld): Module {
  const of = contract({
    id: "identity",
    fixed: true,
    name: { en: "Identity", zh: "身份" },
    what: { en: "Stub identity for risk tests", zh: "风险测试身份桩" },
    points: [identityReads],
    signals: [identityChanged],
    gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
  });
  return {
    of,
    load: async () => ({
      default: implement(of, context => {
        const reads: IdentityReads = {
          here: () => ({
            device: context.device, key: null, code: null, person: context.me, called: context.me, name: context.me,
            agents: [], sure: true, restoredConflict: false, stoppedBy: [], stoppedKeys: [], waiting: 0, others: [],
          }),
          localAgents: () => [],
          owner: () => null,
          byline: () => ({ name: "", person: null, agent: null, sure: "open", you: false }),
          who: id => id,
          author: wrote => wrote.by?.person ?? null,
          mine: () => [context.me],
          places: () => [],
          verify: async () => ({ ok: false, why: "stub" } as never),
          isHere: () => false,
          answers: () => false,
          mayAsk: async () => ({ ok: false, why: "stub" } as never),
          vouches: (key, _, person) => world.vouches(key, person),
        };
        return { gives: { "identity.reads": reads } };
      }),
    }),
  };
}
