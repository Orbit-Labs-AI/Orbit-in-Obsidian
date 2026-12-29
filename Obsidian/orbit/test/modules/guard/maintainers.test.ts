import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert";
import { describe, test } from "node:test";
import {
  contract, give, implement, list, maybe, named, offer, one, operation, Refusal, shape, text, view, writes,
  type Module, type Revision, type Screen, type Setup, type Stamp, type Stay, type When,
} from "../../../src/kernel/index.ts";
import { privateFolder as privateRoot } from "../../../src/shared/orbit-root.ts";
import { pathPrivacy, privateFolder, setupFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import {
  approvePluginBuild, guardGit, handOverMaintainers, heldConfig, importMaintainers, maintainerRoster, maintainers, maintainersChanged, updateProtectedPaths,
  type GitMaintainerSnapshot, type GuardGit, type Maintainers, type TeamChecks,
} from "../../../src/contracts/guard-team.ts";
import { identityChanged, identityReads, type IdentityReads, type Wrote } from "../../../src/contracts/identity.ts";
import { replay, samePeople, changesIn, changesFrom, judgeTermRole, type MaintainerWrite } from "../../../src/modules/guard/replay.ts";
import {
  TEAM_ROSTER_KEY, applyHandover, checkMaintainerRecord, normalizeLogin, normalizePerson, resolveRoster,
} from "../../../src/modules/guard/authority.ts";
import { createMaintainersPart } from "../../../src/modules/guard/maintainers.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { SigningWorld } from "../../kit/world/platform/keys.ts";
import { Device, World, seeded } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Pages } from "../../ui/shell/pages.ts";
import { modules } from "../../../src/modules/index.ts";
import { oldKinds } from "../../../src/contracts/old-records.ts";
import { Hub } from "../../kit/world/carriers.ts";
import * as rules from "../../../src/modules/identity/rules.ts";
import type { Card, ThisDevice } from "../../../src/contracts/identity.ts";
import { device as thisDeviceOf } from "../../../src/platform/host/device.ts";
import { projection } from "../../../src/platform/host/storage.ts";
import { Judge } from "../../../src/modules/access/judge.ts";

const reason = (wanted: string) => (error: unknown): boolean => {
  strictEqual((error as Refusal).reason, wanted, String(error));
  return true;
};

class WorkspaceDevice extends Device {
  readonly #kind: "solo" | "team";
  readonly #role?: When["role"];
  readonly #services: readonly (readonly [any, unknown])[];
  constructor(
    world: World,
    modules: readonly Module[],
    person: string,
    kind: "solo" | "team",
    options: { role?: When["role"]; services?: readonly (readonly [any, unknown])[] } = {},
  ) {
    super(world, modules, person, world instanceof SigningWorld ? { keys: world.keys(person) } : {});
    this.#kind = kind;
    this.#role = options.role;
    this.#services = options.services ?? [];
  }
  override setup(): Setup {
    return {
      ...super.setup(),
      workspace: this.#kind === "team" ? { kind: "team", name: "Studio" } : { kind: "solo", name: "Mine" },
      ...(this.#role ? { environment: { role: this.#role } } : {}),
      services: [...(super.setup().services ?? []), ...this.#services],
    };
  }
}

function fakeIdentityModule(options: {
  mine?: () => readonly string[];
  author?: (wrote: Wrote) => string | null;
} = {}): { module: Module; trigger(): void } {
  let emitChanged: (() => void) | undefined;
  const idContract = contract({
    id: "identity", fixed: true,
    name: { en: "Identity", zh: "身份" },
    what: { en: "Test identity stub", zh: "测试身份桩" },
    points: [identityReads],
    signals: [identityChanged],
    gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
  });
  const mod: Module = {
    of: idContract,
    load: async () => ({
      default: implement(idContract, (context, caller) => {
        emitChanged = () => context.emit(identityChanged, null, caller);
        const reads: IdentityReads = {
          here: () => ({
            device: context.device, key: null, code: null, person: context.me, called: context.me, name: context.me,
            agents: [], sure: true, restoredConflict: false, stoppedBy: [], stoppedKeys: [], waiting: 0, others: [],
          }),
          localAgents: () => [],
          owner: () => null,
          byline: () => ({ name: "", person: null, agent: null, sure: "open", you: false }),
          who: id => id,
          author: wrote => options.author ? options.author(wrote) : (wrote.by?.person ?? null),
          mine: () => options.mine ? options.mine() : [context.me],
          places: () => [],
          verify: async () => ({ ok: false, why: "stub" } as never),
          isHere: () => false,
          answers: () => false,
          mayAsk: async () => ({ ok: false, why: "stub" } as never),
          vouches: key => !!key,
        };
        return { gives: { "identity.reads": reads } };
      }),
    }),
  };
  return { module: mod, trigger: () => emitChanged?.() };
}

const seedRosterOp = operation({
  id: "guard.test-seed-roster", feature: "guard.maintainer-chain", does: "write", agent: "may",
  name: { en: "Seed roster", zh: "写入测试维护者名单" },
  what: { en: "Test helper to seed maintainerRoster.", zh: "用于测试写入维护者名单。" },
  input: shape({
    administrator: maybe(text(120)),
    members: list(text(120), 100),
    written: list(text(120), 100),
    logins: named(text(120), 100, text(80)),
    source: one("store", "git", "old"),
  }),
  output: shape({ ok: text(10) }),
  writes: [writes(maintainerRoster, { create: true, fields: ["members", "administrator", "written", "logins", "source"] })],
  says: (_, lang) => lang === "zh" ? "写入测试名单" : "Seed test roster",
});

const txProbeOp = operation({
  id: "guard.test-tx-probe", feature: "guard.maintainer-chain", does: "write", agent: "may",
  name: { en: "Probe maintains inside tx", zh: "在事务内读取维护者" },
  what: { en: "Mutates maintainerRoster and checks maintains() before commit.", zh: "在事务提交前修改名单并检查 maintains()。" },
  input: shape({ target: text(80), remove: text(80) }),
  output: shape({ before: text(10), during: text(10) }),
  writes: [writes(maintainerRoster, { create: true, fields: ["members", "written"] })],
  says: (_, lang) => lang === "zh" ? "在事务内检查维护者" : "Probe maintainers in tx",
});

const maintOnlyView = view({
  id: "guard.test-maint-view", feature: "guard.maintainer-chain", icon: "shield", place: "main",
  when: { workspace: "team", role: "maintainer" },
  name: { en: "Maintainer view", zh: "维护者视图" },
});

function makeGuardTestModule(options: {
  onMaintViewAbort?: () => void;
  knownPeople?: (person: string) => boolean;
} = {}): {
  module: Module;
  getApi(): Maintainers | undefined;
  snapshot(): ReturnType<ReturnType<typeof createMaintainersPart>["snapshot"]> | undefined;
  refreshGit(): Promise<void>;
  getStats(): { txProbeBefore?: boolean | null; txProbeDuring?: boolean | null };
} {
  let api: Maintainers | undefined;
  let getSnap: (() => ReturnType<ReturnType<typeof createMaintainersPart>["snapshot"]>) | undefined;
  let refresh: (() => Promise<void>) | undefined;
  const stats: { txProbeBefore?: boolean | null; txProbeDuring?: boolean | null } = {};
  const modContract = contract({
    id: "guard", fixed: true,
    name: { en: "Protection", zh: "保护" },
    what: { en: "Team maintainers and protection.", zh: "团队维护者与保护。" },
    collections: [maintainerRoster],
    points: [maintainers],
    signals: [maintainersChanged],
    operations: { handOverMaintainers, seedRosterOp, txProbeOp },
    gives: [
      give(maintainers, { id: "guard.maintainers", feature: "guard.maintainer-chain", data: {} }),
      maintOnlyView,
    ],
  });
  const mod: Module = {
    of: modContract,
    load: async () => ({
      default: implement(modContract, (context, caller) => {
        const part = createMaintainersPart({
          ...context,
          reviewTeamWrites: judge => context.reviewTeamWrites(write => (write.operation === seedRosterOp.id || write.operation === txProbeOp.id) ? write.local || !!write.signedBy : judge(write)),
        }, caller, { knownPerson: options.knownPeople });
        api = part.maintainers;
        getSnap = part.snapshot;
        refresh = part.refreshGit;
        return {
          operations: {
            handOverMaintainers: part.handOver,
            seedRosterOp: (tx, input) => {
              const existing = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
              if (existing) {
                const add = input.members.filter(m => !existing.members.includes(m));
                const remove = existing.members.filter(m => !input.members.includes(m));
                tx.change(maintainerRoster, TEAM_ROSTER_KEY, {
                  members: { add, remove, order: [...input.members] },
                  written: [...input.written],
                  logins: input.logins,
                  source: input.source,
                });
              } else tx.create(maintainerRoster, input, { key: TEAM_ROSTER_KEY });
              return { ok: "yes" };
            },
            txProbeOp: (tx, { target, remove }) => {
              const before = part.maintainers.maintains(target);
              const existing = tx.get(maintainerRoster, TEAM_ROSTER_KEY);
              if (existing) {
                const next = existing.members.filter(m => m !== remove);
                tx.change(maintainerRoster, TEAM_ROSTER_KEY, {
                  members: { remove: [remove], order: next },
                  written: next,
                });
              }
              const during = part.maintainers.maintains(target);
              stats.txProbeBefore = before;
              stats.txProbeDuring = during;
              return { before: String(before), during: String(during) };
            },
          },
          gives: {
            "guard.maintainers": part.maintainers,
            "guard.test-maint-view": (_screen: Screen, stay: Stay) => {
              stay.signal.addEventListener("abort", () => options.onMaintViewAbort?.(), { once: true });
            },
          },
        };
      }),
    }),
  };
  return { module: mod, getApi: () => api, snapshot: () => getSnap?.(), refreshGit: () => refresh ? refresh() : Promise.resolve(), getStats: () => stats };
}

function fakeGitService(snapshots: () => Promise<GitMaintainerSnapshot>, methods: Partial<GuardGit> = {}): { service: ReturnType<typeof offer>; calls(): number } {
  let count = 0;
  const impl: GuardGit = {
    replayMaintainers: async () => { count++; return snapshots(); },
    signerStatus: async () => { throw new Error("unused"); },
    verifyTeamFile: async () => { throw new Error("unused"); },
    syncPreCommitHook: async () => { throw new Error("unused"); },
    checkBinaryAttributes: async () => [],
    sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    ...methods,
  };
  return { service: offer(guardGit, impl), calls: () => count };
}

describe("guard-team G1: replay and historical terms (ported from dev.23)", () => {
  const FIRST = "first";
  const sorted = (list: readonly string[]) => [...list].sort().join(" ");
  const without = (list: readonly string[], others: readonly string[]) => list.filter(n => !others.includes(n));

  test("replay preserves all dev.23 handover, concurrent add/remove, mutual removal and member-refusal stories", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers"] }, () => {
    // 1. Handover meets offline edit by former maintainer -> handover stays in force
    {
      const parents = new Map<string, string[]>([
        ["start", []], ["handover", ["start"]], ["other", ["start"]], ["joined", ["other", "handover"]],
      ]);
      const writes = new Map<string, MaintainerWrite | null>([
        ["start", { author: "maint", names: ["maint"], isSigned: true, isMerge: false }],
        ["handover", { author: "maint", names: ["dave"], isSigned: true, isMerge: false }],
        ["other", { author: "maint", names: ["maint"], isSigned: true, isMerge: false }],
        ["joined", { author: "maint", names: ["dave"], isSigned: true, isMerge: true }],
      ]);
      const res = replay({ order: ["start", "handover", "other", "joined"], parents }, "start", sha => writes.get(sha) ?? null);
      strictEqual(sorted(res.lists.get("joined")!), "dave");
    }

    // 2. Somebody taken on while the taker was concurrently removed stays in charge
    {
      const parents = new Map<string, string[]>([
        ["start", []], ["off", ["start"]], ["late", ["start"]], ["joined", ["late", "off"]],
      ]);
      const writes = new Map<string, MaintainerWrite | null>([
        ["start", { author: "maint", names: ["maint", "carol"], isSigned: true, isMerge: false }],
        ["off", { author: "maint", names: ["maint"], isSigned: true, isMerge: false }],
        ["late", { author: "carol", names: ["maint", "carol", "erin"], isSigned: true, isMerge: false }],
        ["joined", { author: "carol", names: ["maint", "carol", "erin"], isSigned: true, isMerge: true }],
      ]);
      const res = replay({ order: ["start", "off", "late", "joined"], parents }, "start", sha => writes.get(sha) ?? null);
      strictEqual(sorted(res.lists.get("joined")!), "erin maint");
    }

    // 3. Two maintainers take each other off concurrently -> both stay in charge, never empty
    {
      const parents = new Map<string, string[]>([
        ["start", []], ["one", ["start"]], ["other", ["start"]], ["joined", ["other", "one"]],
      ]);
      const writes = new Map<string, MaintainerWrite | null>([
        ["start", { author: "maint", names: ["maint", "carol"], isSigned: true, isMerge: false }],
        ["one", { author: "maint", names: ["maint"], isSigned: true, isMerge: false }],
        ["other", { author: "carol", names: ["carol"], isSigned: true, isMerge: false }],
        ["joined", { author: "carol", names: ["carol"], isSigned: true, isMerge: true }],
      ]);
      const res = replay({ order: ["start", "one", "other", "joined"], parents }, "start", sha => writes.get(sha) ?? null);
      strictEqual(sorted(res.lists.get("joined")!), "carol maint");
    }

    // 4. Both maintainers step down at the same time -> both stay in charge
    {
      const parents = new Map<string, string[]>([
        ["start", []], ["one", ["start"]], ["other", ["start"]], ["joined", ["other", "one"]],
      ]);
      const writes = new Map<string, MaintainerWrite | null>([
        ["start", { author: "maint", names: ["maint", "carol"], isSigned: true, isMerge: false }],
        ["one", { author: "maint", names: ["carol"], isSigned: true, isMerge: false }],
        ["other", { author: "carol", names: ["maint"], isSigned: true, isMerge: false }],
        ["joined", { author: "carol", names: ["maint"], isSigned: true, isMerge: true }],
      ]);
      const res = replay({ order: ["start", "one", "other", "joined"], parents }, "start", sha => writes.get(sha) ?? null);
      strictEqual(sorted(res.lists.get("joined")!), "carol maint");
    }

    // 5. Member writes herself into list or removes a maintainer -> ignored
    {
      const parents = new Map<string, string[]>([["start", []], ["hers", ["start"]], ["unsigned", ["start"]]]);
      const writes = new Map<string, MaintainerWrite | null>([
        ["start", { author: "maint", names: ["maint", "dave"], isSigned: true, isMerge: false }],
        ["hers", { author: "mallory", names: ["maint", "mallory"], isSigned: true, isMerge: false }],
        ["unsigned", { author: "maint", names: ["maint"], isSigned: false, isMerge: false }],
      ]);
      const res = replay({ order: ["start", "hers", "unsigned"], parents }, "start", sha => writes.get(sha) ?? null);
      strictEqual(sorted(res.lists.get("hers")!), "dave maint");
      strictEqual(sorted(res.lists.get("unsigned")!), "dave maint");
    }

    // 6. Last maintainer tries to empty, delete, or corrupt list -> stays in charge
    {
      const parents = new Map<string, string[]>([["start", []], ["none", ["start"]], ["gone", ["start"]], ["broken", ["start"]]]);
      const writes = new Map<string, MaintainerWrite | null>([
        ["start", { author: "maint", names: ["maint"], isSigned: true, isMerge: false }],
        ["none", { author: "maint", names: [], isSigned: true, isMerge: false }],
        ["gone", { author: "maint", names: undefined, isSigned: true, isMerge: false }],
        ["broken", { author: "maint", names: null, isSigned: true, isMerge: false }],
      ]);
      const res = replay({ order: ["start", "none", "gone", "broken"], parents }, "start", sha => writes.get(sha) ?? null);
      strictEqual(sorted(res.lists.get("none")!), "maint");
      strictEqual(sorted(res.lists.get("gone")!), "maint");
      strictEqual(sorted(res.lists.get("broken")!), "maint");
    }
  });

  test("replay randomized DAG invariants hold across 40 seeded histories and topological orderings", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers"] }, () => {
    const PEOPLE = ["maint", "carol", "dave", "erin", "mallory", "bob"];
    for (let seed = 1; seed <= 40; seed++) {
      const rand = seeded(seed * 7919);
      const bool = (p: number) => rand() < p;
      const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
      const int = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));
      const commits = new Map<string, { sha: string; author: string; from: string[]; text: string[] | null | undefined; isSigned: boolean; touches: boolean; below: Set<string> }>();
      const textOf = (sha: string) => commits.get(sha)!.text;
      const belowOf = (sha: string) => commits.get(sha)!.below;
      const commit = (author: string, from: string[], written: string[] | null | undefined, isSigned = true) => {
        const sha = commits.size ? `c${commits.size}` : FIRST;
        commits.set(sha, {
          sha, author, from, text: written, isSigned,
          touches: !from.length || from.some(p => String(textOf(p)) !== String(written)),
          below: new Set([sha, ...from.flatMap(p => [...belowOf(p)])]),
        });
        return sha;
      };
      const some = (share: number) => PEOPLE.filter(() => bool(share));
      let team = commit("maint", [], [...new Set(["maint", ...some(0.3)])]);
      const devices = Array.from({ length: 4 }, () => ({ owner: bool(0.7) ? pick(textOf(FIRST)!) : pick(PEOPLE), at: team }));
      const mutate = (list: string[] | null | undefined): string[] | null | undefined => {
        const roll = rand();
        if (roll < 0.08) return [];
        if (roll < 0.14) return null;
        if (roll < 0.2) return undefined;
        const base = list ?? [];
        return [...new Set([...base.filter(() => bool(0.75)), ...(bool(0.5) ? without(some(0.25), base) : [])])];
      };
      const share = (d: { owner: string; at: string }) => {
        if (belowOf(d.at).has(team)) team = d.at;
        else if (belowOf(team).has(d.at)) d.at = team;
        else {
          const merged = bool(0.3) ? mutate(textOf(team)) : textOf(d.at);
          team = d.at = commit(d.owner, [d.at, team], merged, !bool(0.1));
        }
      };
      for (let step = int(3, 12); step > 0; step--) {
        const d = pick(devices);
        if (bool(0.35)) share(d);
        else d.at = commit(d.owner, [d.at], mutate(textOf(d.at)), !bool(0.1));
      }
      for (const d of devices) share(d);

      const parents = new Map([...commits.values()].map(c => [c.sha, c.from]));
      const writeAt = (sha: string): MaintainerWrite | null => {
        const c = commits.get(sha)!;
        return c.touches ? { author: c.author, names: c.text, isSigned: c.isSigned, isMerge: c.from.length > 1 } : null;
      };
      const res = replay({ order: [...commits.keys()], parents }, FIRST, writeAt);
      for (const c of commits.values()) {
        const list = res.lists.get(c.sha)!;
        ok(list.length > 0, `seed ${seed} ${c.sha}: never empty`);
        if (c.from.length === 1 && c.touches) {
          const may = res.lists.get(c.from[0]!)!.includes(c.author) && c.isSigned;
          if (!may) strictEqual(sorted(list), sorted(res.lists.get(c.from[0]!)!), `seed ${seed} ${c.sha}: unauthorized edit changes nobody`);
        }
      }
      // Verify topological-order invariance with a second valid order
      const alt: string[] = [];
      const seen = new Set<string>();
      const remaining = [...commits.keys()];
      while (remaining.length) {
        const ready = remaining.filter(sha => parents.get(sha)!.every(p => seen.has(p)));
        const chosen = ready[ready.length - 1]!;
        alt.push(chosen);
        seen.add(chosen);
        remaining.splice(remaining.indexOf(chosen), 1);
      }
      const resAlt = replay({ order: alt, parents }, FIRST, writeAt);
      ok(samePeople(res.lists.get(team)!, resAlt.lists.get(team)!), `seed ${seed}: order invariant`);
    }
  });

  test("changesIn and judgeTermRole answer 3-valued historical authority accurately without guessing", { tags: ["guard.maintainer-chain"] }, () => {
    const version = (sha: string, ms: string[], ...before: string[][]) => ({ sha, maintainers: ms, before });
    const c1 = "a".repeat(40), c2 = "b".repeat(40), c3 = "c".repeat(40);
    deepStrictEqual(
      changesIn([version(c1, ["maint", "carol"]), version(c2, ["maint", "dave"], ["maint", "carol"]), version(c3, ["maint", "dave"], ["maint", "dave"])]),
      [{ commit: c2, roles: { dave: false, carol: true } }],
    );
    deepStrictEqual(
      changesIn([version(c2, ["maint", "dave"], ["maint", "carol"], ["maint", "dave"])]),
      [{ commit: c2, roles: { dave: null, carol: null } }],
    );
    ok(changesFrom([{ commit: c2, roles: { carol: true, dave: null } }]));
    strictEqual(changesFrom([{ commit: "short", roles: { carol: true } }]), null);

    // Unread terms -> null for anyone whose role changed, true for never-changed maintainer, false for never-maintainer
    const terms = [{ commit: c2, roles: { carol: false, erin: true } }];
    strictEqual(judgeTermRole(terms, new Map(), ["maint", "carol"], false, "maint", "act1"), true);
    strictEqual(judgeTermRole(terms, new Map(), ["maint", "carol"], false, "carol", "act1"), null);
    strictEqual(judgeTermRole(terms, new Map(), ["maint", "carol"], false, "erin", "act1"), null);
    strictEqual(judgeTermRole(terms, new Map(), ["maint", "carol"], false, "bob", "act1"), false);

    // Once read, per-term history distinguishes maintainer -> member -> maintainer
    const lines = new Map([["carol", new Map<string, boolean | null>([["act-first", true], ["act-between", false], ["act-again", true]])]]);
    strictEqual(judgeTermRole(terms, lines, ["maint", "carol"], true, "carol", "act-first"), true);
    strictEqual(judgeTermRole(terms, lines, ["maint", "carol"], true, "carol", "act-between"), false);
    strictEqual(judgeTermRole(terms, lines, ["maint", "carol"], true, "carol", "act-again"), true);
  });
});

describe("guard-team G1: authority, recordRule and #8496 asks defaults", () => {
  test("handover refuses empty list, unverified state, non-maintainer, and unknown person", { tags: ["guard.hand-over-maintainers"] }, () => {
    const emptyAbout = {
      of: maintainerRoster.id,
      revision: "" as Revision,
      open: [] as const,
      private: false,
      made: { act: "d1.1", n: 1, device: "d1" },
      last: { act: "d1.1", n: 1, device: "d1" },
    };
    const verified = resolveRoster({
      roster: TEAM_ROSTER_KEY, administrator: null, founding: null,
      members: ["alice"],
      written: ["alice"],
      terms: {},
      logins: {},
      genesis: null,
      source: "store",
      $: emptyAbout,
    });
    strictEqual(verified.verified, true);
    // Refuses empty list
    let caught: unknown;
    try { applyHandover(verified, { remove: ["alice"] }, "alice"); } catch (e) { caught = e; }
    ok(caught instanceof Refusal && caught.reason === "empty");

    // Refuses unverified state (null never counts as maintainer)
    const unverified = resolveRoster(undefined);
    strictEqual(unverified.verified, null);
    caught = undefined;
    try { applyHandover(unverified, { add: ["bob"] }, "alice"); } catch (e) { caught = e; }
    ok(caught instanceof Refusal && caught.reason === "unverified");

    // Refuses non-maintainer
    caught = undefined;
    try { applyHandover(verified, { add: ["bob"] }, "bob"); } catch (e) { caught = e; }
    ok(caught instanceof Refusal && caught.reason === "denied");

    // Refuses unknown person when validator rejects
    caught = undefined;
    try { applyHandover(verified, { add: ["ghost"] }, "alice", p => p === "alice"); } catch (e) { caught = e; }
    ok(caught instanceof Refusal && caught.reason === "unknown-person");

    // Succeeds when handing over to a successor
    const handed = applyHandover(verified, { add: ["dave"], remove: ["alice"] }, "alice");
    deepStrictEqual(handed.members, ["dave"]);
    strictEqual(handed.diverged, false);

    // Normalizers
    strictEqual(normalizeLogin("  Alice-GH  "), "alice-gh");
    strictEqual(normalizePerson("  alice "), "alice");
  });

  test("checkMaintainerRecord guards guard.maintainers via access.record-rules semantics", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers"] }, () => {
    const memberActor = { person: "bob", device: "d1", maintains: false, solo: false, now: 1, restores: false };
    const maintActor = { person: "alice", device: "d1", maintains: true, solo: false, now: 1, restores: false };
    const soloActor = { person: "me", device: "d1", maintains: false, solo: true, now: 1, restores: false };
    const existing = {
      roster: TEAM_ROSTER_KEY, administrator: null, founding: null, members: ["alice"], written: ["alice"], terms: {}, logins: {}, genesis: null, source: "store" as const,
      $: {
        of: maintainerRoster.id,
        revision: "" as Revision,
        open: [] as const,
        private: false,
        made: { act: "d1.1", n: 1, device: "d1" },
        last: { act: "d1.1", n: 1, device: "d1" },
      },
    };

    strictEqual(checkMaintainerRecord({ is: "delete", key: TEAM_ROSTER_KEY, before: existing }, maintActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "members", old: ["alice"], new: ["alice", "bob"], before: existing }, memberActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "members", old: ["alice"], new: [], before: existing }, maintActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "written", old: ["alice"], new: [], before: existing }, maintActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["alice"], written: [] } }, maintActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "members", old: ["alice"], new: ["dave"], before: existing }, maintActor).yes, true);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: [] } }, maintActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["alice"] } }, maintActor, resolveRoster(existing)).yes, true);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["me"] } }, soloActor).yes, true);

    const gitFounding = resolveRoster(undefined, { verified: true, genesis: "a".repeat(40), maintainers: ["alice", "bob"], diverged: false, terms: [] });
    const ghAlice = { person: "gh-alice", device: "d1", maintains: true, solo: false, now: 1, restores: false };
    const ghBob = { person: "gh-bob", device: "d2", maintains: true, solo: false, now: 1, restores: false };
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["alice"], written: ["alice"], logins: { alice: "alice" }, genesis: null, source: "old" } }, maintActor).yes, true);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-alice", "gh-bob"], written: ["gh-alice", "gh-bob"], logins: { alice: "gh-alice", bob: "gh-bob" }, genesis: null, source: "old" } }, ghAlice, gitFounding).yes, true);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-bob"], written: ["gh-bob"], logins: { bob: "gh-bob" }, genesis: null, source: "old" } }, ghBob, gitFounding).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-bob", "gh-mallory"], written: ["gh-bob", "gh-mallory"], logins: { alice: "gh-mallory", bob: "gh-bob" }, genesis: null, source: "old" } }, ghBob, gitFounding).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-alice", "gh-bob", "gh-eve"], written: ["gh-alice", "gh-bob", "gh-eve"], logins: { alice: "gh-alice", bob: "gh-bob" }, genesis: null, source: "old" } }, ghBob, gitFounding).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { administrator: "gh-bob", members: ["gh-alice", "gh-bob"], written: ["gh-alice", "gh-bob"], logins: { alice: "gh-alice", bob: "gh-bob" }, genesis: null, source: "old" } }, ghBob, gitFounding).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-alice", "gh-bob"], written: ["gh-alice", "gh-bob"], logins: { alice: "gh-alice", bob: "gh-bob" }, genesis: "b".repeat(40), source: "old" } }, ghBob, gitFounding).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-alice", "gh-bob"], written: ["gh-alice", "gh-bob"], logins: { alice: "gh-alice", bob: "gh-bob" }, genesis: null, source: "store" } }, ghBob, gitFounding).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["eve"], written: ["eve"], logins: { eve: "eve" }, genesis: null, source: "old" } }, maintActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["alice"], written: ["alice"], logins: { alice: "alice" }, genesis: null, source: "old" } }, memberActor).yes, false);
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["alice"], written: ["alice"], logins: { alice: "alice" }, genesis: null, source: "old" } }, { ...maintActor, agent: { id: "helper" } }).yes, false);
    const divergedFounding = resolveRoster(undefined, { verified: true, genesis: "a".repeat(40), maintainers: ["alice", "bob"], diverged: true, terms: [] });
    strictEqual(checkMaintainerRecord({ is: "create", key: TEAM_ROSTER_KEY, set: { members: ["gh-alice", "gh-bob"], written: ["gh-alice", "gh-bob"], logins: { alice: "gh-alice", bob: "gh-bob" }, genesis: null, source: "old" } }, ghAlice, divergedFounding).yes, false);

    const twoMaint = { ...existing, administrator: "alice", members: ["alice", "bob"], written: ["alice", "bob"], terms: { "t1": { at: "2026-01-01T00:00:00.000Z", before: ["alice"], after: ["alice", "bob"] } } };
    const bobMaint = { person: "bob", device: "d2", maintains: true, solo: false, now: 2, restores: false };
    const validEntry = { at: "2026-01-02T00:00:00.000Z", before: ["alice", "bob"], after: ["alice", "bob"], erased: [{ act: "dev.1", sum: "a".repeat(64) }] };
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "terms", old: twoMaint.terms, new: { ...twoMaint.terms, "erased:d2": validEntry }, before: twoMaint }, bobMaint).yes, true);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "terms", old: twoMaint.terms, new: { "erased:d2": validEntry }, before: twoMaint }, bobMaint).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "terms", old: twoMaint.terms, new: { ...twoMaint.terms, "erased:d2": { ...validEntry, after: ["bob"] } }, before: twoMaint }, bobMaint).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "terms", old: twoMaint.terms, new: { ...twoMaint.terms, "erased:d2": validEntry }, before: twoMaint }, { ...bobMaint, agent: { id: "alphaino" } }).yes, false);
    strictEqual(checkMaintainerRecord({ is: "change", key: TEAM_ROSTER_KEY, field: "terms", old: twoMaint.terms, new: { ...twoMaint.terms, "erased:d2": validEntry }, before: twoMaint }, memberActor).yes, false);
  });

  test("guard.private-folder defaults to none without blocking while still holding unreadable legacy null (#8496)", { tags: ["guard.private-folder"] }, () => {
    strictEqual(privateFolder.normal, "");
    strictEqual(pathPrivacy("Notes/hello.md", { folder: privateFolder.normal, ignored: false }), "shared");
    strictEqual(pathPrivacy("私有/secret.md", { folder: privateFolder.normal, ignored: false }), "private");
    strictEqual(pathPrivacy("Private/secret.md", { folder: privateFolder.normal, ignored: false }), "private");
    strictEqual(pathPrivacy("Notes/hello.md", { folder: null, ignored: false }), "unknown");
  });
});

test("guard.private-folder setup and undecided text describe unconfirmed choices, not only a legacy file", { tags: ["guard.private-folder"] }, () => {
  for (const lang of ["en", "zh"] as const) {
    for (const text of [privateFolder.says.undecided[lang], setupFolder.says[lang]]) {
      ok(!text.includes(lang === "zh" ? "旧保护清单" : "legacy protection"), text);
      ok(/暂缓|暂不发送/.test(text) || /sending is paused/.test(text), text);
    }
    ok(/暂缓/.test(privateFolder.what.zh) && privateFolder.what.zh.includes("冲突"));
    ok(/sending pauses/i.test(privateFolder.what.en) && privateFolder.what.en.includes("conflict"));
  }
});

describe("guard-team G1: live Orbit integration, transactions, multi-device mutual removal, unverified & host role", () => {
  test("solo workspace: maintains(me) is true for identity.mine(), false for others, 0 Git calls, host role is maintainer", { tags: ["guard.maintainer-chain"] }, async () => {
    const world = new World(201);
    const id = fakeIdentityModule({ mine: () => ["me", "old:personal:me"] });
    const guard = makeGuardTestModule();
    const git = fakeGitService(async () => ({ verified: true, genesis: "a".repeat(40), maintainers: ["me"], diverged: false, terms: [] }));
    const mac = new WorkspaceDevice(world, [id.module, guard.module], "me", "solo", { services: [git.service] });
    const orbit = await mac.open();
    const stop = new AbortController();
    attachRole(orbit, stop.signal);
    await world.finish(orbit.part("identity").start());
    await world.finish(orbit.part("guard").start());
    await world.finish(orbit.still());

    const api = guard.getApi()!;
    strictEqual(api.maintains("me"), true);
    strictEqual(api.maintains("old:personal:me"), true);
    strictEqual(api.maintains("stranger"), false);
    strictEqual(api.maintained({ act: "d1.1", n: 1, device: "d1", by: { person: "me" } }), true);
    strictEqual(api.maintained({ act: "d2.1", n: 1, device: "d2", by: { person: "stranger" } }), false);
    deepStrictEqual([...api.people()].sort(), ["me", "old:personal:me"]);
    strictEqual(git.calls(), 0, "solo workspace never spawns Git maintainer replay");
    strictEqual(orbit.unmet({ role: "maintainer" }), undefined, "host sets role=maintainer alone");

    stop.abort();
    await mac.close();
  });

  test("team workspace: fail-closed when unverified/shallow, live role promotion & revocation, identical sync read inside tx", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers", "guard.unverified-device"] }, async () => {
    const world = new World(202);
    let gitState: GitMaintainerSnapshot = {
      verified: null,
      genesis: null,
      maintainers: [],
      diverged: false,
      terms: [],
      reason: { en: "Shallow clone", zh: "浅克隆" },
    };
    let maintViewAborted = false;
    const id = fakeIdentityModule();
    const guard = makeGuardTestModule({ onMaintViewAbort: () => { maintViewAborted = true; } });
    const git = fakeGitService(async () => gitState);
    const mac = new WorkspaceDevice(world, [id.module, guard.module], "alice", "team", { services: [git.service] });
    const orbit = await mac.open();
    const stop = new AbortController();
    attachRole(orbit, stop.signal);
    await world.finish(orbit.part("identity").start());
    await world.finish(orbit.part("guard").start());
    await world.finish(orbit.still());

    const api = guard.getApi()!;
    let watchFires = 0;
    const unwatch = api.watch(() => { watchFires++; });

    // 1. Fail-closed while unverified (shallow clone / no roster)
    strictEqual(api.maintains("alice"), null, "unverified device returns null, never true");
    strictEqual(api.maintained({ act: "d1.1", n: 1, device: "d1", by: { person: "alice" } }), null);
    deepStrictEqual(api.people(), []);
    strictEqual(orbit.unmet({ role: "maintainer" }), "role", "null never counts as maintainer in host role");

    // 2. Seed verified roster with Alice + Carol + legacy login mapping -> host promotes Alice to maintainer
    await world.finish(orbit.me.call(seedRosterOp, {
      members: ["alice", "carol"],
      written: ["alice", "carol"],
      logins: { "alice-gh": "alice" },
      source: "store",
    }));
    await world.finish(orbit.still());

    strictEqual(api.maintains("alice"), true);
    strictEqual(api.maintains("alice-gh"), true, "legacy confirmed login maps to maintainer");
    strictEqual(api.maintains("bob"), false);
    deepStrictEqual(api.people(), ["alice", "carol"]);
    ok(watchFires > 0, "watch fired when roster became verified");
    strictEqual(orbit.unmet({ role: "maintainer" }), undefined, "host updated role to maintainer");

    const ui = domHost(), pages = new Pages(orbit, ui.host);
    const closePage = pages.open(ui.win.document.createElement("div"), guard.module.of, maintOnlyView);
    await world.finish(orbit.still());
    strictEqual(maintViewAborted, false);

    // 3. Synchronous read inside tx is identical to before tx even while tx removes alice
    const probe = await world.finish(orbit.me.call(txProbeOp, { target: "alice", remove: "alice" }));
    strictEqual(probe.out.before, "true");
    strictEqual(probe.out.during, "true", "maintains() inside tx must match pre-tx state before commit");
    await world.finish(orbit.still());
    // After commit, alice is no longer maintainer and host revokes role + closes maintainer view
    strictEqual(api.maintains("alice"), false);
    strictEqual(orbit.unmet({ role: "maintainer" }), "role", "host revoked maintainer role after removal");
    strictEqual(maintViewAborted, true, "open maintainer-only view closed on role revocation");

    // Restore alice as maintainer via seed to test handOverMaintainers operation
    await world.finish(orbit.me.call(seedRosterOp, {
      members: ["alice"],
      written: ["alice"],
      logins: {},
      source: "store",
    }));
    await world.finish(orbit.still());
    strictEqual(orbit.unmet({ role: "maintainer" }), undefined);

    // Empty handover via operation is refused
    await rejects(
      world.finish(orbit.me.call(handOverMaintainers, { remove: ["alice"] }, { press: orbit.press() })),
      reason("empty"),
    );
    strictEqual(api.maintains("alice"), true);

    const read = orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!.$.last;
    const res = await world.finish(orbit.me.call(handOverMaintainers, { add: ["dave"], remove: ["alice"] }, { press: orbit.press() }));
    deepStrictEqual(res.out, { maintainers: ["dave"], diverged: false });
    await world.finish(orbit.still());
    strictEqual(api.maintains("dave"), true);
    strictEqual(api.maintains("alice"), false);
    strictEqual(orbit.unmet({ role: "maintainer" }), "role");

    // Historical maintained(wrote): alice's earlier act still counts as maintained, later act does not
    const firstAct = orbit.store.table(maintainerRoster).get(TEAM_ROSTER_KEY)!;
    ok(firstAct.members.includes("dave"));
    const earlierStamp: Stamp = { act: read.act, n: read.n, device: "d1", by: { person: "alice" } };
    const laterStamp: Stamp = { act: "later.99", n: 99, at: "2026-12-30T00:00:00.000Z", device: "d1", by: { person: "alice" } };
    strictEqual(api.maintained(laterStamp), false);
    strictEqual(api.maintained(earlierStamp), true, "persisted transition proves former maintainer rule written before handover");
    strictEqual(api.maintained({ act: "early.1", n: 1, at: "2026-12-28T00:00:00.000Z", device: "d1", by: { person: "alice" } }), false, "an act the handover did not pin counts as written after it, whatever its clock says");

    strictEqual(api.maintained({ act: "dave.undated", n: 1, device: "d2", by: { person: "dave" } }), true, "an act the appointment did not pin counts as written after it");
    strictEqual(api.maintained({ act: "dave.after", n: 2, at: "2026-12-30T00:00:00.000Z", device: "d2", by: { person: "dave" } }), true);

    unwatch();
    closePage();
    pages.end();
    ui.dispose();
    stop.abort();
    await mac.close();
  });

  test("a verified legacy maintainer can explicitly appoint the first administrator once, without changing membership", { tags: ["guard.hand-over-maintainers"] }, async () => {
    const world = new World(208), guard = makeGuardTestModule();
    const dev = new WorkspaceDevice(world, [fakeIdentityModule().module, guard.module], "bob", "team");
    const orbit = await dev.open();
    const stop = new AbortController();
    attachRole(orbit, stop.signal);
    try {
      await world.finish(orbit.part("guard").start());
      const members = ["alice", "bob"];
      await world.finish(orbit.me.call(seedRosterOp, { members, written: members, logins: {}, source: "old" }));
      await world.finish(orbit.still());
      const appoint = (input: { successor: string; add?: string[] }) =>
        world.finish(orbit.me.call(handOverMaintainers, input, { press: orbit.press() }));
      strictEqual(guard.getApi()!.administrator(), null);
      await rejects(appoint({ successor: "bob", add: ["charlie"] }), reason("denied"));
      const before = orbit.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
      const change = { is: "change", key: TEAM_ROSTER_KEY, before, field: "administrator", old: null, new: "alice" } as const;
      const by = { person: "bob", maintains: true, solo: false };
      strictEqual(checkMaintainerRecord(change, by).yes, true);
      strictEqual(checkMaintainerRecord({ ...change, new: "unknown" }, by).yes, false);
      await appoint({ successor: "alice" });
      await world.finish(orbit.still());
      strictEqual(guard.getApi()!.administrator(), "alice");
      deepStrictEqual(guard.getApi()!.people(), members);
      await rejects(appoint({ successor: "bob" }), reason("denied"));
    } finally {
      stop.abort();
      await dev.close();
    }
  });

  test("one verified administrator appoints several maintainers; a peer cannot take over, even through the record rule", { tags: ["guard.hand-over-maintainers"] }, async () => {
    const world = await SigningWorld.withPeople(206, ["alice", "bob"]), hub = new Hub(world);
    const alice = makeGuardTestModule(), bob = makeGuardTestModule();
    const first = new WorkspaceDevice(world, [fakeIdentityModule().module, alice.module], "alice", "team");
    const second = new WorkspaceDevice(world, [fakeIdentityModule().module, bob.module], "bob", "team");
    const a = await first.open(), b = await second.open();
    const stop = new AbortController();
    attachRole(a, stop.signal);
    attachRole(b, stop.signal);
    try {
      await world.finish(a.part("guard").start());
      await world.finish(a.me.call(seedRosterOp, { members: ["alice"], written: ["alice"], logins: {}, source: "old" }));
      await world.finish(a.still());
      await world.finish(a.me.call(handOverMaintainers, { add: ["bob", "carol"] }, { press: a.press() }));
      await world.finish(hub.meet(first, "sync"));
      await world.finish(hub.meet(second, "sync"));
      await world.finish(b.part("guard").start());
      await world.finish(b.still());
      deepStrictEqual(bob.getApi()!.people(), ["alice", "bob", "carol"]);
      await rejects(world.finish(b.me.call(handOverMaintainers, { remove: ["alice"] }, { press: b.press() })), reason("denied"));
      strictEqual(bob.getApi()!.administrator(), "alice");
      const before = b.me.get(maintainerRoster, TEAM_ROSTER_KEY)!;
      const change = { is: "change", key: TEAM_ROSTER_KEY, before, field: "administrator", old: "alice", new: "bob" } as const;
      strictEqual(checkMaintainerRecord(change, { person: "bob", maintains: true, solo: false }).yes, false);
      strictEqual(checkMaintainerRecord(change, { person: "alice", maintains: true, solo: false, agent: {} }).yes, false);
      strictEqual(resolveRoster({ ...before, administrator: null }).administrator, null);
      await world.finish(a.me.call(handOverMaintainers, { successor: "carol" }, { press: a.press() }));
      await world.finish(a.still());
      strictEqual(alice.getApi()!.administrator(), "carol");
      await rejects(world.finish(a.me.call(handOverMaintainers, { remove: ["bob"] }, { press: a.press() })), reason("denied"));
    } finally {
      stop.abort();
      await first.close();
      await second.close();
    }
  });

  test("legacy concurrent removals retain both maintainers on cold restart until the administrator confirms", { tags: ["guard.hand-over-maintainers", "guard.maintainer-chain"] }, async () => {
    const world = await SigningWorld.withPeople(203, ["alice", "bob", "carol"]);
    const hub = new Hub(world);
    const makeDev = (person: string) => {
      const id = fakeIdentityModule();
      const guard = makeGuardTestModule();
      const dev = new WorkspaceDevice(world, [id.module, guard.module], person, "team");
      return { dev, guard };
    };
    const alice = makeDev("alice"), carol = makeDev("carol"), bob = makeDev("bob");
    const oa = await alice.dev.open(), oc = await carol.dev.open();
    const stopA = new AbortController(), stopC = new AbortController();
    attachRole(oa, stopA.signal);
    attachRole(oc, stopC.signal);
    await world.finish(oa.part("identity").start());
    await world.finish(oa.part("guard").start());
    await world.finish(oc.part("identity").start());
    await world.finish(oc.part("guard").start());

    await world.finish(oa.me.call(seedRosterOp, {
      administrator: "alice", members: ["alice", "carol"],
      written: ["alice", "carol"],
      logins: {},
      source: "store",
    }));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(hub.meet(carol.dev, "sync"));
    await world.finish(oa.still());
    await world.finish(oc.still());
    strictEqual(alice.guard.getApi()!.maintains("alice"), true);
    strictEqual(carol.guard.getApi()!.maintains("carol"), true);

    await world.finish(oa.me.call(seedRosterOp, { members: ["alice"], written: ["alice"], logins: {}, source: "old" }));
    await world.finish(oc.me.call(seedRosterOp, { members: ["carol"], written: ["carol"], logins: {}, source: "old" }));

    // Sync both through hub
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(hub.meet(carol.dev, "sync"));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(oa.still());
    await world.finish(oc.still());

    // BOTH stay in charge on Alice and Carol!
    deepStrictEqual(alice.guard.getApi()!.people(), ["alice", "carol"]);
    deepStrictEqual(carol.guard.getApi()!.people(), ["alice", "carol"]);
    strictEqual(alice.guard.getApi()!.maintains("alice"), true);
    strictEqual(alice.guard.getApi()!.maintains("carol"), true);
    strictEqual(oa.unmet({ role: "maintainer" }), undefined);
    strictEqual(oc.unmet({ role: "maintainer" }), undefined);

    // Brand-new cold device Bob syncs and ALSO sees ["alice", "carol"] (never empty!)
    const ob = await bob.dev.open();
    const stopB = new AbortController();
    attachRole(ob, stopB.signal);
    await world.finish(hub.meet(bob.dev, "sync"));
    await world.finish(ob.part("identity").start());
    await world.finish(ob.part("guard").start());
    await world.finish(ob.still());
    deepStrictEqual(bob.guard.getApi()!.people(), ["alice", "carol"]);
    strictEqual(bob.guard.getApi()!.maintains("bob"), false);
    strictEqual(ob.unmet({ role: "maintainer" }), "role");

    // Alice settles divergence by confirming both, then hands over cleanly to Alice alone
    const settled = await world.finish(oa.me.call(handOverMaintainers, { confirmDiverged: true }, { press: oa.press() }));
    deepStrictEqual(settled.out, { maintainers: ["alice", "carol"], diverged: false });
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(hub.meet(carol.dev, "sync"));
    await world.finish(hub.meet(bob.dev, "sync"));
    await world.finish(oa.still());
    await world.finish(oc.still());
    await world.finish(ob.still());
    deepStrictEqual(bob.guard.getApi()!.people(), ["alice", "carol"]);
    strictEqual(alice.guard.snapshot()!.diverged, false, "settling clears diverged on writer");
    strictEqual(bob.guard.snapshot()!.diverged, false, "settling clears diverged on cold peer");

    stopA.abort();
    stopC.abort();
    stopB.abort();
    await alice.dev.close();
    await carol.dev.close();
    await bob.dev.close();
  });

  test("concurrent add + remove across offline devices converges to remaining + added with diverged flag, and shallow Git clone promotes after verification", { tags: ["guard.hand-over-maintainers", "guard.maintainer-chain", "guard.unverified-device"] }, async () => {
    const world = await SigningWorld.withPeople(204, ["alice", "bob", "carol"]);
    const hub = new Hub(world);
    const makeDev = (person: string) => {
      const id = fakeIdentityModule();
      const guard = makeGuardTestModule();
      const dev = new WorkspaceDevice(world, [id.module, guard.module], person, "team");
      return { dev, guard };
    };
    const alice = makeDev("alice"), carol = makeDev("carol");
    const oa = await alice.dev.open(), oc = await carol.dev.open();
    const sa = new AbortController(), sc = new AbortController();
    attachRole(oa, sa.signal);
    attachRole(oc, sc.signal);
    await world.finish(oa.part("identity").start());
    await world.finish(oa.part("guard").start());
    await world.finish(oc.part("identity").start());
    await world.finish(oc.part("guard").start());

    await world.finish(oa.me.call(seedRosterOp, {
      administrator: "alice", members: ["alice", "carol"], written: ["alice", "carol"], logins: {}, source: "store",
    }));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(hub.meet(carol.dev, "sync"));
    await world.finish(oa.still());
    await world.finish(oc.still());

    const legacy = ["alice", "carol", "erin"];
    await world.finish(oa.me.call(handOverMaintainers, { remove: ["carol"] }, { press: oa.press() }));
    await world.finish(oc.me.call(seedRosterOp, { members: legacy, written: legacy, logins: {}, source: "old" }));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(hub.meet(carol.dev, "sync"));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(oa.still());
    await world.finish(oc.still());

    deepStrictEqual(alice.guard.getApi()!.people(), ["alice", "erin"]);
    deepStrictEqual(carol.guard.getApi()!.people(), ["alice", "erin"]);
    strictEqual(carol.guard.getApi()!.maintains("carol"), false);
    strictEqual(oc.unmet({ role: "maintainer" }), "role", "removed carol loses maintainer role");

    sa.abort();
    sc.abort();
    await alice.dev.close();
    await carol.dev.close();

    // Shallow Git clone starts unverified (null), then promotes once Git verifies history
    let snap: GitMaintainerSnapshot = {
      verified: null, genesis: null, maintainers: [], diverged: false, terms: [],
      reason: { en: "Shallow clone missing genesis", zh: "浅克隆缺少初始提交" },
    };
    const idG = fakeIdentityModule();
    const guardG = makeGuardTestModule();
    const git = fakeGitService(async () => snap);
    const devG = new WorkspaceDevice(world, [idG.module, guardG.module], "alice", "team", { services: [git.service] });
    const og = await devG.open();
    const sg = new AbortController();
    attachRole(og, sg.signal);
    await world.finish(og.part("identity").start());
    await world.finish(og.part("guard").start());
    await world.finish(og.still());

    strictEqual(guardG.getApi()!.maintains("alice"), null);
    strictEqual(og.unmet({ role: "maintainer" }), "role");

    snap = {
      verified: true,
      genesis: "1".repeat(40),
      maintainers: ["alice"],
      diverged: false,
      terms: [{ commit: "2".repeat(40), roles: { carol: true } }],
    };
    await world.finish(guardG.refreshGit());
    await world.finish(og.still());

    strictEqual(guardG.getApi()!.maintains("alice"), true);
    strictEqual(guardG.getApi()!.maintains("bob"), false);
    strictEqual(guardG.getApi()!.maintained({ act: "a.1", n: 1, device: "d1", by: { person: "alice" } }), true);
    strictEqual(guardG.getApi()!.maintained({ act: "c.1", n: 1, device: "d2", by: { person: "carol" } }), null, "unread former maintainer term stays null");
    strictEqual(guardG.getApi()!.maintained({ act: "b.1", n: 1, device: "d3", by: { person: "bob" } }), false, "never-maintainer is false");
    strictEqual(og.unmet({ role: "maintainer" }), undefined, "host promotes alice after Git verification");

    sg.abort();
    await devG.close();
  });

  test("maintained(stamp) preserves former maintainer rules after cold restart and keeps post-switch Orbit acts valid beside Git history", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers"] }, async () => {
    const world = await SigningWorld.withPeople(205, ["alice", "bob", "carol"]);
    const hub = new Hub(world);
    const gitSnap: GitMaintainerSnapshot = {
      verified: true,
      genesis: "1".repeat(40),
      maintainers: [],
      diverged: false,
      terms: [{ commit: "2".repeat(40), roles: { bob: false } }],
    };
    const makeDev = (person: string) => {
      const id = fakeIdentityModule();
      const guard = makeGuardTestModule();
      const git = fakeGitService(async () => gitSnap);
      const dev = new WorkspaceDevice(world, [id.module, guard.module], person, "team", { services: [git.service] });
      return { dev, guard };
    };
    const alice = makeDev("alice");
    const oa = await alice.dev.open();
    const stopA = new AbortController();
    attachRole(oa, stopA.signal);
    await world.finish(oa.part("identity").start());
    await world.finish(oa.part("guard").start());
    await world.finish(oa.still());

    await world.finish(oa.me.call(seedRosterOp, {
      administrator: "alice", members: ["alice", "bob"], written: ["alice", "bob"], logins: {}, source: "store",
    }));
    await world.finish(oa.still());

    const tBefore = new Date(world.now + 10_000).toISOString();
    strictEqual(
      alice.guard.getApi()!.maintained({ act: "act.orbit.1", n: 1, at: tBefore, device: "d-bob", by: { person: "bob" } }),
      true,
      "post-switch Orbit act by current maintainer is not blocked by pre-switch Git history",
    );
    strictEqual(
      alice.guard.getApi()!.maintained({
        act: "act.old.1", n: 1, at: tBefore, device: "d-bob", by: { person: "bob" },
        old: { from: "orbit-sync", edition: "team", place: "Tools/obsidian/access.json" },
      }),
      null,
      "legacy imported act consults gitTerms fail-closed",
    );

    world.now += 60_000;
    await world.finish(oa.me.call(handOverMaintainers, { remove: ["bob"] }, { press: oa.press() }));
    await world.finish(hub.meet(alice.dev, "sync"));
    await world.finish(oa.still());
    const tAfter = new Date(world.now + 60_000).toISOString();

    const cold = makeDev("carol");
    const oc = await cold.dev.open();
    const stopC = new AbortController();
    attachRole(oc, stopC.signal);
    await world.finish(hub.meet(cold.dev, "sync"));
    await world.finish(oc.part("identity").start());
    await world.finish(oc.part("guard").start());
    await world.finish(oc.still());

    const api = cold.guard.getApi()!;
    strictEqual(api.maintains("alice"), true);
    strictEqual(api.maintains("bob"), false);
    strictEqual(
      api.maintained({ act: "act.backdated", n: 1, at: tBefore, device: "d-bob", by: { person: "bob" } }),
      false,
      "an act the handover did not pin counts as written after it, whatever its clock says",
    );
    strictEqual(
      api.maintained({ act: "act.after", n: 1, at: tAfter, device: "d-bob", by: { person: "bob" } }),
      false,
      "act Bob wrote after leaving is refused",
    );
    strictEqual(
      api.maintained({ act: "act.never", n: 1, device: "d-dave", by: { person: "dave" } }),
      false,
      "never-maintainer stays false even without timestamp",
    );

    stopA.abort();
    stopC.abort();
    await alice.dev.close();
    await cold.dev.close();
  });

  test("an author rejected by identity cannot approve synced settings by claiming a maintainer name", { tags: ["guard.maintainer-chain"] }, async () => {
    const world = new World(209), guard = makeGuardTestModule();
    const id = fakeIdentityModule({ author: () => null });
    const dev = new WorkspaceDevice(world, [id.module, guard.module], "alice", "team");
    const orbit = await dev.open();
    try {
      await world.finish(orbit.part("identity").start());
      await world.finish(orbit.part("guard").start());
      await world.finish(orbit.me.call(seedRosterOp, { members: ["alice"], written: ["alice"], logins: {}, source: "store" }));
      await world.finish(orbit.still());
      strictEqual(guard.getApi()!.maintained({ act: "settings", n: 1, by: { person: "alice" }, device: "unverified" }), null);
    } finally {
      await dev.close();
    }
  });

  test("native maintainer IDs bind Git authors and only exact approved build digests clear device holds", { tags: ["guard.maintainer-signatures", "guard.hold-unverified-config", "guard.unapproved-plugins", "guard.protected-paths"] }, async () => {
    const world = new World(210), person = "gh-alice", version = "a".repeat(40), hash = "b".repeat(64);
    let checks: TeamChecks | undefined, actual = "c".repeat(64);
    const git = fakeGitService(async () => ({ verified: null, genesis: null, maintainers: [], diverged: false, terms: [] }), {
      bind(value) { checks = value; },
      async verifyTeamFile(path) { return { path, trusted: true, unverifiable: false, reason: "ok", author: "alice", headBlob: version, sha256: actual }; },
    });
    const dev = new WorkspaceDevice(world, modules.filter(m => m.of.id === "guard"), person, "team", { role: "maintainer", services: [git.service] });
    const orbit = await dev.open();
    try {
      let guard: Guard | undefined;
      const stop = orbit.me.items(transferGuard, items => { guard = items[0]?.code; });
      await world.finish(orbit.part("guard").start());
      await world.finish(orbit.me.call(importMaintainers.team, {
        key: TEAM_ROSTER_KEY, record: { from: "orbit-sync", edition: "team", place: "Tools/obsidian/sync.json",
          values: { members: [person], written: [person], logins: {}, genesis: null, source: "old" } },
      }, { press: orbit.press() }));
      await world.finish(orbit.still());
      ok(checks && guard);
      const trust = await checks.inspect({
        head: version, order: [{ id: version, email: "1+alice@users.noreply.github.com", at: new Date(world.now).toISOString(), parents: [] }],
        rosters: new Map(), signers: new Map(), verify: async () => new Map(),
      });
      strictEqual(trust.allows(version), true);
      const generation = guard.generation;
      await world.finish(orbit.me.call(updateProtectedPaths, { paths: ["Owned/"], topLevel: true }, { press: orbit.press() }));
      await world.finish(orbit.still());
      ok(guard.generation > generation);
      await world.finish(orbit.me.call(approvePluginBuild, { pluginId: "reviewed", assets: { "manifest.json": hash, "main.js": hash } }, { press: orbit.press() }));
      const files = ["main.js", "manifest.json"].map(asset => ({ path: ".obsidian/plugins/reviewed/" + asset, gone: false, tracked: true, ignored: false, version }));
      const arriving = guard;
      const inspect = () => world.finish(arriving.coming(files, new AbortController().signal));
      await inspect();
      strictEqual([...orbit.me.all(heldConfig)].length, 2);
      actual = hash;
      await inspect();
      strictEqual([...orbit.me.all(heldConfig)].length, 0);
      stop();
    } finally {
      await dev.close();
    }
  });

  test("a Git pass automatically sorts into the active private root without needing an additional private folder", { tags: ["guard.private-sort"] }, async () => {
    const world = new World(207);
    let pass: ((signal: AbortSignal) => Promise<void>) | undefined;
    const folders: string[] = [];
    const git = fakeGitService(async () => ({ verified: true, genesis: null, maintainers: ["alice"], diverged: false, terms: [] }), {
      onPass(run) { pass = run; },
      async sortPrivate(folder, options) {
        if (!options.dryRun) folders.push(folder);
        return { moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 };
      },
    });
    const dev = new WorkspaceDevice(world, modules.filter(m => m.of.id === "guard"), "alice", "team", { services: [git.service] });
    const orbit = await dev.open();
    try {
      await world.finish(orbit.part("guard").start());
      ok(pass);
      await world.finish(pass(new AbortController().signal));
      deepStrictEqual(folders, [privateRoot.slice(0, -1)]);
    } finally {
      await dev.close();
    }
  });

  test("real guardModule from modules/index.ts wires guard.maintainers, handOverMaintainers, and all 5 oldKinds", { tags: ["guard.maintainer-chain", "guard.hand-over-maintainers"] }, async () => {
    const world = new World(206);
    const guardReal = modules.filter(m => m.of.id === "guard");
    const dev = new WorkspaceDevice(world, guardReal, "alice", "solo");
    const orbit = await dev.open();
    const stop = new AbortController();
    attachRole(orbit, stop.signal);
    await world.finish(orbit.still());

    let api: Maintainers | undefined;
    orbit.me.items(maintainers, items => { api = items.find(i => i.module === "guard")?.code; });
    const oldGiftIds: string[] = [];
    orbit.me.items(oldKinds, items => {
      oldGiftIds.length = 0;
      for (const item of items) if (item.module === "guard") oldGiftIds.push(item.id);
    });
    await world.finish(orbit.still());

    ok(api, "real guardModule provides guard.maintainers");
    strictEqual(api.maintains("alice"), true);
    strictEqual(api.maintains("stranger"), false);
    strictEqual(orbit.unmet({ role: "maintainer" }), undefined);
    deepStrictEqual(oldGiftIds.sort(), [
      "guard.old",
      "guard.old-approved-builds",
      "guard.old-protected",
      "guard.old-signer-pin",
      "guard.old-signers",
    ]);

    stop.abort();
    await dev.close();
  });
});

test("a maintainer who replaces her Mac and removes the old one keeps the folder rules she wrote on it", { tags: ["guard.maintainer-chain"] }, async () => {
  const [newMac, oldMac] = (await Promise.all([thisDeviceOf(projection()), thisDeviceOf(projection())])) as [ThisDevice, ThisDevice];
  const cardOf = (d: ThisDevice, person: string): Card => ({ n: 1, key: d.key!, device: d.id, person, name: person, form: "computer", called: "", agents: [], knows: [], gone: [] });
  const me: rules.Me = { key: newMac.key!, device: newMac.id, person: "ann" };
  const found = new Map([[oldMac.key!, (await rules.Proven.read(await oldMac.sign("identity", JSON.stringify(cardOf(oldMac, "ann")))))!]]);
  let list: rules.List = rules.begin(me, { name: "Ann new Mac", form: "computer", called: "Ann" });
  const put = (row: rules.Row | rules.No | null) => { if (typeof row === "string") throw new Error(row); if (row) list = new Map(list).set(row.source, row); };
  put(rules.trust(list, me, oldMac.key!, found.get(oldMac.key!), "ann", []));
  const world = new World(77), id = fakeIdentityModule({ mine: () => ["ann"], author: wrote => rules.author(list, me, wrote) }), guard = makeGuardTestModule();
  const mac = new WorkspaceDevice(world, [id.module, guard.module], "ann", "team", { role: "maintainer" });
  const orbit = await mac.open();
  await world.finish(orbit.part("identity").start());
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.me.call(seedRosterOp, { administrator: "ann", members: ["ann"], written: ["ann"], logins: {}, source: "store" }));
  await world.finish(orbit.still());
  const api = guard.getApi()!;
  const wrote: Stamp = { act: "oldmac.7", n: 7, at: "2026-12-01T09:00:00.000Z", device: oldMac.id, by: { person: "ann" } };
  const look = () => {
    const maintained = api.maintained(wrote), by = maintained === null ? null : { person: "ann", maintained };
    const judge = new Judge([{ path: "Projects", folder: true, locked: false, agents: null, duty: "", priority: null, waits: false, owners: [], editors: [], edits: { is: "everyone", by, old: false } }],
      { enforced: true, people: () => ({ owner: null, unclear: false, authors: [] }), maintainers: () => ["ann"], nameOf: p => ({ zh: p, en: p }) });
    const may = judge.may({ does: "edit", path: "Projects/a.md" }, { person: "bob", solo: false, maintains: false } as never);
    return { annMaintains: api.maintains("ann"), maintained, bobMayEdit: may.yes || may.code };
  };
  const before = look();
  const seen = { acts: { oldmac: 7 }, sums: [] };
  put(rules.remove(list, me, oldMac.key!, undefined, seen));

  await world.finish(orbit.still());
  const after = look();
  deepStrictEqual(after, before);
  strictEqual(api.maintained({ ...wrote, act: "oldmac.8", n: 8 }), null, "what the removed Mac writes afterwards has no author");
  const unnamed = new Map(list).set(oldMac.key!, { ...list.get(oldMac.key!)!, until: null });
  strictEqual(rules.author(unnamed, me, wrote), null, "a removal by an older Orbit names nothing, so nothing of that Mac counts until she confirms it");
});
