import { guardGit, type GitMaintainerSnapshot, type GuardGit, type SignerLedger, type TeamChecks } from "../../../src/contracts/guard-team.ts";
import { identityChanged, identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { contract, give, implement, offer, type Module } from "../../../src/kernel/index.ts";
import type { SigningWorld } from "../../kit/world/signing-world.ts";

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

export function fakeGuardGit(snapshot: GitMaintainerSnapshot | SignerLedger): ReturnType<typeof offer> {
  let checks: TeamChecks;
  const service: GuardGit = {
    ...("head" in snapshot && { bind: (next: TeamChecks) => { checks = next; } }),
    replayMaintainers: async () => "head" in snapshot ? (await checks.inspect(snapshot)).roster : snapshot,
    signerStatus: async () => ({ state: "off", pinned: null, required: false, candidates: [], untrustedKeys: [], signing: { key: "", unavailable: true, retryAt: null } }),
    verifyTeamFile: async path => ({ path, headBlob: "a".repeat(40), sha256: "1".repeat(64), trusted: !path.startsWith("Config/"), unverifiable: false, reason: path.startsWith("Config/") ? "untrusted" : "ok", author: "gh-alice" }),
    syncPreCommitHook: async () => ({ status: "skipped" }),
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
  };
  return offer(guardGit, service);
}

export const verifiedGit = (...maintainers: string[]) => fakeGuardGit({ verified: true, genesis: "a".repeat(40), maintainers, diverged: false, terms: [] });
