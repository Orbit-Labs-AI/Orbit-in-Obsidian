import { ok } from "node:assert/strict";
import type { TestContext } from "node:test";
import { eraseNow, previewErase } from "../../../src/contracts/erase.ts";
import { guardModule, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { guardGit, handOverMaintainers, keepErases, type GuardGit } from "../../../src/contracts/guard-team.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import type { MaintainerTermChange } from "../../../src/modules/guard/replay.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { Orbit, contract, give, implement, offer, type Host, type Keys, type Module } from "../../../src/kernel/index.ts";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { decode, keysOf, newKeys } from "../../kernel/store/adapter.ts";
import { Disk, hash, random, Time, type File } from "../../kernel/store/disk.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { comments } from "../../../src/contracts/comment.ts";

const records = contract({
  id: "records", collections: [tasks, comments],
  name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
});

const testIdentity = contract({
  id: "identity",
  name: { en: "Identity", zh: "身份" },
  what: { en: "Test identity", zh: "测试身份" },
  gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
});

const baseParts: Module[] = [
  { of: records, load: async () => ({ default: implement(records, () => ({})) }) },
  { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
];

export function team(t: TestContext) {
  const trusted = new Map<string, { person: string; device: string; open: string }>();
  const revoked = new Set<string>();
  let seed = 0;
  return async (
    person: string,
    options: {
      admin?: string;
      maintainers?: readonly string[];
      terms?: readonly MaintainerTermChange[];
      distrusts?: readonly string[];
      carrier?: Host["carrier"];
      disk?: Disk;
      local?: Disk;
      clock?: Time;
    } = {},
  ) => {
    const disk = options.disk ?? new Disk(), local = options.local ?? new Disk(), clock = options.clock ?? new Time();
    const pair = await newKeys(), pick = random(++seed);
    let selfDevice = "";
    const knownFor = (id: string, device: string, who: string, includeRemoved: boolean): boolean => {
      const known = trusted.get(id);
      if (!known || known.person !== who || known.device !== device) return false;
      const untrusted = (one: string) => one === known.person || one === known.device;
      if (options.distrusts?.some(untrusted)) return false;
      return includeRemoved || (!revoked.has(known.person) && !revoked.has(known.device));
    };
    const rawKeys = keysOf(pair, (id, act) => {
      const known = trusted.get(id);
      return known?.person === act.by.person && known.device === act.device ? known : undefined;
    });
    const keys: Keys = {
      id: rawKeys.id,
      sign: rawKeys.sign,
      async check(text, seal, act, vouches) {
        const allowed = seal.seal === pair.id
          ? act.by.person === person && (!selfDevice || act.device === selfDevice)
          : vouches
            ? vouches(seal.seal, act.device, act.by.person)
            : knownFor(seal.seal, act.device, act.by.person, false);
        if (!allowed) return false;
        return rawKeys.check(text, seal, act);
      },
    };
    const identityMod: Module = {
      of: testIdentity,
      load: async () => ({
        default: implement(testIdentity, context => {
          const reads: IdentityReads = {
            here: () => ({
              device: context.device, key: pair.id, code: null, person: context.me, called: context.me, name: context.me,
              agents: [], sure: true, restoredConflict: false, stoppedBy: [], stoppedKeys: [], waiting: 0, others: [],
            }),
            localAgents: () => [],
            owner: () => null,
            byline: () => ({ name: "", person: null, agent: null, sure: "open", you: false }),
            who: id => id,
            author: wrote => wrote.by?.person ?? null,
            mine: () => [context.me],
            places: () => [],
            verify: async () => ({ ok: false, why: "broken" }),
            isHere: () => false,
            answers: () => false,
            mayAsk: async () => ({ ok: false, why: "off" }),
            vouches: (key, device, who) => knownFor(key, device, who, false),
            wasVouched: (key, device, who) => knownFor(key, device, who, true),
          };
          return { gives: { "identity.reads": reads } };
        }),
      }),
    };
    const gitMaintainers = options.maintainers ?? (options.admin ? [options.admin] : undefined);
    const git: GuardGit = {
      replayMaintainers: async () => ({
        verified: true,
        genesis: "a".repeat(40),
        maintainers: [...(gitMaintainers ?? [])],
        diverged: false,
        terms: [...(options.terms ?? [])],
      }),
      signerStatus: async () => { throw new Error("unused"); },
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    };
    const orbit = await Orbit.open({
      disk, local, clock, keys, hash: async s => hash(s),
      privacy: { tell: () => {} },
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
      ...(options.carrier && { carrier: options.carrier }),
    }, [identityMod, ...baseParts], { workspace: { kind: "team", name: "Test" }, person, services: gitMaintainers ? [offer(guardGit, git)] : [] });
    const roleStop = new AbortController();
    attachRole(orbit, roleStop.signal);
    t.after(async () => { roleStop.abort(); await orbit.close(); });
    const store = orbit.store;
    selfDevice = store.device;
    trusted.set(pair.id, { person, device: store.device, open: pair.open });
    let guard: Guard | undefined;
    orbit.me.items(transferGuard, ([item]) => { guard = item?.code; });
    await orbit.caughtUp();
    await orbit.part("guard").start();
    await orbit.still();
    await store.load(tasks);
    await store.load(comments);
    ok(guard);
    const files = () => [...disk.data].filter(([name]) => name.startsWith("log/") && name.endsWith(".jsonl"));
    const privateFiles = () => [...local.data].filter(([name]) => name.startsWith("private/log/") && name.endsWith(".jsonl"));
    const receive = async (batch: readonly File[], remove: string[] = []) => {
      for (const name of remove) disk.data.delete(name);
      for (const [name, raw] of batch) disk.data.set(name, raw);
      disk.notify();
      await orbit.still();
    };
    const receivePrivate = async (batch: readonly File[]) => {
      for (const [name, raw] of batch) local.data.set(name, raw);
      await store.look();
      await orbit.still();
    };
    const preview = async (key: string) => (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key }] })).out;
    const erase = async (key: string, of = tasks.id, scope: "shared" | "private" = "shared") => orbit.me.call(eraseNow, {
      scope, targets: [{ of, key, revision: store.table(of === tasks.id ? tasks : comments).revision(key) }],
    }, { press: orbit.press(), key: "erase-" + scope + "-" + key });
    const handOver = async (input: { add?: string[]; remove?: string[]; successor?: string }) =>
      orbit.me.call(handOverMaintainers, input, { press: orbit.press() });
    const revoke = async (who: string) => {
      revoked.add(who);
      try { await orbit.me.call(keepErases, {}); } catch { return; }
      await orbit.still();
    };
    const fields = { status: "todo", priority: "none", rank: "", archived: false };
    return {
      orbit, store, disk, local, clock, keys, guard, files, privateFiles, receive, receivePrivate, preview, erase, handOver, revoke,
      create: async (title: string, id = "task:" + person) => {
        const table = store.table(tasks);
        await store.commit({ by: { person }, op: "tasks.create", via: "window", words: title, do: [
          table.change(id, { title, ...fields }, true),
          table.change(id + "-sibling", { title: "still here", ...fields }, true),
        ] });
        return id;
      },
      createPrivate: async (title: string, id: string) => {
        const table = store.table(tasks);
        await store.commit({ by: { person }, op: "tasks.create", via: "window", words: title, do: [
          table.change(id, { title, ...fields }, true),
        ] }, undefined, undefined, true);
        return id;
      },
      comment: async (text: string) => {
        const id = "comment:" + person;
        await store.commit({ by: { person }, op: "comment.create", via: "window", do: [
          store.table(comments).change(id, { said: { text, names: [] } }, true),
        ] });
        return id;
      },
      title: (key: string) => store.table(tasks).get(key)?.title,
      pieces: () => new Map(files().map(([name, raw]) => [orbitFolder + name, raw])),
      piece: (key: string) => files().find(f => decode(f).some(a => a.do.some(c => c.id === key && c.made)))!,
    };
  };
}
