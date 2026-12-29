import type { TestContext } from "node:test";

const imp = <T = any>(rel: string): Promise<T> => import(new URL("../../../" + rel, import.meta.url).href);

export const orbit = {
  access: await imp("src/contracts/access.ts"),
  comment: await imp("src/contracts/comment.ts"),
  erase: await imp("src/contracts/erase.ts"),
  guard: await imp("src/contracts/guard.ts"),
  guardTeam: await imp("src/contracts/guard-team.ts"),
  identity: await imp("src/contracts/identity.ts"),
  maintainers: await imp("src/contracts/maintainers.ts"),
  store: await imp("src/contracts/store.ts"),
  task: await imp("src/contracts/task.ts"),
  kernel: await imp("src/kernel/index.ts"),
  authority: await imp("src/modules/guard/authority.ts"),
  guardOld: await imp("src/modules/guard/old.ts"),
  deviceHost: await imp("src/platform/host/device.ts"),
  kernelHost: await imp("src/platform/host/kernel.ts"),
  roleHost: await imp("src/platform/host/role.ts"),
  storageHost: await imp("src/platform/host/storage.ts"),
  adapter: await imp("test/kernel/store/adapter.ts"),
  diskMod: await imp("test/kernel/store/disk.ts"),
};

export type StartKind = "new-team" | "dev23-team" | "dev23-multi" | "solo-one-device";

export interface Seat {
  readonly person: string;
  readonly name: string;
  readonly host: any;
  readonly keys: any;
  readonly orbit: any;
  readonly disk: any;
  readonly store: any;
  readonly clock: any;
  identity(): any;
  maint(): any;
  files(): [string, string][];
  rest(): Promise<void>;
  receive(batch: readonly [string, string][]): Promise<void>;
  trust(other: Seat): Promise<void>;
  remove(key: string): Promise<void>;
  begin(folder?: string, yieldTo?: string): Promise<void>;
  handOver(input: { add?: string[]; remove?: string[]; successor?: string }): Promise<void>;
  updateProtected(paths: string[]): Promise<void>;
  approveBuild(pluginId: string): Promise<void>;
  setTeamLimit(limit: number): Promise<void>;
  setPersonalFolder(id: string, folder: string): Promise<void>;
  comment(text: string, id: string): Promise<void>;
  erase(id: string): Promise<void>;
  rawAct(actObj: Record<string, unknown>, opts?: { unsigned?: boolean; signWith?: any; devPath?: string }): Promise<[string, string]>;
}

export function createHarness(t: TestContext, start: StartKind) {
  const { access, comment, erase, guard, guardTeam, identity, maintainers, store, task, kernel, deviceHost, kernelHost, roleHost, storageHost, diskMod } = orbit;
  const { Disk, hash, random, Time } = diskMod;

  const records = kernel.contract({
    id: "records", collections: [task.tasks, comment.comments],
    name: { en: "Records", zh: "记录" }, what: { en: "Shared records", zh: "共享记录" },
  });
  const mods = [
    { of: access.accessModule, load: () => imp("src/modules/access/index.ts") },
    { of: identity.identityModule, load: () => imp("src/modules/identity/index.ts") },
    { of: records, load: async () => ({ default: kernel.implement(records, () => ({})) }) },
    { of: store.storeModule, load: () => imp("src/modules/store/index.ts") },
    { of: guard.guardModule, load: () => imp("src/modules/guard/index.ts") },
  ];

  let seed = 0;
  const openSeat = async (person: string, name: string, existingDisk?: any): Promise<Seat> => {
    const disk = existingDisk ?? new Disk();
    const local = new Disk();
    const clock = new Time();
    const secrets = storageHost.projection();
    const pick = random(++seed * 97 + start.length * 13);
    const host = await deviceHost.device(secrets, async () => {});
    const keys = deviceHost.logKeys(host, person);
    const gitSnap = start === "dev23-team"
      ? { verified: true, genesis: "a".repeat(40), maintainers: ["admin"], diverged: false, terms: [] }
      : start === "dev23-multi"
        ? { verified: true, genesis: "b".repeat(40), maintainers: ["admin", "bob"], diverged: false, terms: [] }
        : null;
    const gitService = gitSnap ? kernel.offer(guardTeam.guardGit, {
      replayMaintainers: async () => gitSnap,
      signerStatus: async () => { throw new Error("unused"); },
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    }) : null;
    const originService = start === "new-team"
      ? kernel.offer(guardTeam.teamOrigin, { mayBegin: async () => true })
      : null;

    const services = [
      ...kernelHost.deviceServices(host, { name, form: "computer", called: person }),
      ...(gitService ? [gitService] : []),
      ...(originService ? [originService] : []),
    ];
    const workspace = start === "solo-one-device"
      ? { kind: "solo" as const, name: "SoloVault" }
      : { kind: "team" as const, name: "ExamTeam" };

    const inst = await kernel.Orbit.open({
      disk, local, clock, device: { id: host.id }, keys,
      hash: async (s: string) => hash(s), privacy: { tell: () => {} },
      random: (length: number) => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    }, mods, { workspace, person, services });

    const roleStop = new AbortController();
    roleHost.attachRole(inst, roleStop.signal);
    t.after(async () => { roleStop.abort(); await inst.close(); });

    let idApi: any;
    let maintApi: any;
    inst.me.items(identity.identityReads, ([item]: any[]) => { if (item?.code) idApi = item.code; });
    inst.me.items(maintainers.maintainers, ([item]: any[]) => { if (item?.code) maintApi = item.code; });

    await inst.caughtUp();
    await inst.part("access").start();
    await inst.part("identity").start();
    await inst.part("guard").start();
    await inst.part("store").start();
    await inst.still();
    await inst.store.load(comment.comments);

    const files = (): [string, string][] =>
      [...disk.data].filter(([n]: [string, string]) => n.startsWith("log/") && n.endsWith(".jsonl"));
    const rest = async () => {
      for (let i = 0; i < 6; i++) {
        await inst.still();
        await new Promise(resolve => setImmediate(resolve));
      }
    };
    await rest();

    const seat: Seat = {
      person, name, host, keys, orbit: inst, disk, store: inst.store, clock,
      identity: () => idApi,
      maint: () => maintApi,
      files, rest,
      receive: async batch => {
        for (const [n, raw] of batch) disk.data.set(n, raw);
        disk.notify();
        await rest();
      },
      trust: async other => {
        await inst.me.call(identity.trustDevice, {
          key: other.host.key!,
          ...(other.person !== person ? { person: other.person } : {}),
        }, { press: inst.press() });
        await rest();
      },
      remove: async key => {
        await inst.me.call(identity.removeDevice, { key }, { press: inst.press() });
        await rest();
      },
      begin: async (folder = "Private", yieldTo) => {
        await inst.me.call(guardTeam.beginTeam, { folder, ...(yieldTo ? { yieldTo } : {}) }, { press: inst.press() });
        await rest();
      },
      handOver: async input => {
        await inst.me.call(guardTeam.handOverMaintainers, input, { press: inst.press() });
        await rest();
      },
      updateProtected: async paths => {
        await inst.me.call(guardTeam.updateProtectedPaths, { paths, allow: [], topLevel: true, gitHook: false }, { press: inst.press() });
        await rest();
      },
      approveBuild: async pluginId => {
        await inst.me.call(guardTeam.approvePluginBuild, {
          pluginId,
          assets: { "main.js": "1".repeat(64), "manifest.json": "2".repeat(64) },
        }, { press: inst.press() });
        await rest();
      },
      setTeamLimit: async limit => {
        await inst.me.call(kernel.updateSettings, {
          for: "team",
          set: { [guard.deletionLimit.id]: limit },
        }, { press: inst.press() });
        await rest();
      },
      setPersonalFolder: async (id, folder) => {
        await inst.store.commit({
          by: { person }, via: "window", op: kernel.updateSettings.id,
          do: [{ in: kernel.settings.id, id, made: true, seen: [], set: { [`values/${guard.privateFolder.id}`]: folder } }],
        });
        await rest();
      },
      comment: async (text, id) => {
        await inst.store.commit({
          by: { person }, op: "comment.create", via: "window",
          do: [inst.store.table(comment.comments).change(id, { said: { text, names: [] } }, true)],
        });
        await rest();
      },
      erase: async id => {
        await inst.me.call(erase.eraseNow, {
          scope: "shared",
          targets: [{ of: comment.comments.id, key: id, revision: inst.store.table(comment.comments).revision(id) }],
        }, { press: inst.press(), key: "erase-" + id });
        await rest();
      },
      rawAct: async (actObj, opts = {}) => {
        const line = JSON.stringify(actObj) + "\n";
        const signer = opts.signWith ?? keys;
        const seal = opts.unsigned
          ? { seal: "", of: 1, sum: hash(line).slice(0, 20) }
          : { seal: signer.id, of: 1, sum: hash(line).slice(0, 20), sig: await signer.sign("orbit/log/1\n" + line) };
        const raw = line + JSON.stringify(seal) + "\n";
        const actId = String(actObj.act);
        const [writer, num] = actId.split(".");
        const dev = opts.devPath ?? String(actObj.device ?? host.id);
        return [`log/${dev}/${writer}-${num}-${num}.${hash(raw).slice(0, 20)}.jsonl`, raw];
      },
    };
    return seat;
  };

  const syncAll = async (...peers: Seat[]) => {
    for (let round = 0; round < 2; round++) {
      const merged = new Map<string, string>();
      for (const p of peers) for (const [n, raw] of p.files()) merged.set(n, raw);
      const batch = [...merged] as [string, string][];
      for (const p of peers) await p.receive(batch);
    }
  };

  const trustMesh = async (...peers: Seat[]) => {
    await syncAll(...peers);
    for (const a of peers) for (const b of peers) if (a !== b) await a.trust(b);
    await syncAll(...peers);
  };

  return { openSeat, syncAll, trustMesh };
}
