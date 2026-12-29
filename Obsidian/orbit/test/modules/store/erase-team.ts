import { ok } from "node:assert/strict";
import type { TestContext } from "node:test";
import { eraseNow, previewErase } from "../../../src/contracts/erase.ts";
import { guardModule, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { guardGit, type GuardGit } from "../../../src/contracts/guard-team.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { Orbit, contract, implement, offer, type Host, type Module } from "../../../src/kernel/index.ts";
import { orbitFolder } from "../../../src/shared/orbit-root.ts";
import { decode, keysOf, newKeys } from "../../kernel/store/adapter.ts";
import { Disk, hash, random, Time, type File } from "../../kernel/store/disk.ts";
import { tasks } from "../../../src/contracts/task.ts";
import { comments } from "../../../src/contracts/comment.ts";

const records = contract({
  id: "records", collections: [tasks, comments],
  name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
});

const parts: Module[] = [
  { of: records, load: async () => ({ default: implement(records, () => ({})) }) },
  { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
];

export function team(t: TestContext) {
  const trusted = new Map<string, { person: string; device: string; open: string }>();
  let seed = 0;
  return async (person: string, options: { admin?: string; carrier?: Host["carrier"]; disk?: Disk } = {}) => {
    const disk = options.disk ?? new Disk(), pair = await newKeys(), pick = random(++seed);
    const keys = keysOf(pair, (id, act) => {
      const known = trusted.get(id);
      return known?.person === act.by.person && known.device === act.device ? known : undefined;
    });
    const git: GuardGit = {
      replayMaintainers: async () => ({ verified: true, genesis: "a".repeat(40), maintainers: [options.admin!], diverged: false, terms: [] }),
      signerStatus: async () => { throw new Error("unused"); },
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    };
    const orbit = await Orbit.open({
      disk, local: new Disk(), clock: new Time(), keys, hash: async s => hash(s),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
      ...(options.carrier && { carrier: options.carrier }),
    }, parts, { workspace: { kind: "team", name: "Test" }, person, services: options.admin ? [offer(guardGit, git)] : [] });
    t.after(() => orbit.close());
    const store = orbit.store;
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
    const receive = async (batch: readonly File[], remove: string[] = []) => {
      for (const name of remove) disk.data.delete(name);
      for (const [name, raw] of batch) disk.data.set(name, raw);
      disk.notify();
      await orbit.still();
    };
    const preview = async (key: string) => (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key }] })).out;
    const erase = async (key: string, of = tasks.id) => orbit.me.call(eraseNow, {
      scope: "shared", targets: [{ of, key, revision: store.table(of === tasks.id ? tasks : comments).revision(key) }],
    }, { press: orbit.press(), key: "erase-" + key });
    return {
      orbit, store, disk, keys, guard, files, receive, preview, erase,
      create: async (title: string) => {
        const id = "task:" + person, table = store.table(tasks);
        const fields = { status: "todo", priority: "none", rank: "", archived: false };
        await store.commit({ by: { person }, op: "tasks.create", via: "window", words: title, do: [
          table.change(id, { title, ...fields }, true),
          table.change(id + "-sibling", { title: "still here", ...fields }, true),
        ] });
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
