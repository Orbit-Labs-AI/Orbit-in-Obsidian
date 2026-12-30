import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { previewErase } from "../../../src/contracts/erase.ts";
import { gitBackup } from "../../../src/contracts/git-backup.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { tasks } from "../../../src/contracts/task.ts";
import {
  Orbit,
  Refusal,
  collection,
  contract,
  implement,
  key,
  maybe,
  privateFile,
  text,
  updateSettings,
  type Host,
  type Module,
  type Revision,
  type Words,
} from "../../../src/kernel/index.ts";
import { vaultPrivacy } from "../../../src/platform/host/privacy.ts";
import { encode, keysOf, newKeys } from "../../kernel/store/adapter.ts";
import { Disk, hash, random, Time, turn } from "../../kernel/store/disk.ts";

const notes = collection({
  id: "priv.notes",
  feature: "store.erase-private",
  key: { id: key("note") },
  fields: { title: text(120), file: maybe(privateFile()), shared: maybe(privateFile()) },
  shownAs: "title",
});

const deviceBeta = collection({
  id: "1-beta",
  feature: "store.erase-copies",
  place: "device",
  key: { id: text(40) },
  fields: { title: text(120) },
});

const privContract = contract({
  id: "priv",
  name: { en: "Private notes", zh: "私密笔记" },
  what: { en: "Test private notes", zh: "测试私密笔记" },
  collections: [notes, deviceBeta],
});

const sharedRecords = contract({
  id: "records",
  name: { en: "Records", zh: "记录" },
  what: { en: "Test shared records", zh: "测试共享记录" },
  collections: [tasks],
});

const gitSettingsContract = contract({
  id: "git",
  name: { en: "Git settings", zh: "Git 设置" },
  what: { en: "Test Git backup setting", zh: "测试 Git 备份设置" },
  settings: [gitBackup],
});

const taskFields = { status: "todo", priority: "none", rank: "", archived: false };

function makeModules(withGitSettings = false): Module[] {
  const mods: Module[] = [
    { of: privContract, load: async () => ({ default: implement(privContract, () => ({})) }) },
    { of: sharedRecords, load: async () => ({ default: implement(sharedRecords, () => ({})) }) },
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  ];
  if (withGitSettings) {
    mods.push({ of: gitSettingsContract, load: async () => ({ default: implement(gitSettingsContract, () => ({})) }) });
  }
  return mods;
}

async function openHarness(options: {
  seed?: number;
  disk?: Disk;
  local?: Disk;
  clock?: Time;
  workspace?: "solo" | "team";
  carrierKind?: "git" | "obsidian-sync" | "folder" | "none";
  privacy?: Host["privacy"];
  withKeys?: boolean;
  withGitSettings?: boolean;
} = {}) {
  const disk = options.disk ?? new Disk();
  const local = options.local ?? new Disk();
  const clock = options.clock ?? new Time();
  const pick = random(options.seed ?? 901);
  const pair = options.withKeys ? await newKeys() : undefined;
  const keys = pair ? keysOf(pair, () => pair) : undefined;
  const carrier: Host["carrier"] | undefined = options.carrierKind && options.carrierKind !== "none"
    ? {
        kind: options.carrierKind,
        most: 5_000_000,
        carries: () => ({ yes: true }),
        arrived: () => "yes",
        nudge() {},
      }
    : options.carrierKind === "none"
      ? {
          kind: "none",
          most: 5_000_000,
          carries: () => ({ yes: true }),
          arrived: () => "yes",
          nudge() {},
        }
      : undefined;
  const host: Host = {
    disk,
    local,
    clock,
    hash: async s => hash(s),
    random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    ...(keys && { keys }),
    ...(carrier && { carrier }),
    ...(options.privacy && { privacy: options.privacy }),
  };
  const orbit = await Orbit.open(host, makeModules(options.withGitSettings), {
    workspace: { kind: options.workspace ?? "solo", name: "Vault" },
    person: "ann",
    environment: {
      device: "computer",
      ...(options.carrierKind === "git" || options.carrierKind === "obsidian-sync" ? { carrier: options.carrierKind } : {}),
    },
  });
  await orbit.caughtUp();
  await orbit.still();
  return { orbit, disk, local, clock };
}

test("an edit committed during erase unload between check and act never gets silently erased", { tags: ["store.erase-private"] }, async t => {
  const { orbit, local } = await openHarness({ seed: 910 });
  t.after(() => orbit.close());
  await orbit.store.load(notes);
  const table = orbit.store.table(notes);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "priv.create",
    do: [
      table.change("note:target", { title: "Reviewed v1" }, true),
      table.change("note:other", { title: "Other v1" }, true),
    ],
  }, undefined, undefined, true);
  const rev1 = table.revision("note:target");
  const editChange = table.change("note:target", { title: "Unseen edit during unload" });
  const otherChange = table.change("note:other", { title: "Other v2" });
  await orbit.store.unload(notes);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "priv.edit",
    do: [otherChange],
  }, undefined, undefined, true);

  let injected: Promise<unknown> | undefined;
  local.hook = async (kind, file) => {
    if (!injected && kind === "write" && file.startsWith("kernel/.priv.notes.")) {
      try {
        injected = orbit.store.commit({
          by: { person: "ann" },
          via: "window",
          op: "priv.edit",
          do: [editChange],
        }, undefined, undefined, true);
      } catch (error) {
        injected = Promise.reject(error);
      }
      await injected.catch(() => {});
    }
  };

  let eraseOutcome: "ok" | Refusal | unknown = "ok";
  try {
    await orbit.store.erase({
      scope: "private",
      by: { person: "ann" },
      targets: [{ in: notes.id, id: "note:target" }],
      revisions: new Map<string, Revision>([[notes.id + "/note:target", rev1]]),
    });
  } catch (error) {
    eraseOutcome = error;
  }
  ok(injected, "unload write hook must trigger during erase");
  let editOutcome: "ok" | Refusal | unknown = "ok";
  try {
    await injected;
  } catch (error) {
    editOutcome = error;
  }

  ok(!(eraseOutcome === "ok" && editOutcome === "ok"), "a concurrent edit during unload must never commit and then be silently erased");
  if (editOutcome === "ok") {
    ok(eraseOutcome instanceof Refusal && eraseOutcome.code === "stale", "erase must refuse with stale when the edit landed first");
    equal(orbit.store.isErased(notes.id, "note:target"), false);
    await orbit.store.load(notes);
    equal(orbit.store.lookUp.get(notes, "note:target")?.title, "Unseen edit during unload");
  } else {
    ok(editOutcome instanceof Refusal && editOutcome.code === "erased", "if erase committed before unload, the late edit must be refused as erased");
  }
});

test("an in-flight edit started while erase loads an unloaded target stops erasure with stale and survives", { tags: ["store.erase-private"] }, async t => {
  const { orbit, local } = await openHarness({ seed: 911 });
  t.after(() => orbit.close());
  await orbit.store.load(notes);
  const table = orbit.store.table(notes);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "priv.create",
    do: [
      table.change("note:target", { title: "Reviewed v1" }, true),
      table.change("note:other", { title: "Other v1" }, true),
    ],
  }, undefined, undefined, true);
  const rev1 = table.revision("note:target");
  const editChange = table.change("note:target", { title: "Edit in flight" });
  const otherChange = table.change("note:other", { title: "Other v2" });
  await orbit.store.unload(notes);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "priv.edit",
    do: [otherChange],
  }, undefined, undefined, true);

  let editPromise: Promise<unknown> | undefined;
  local.hook = (kind, file) => {
    if (!editPromise && kind === "read" && file.startsWith("kernel/priv.notes.")) {
      editPromise = orbit.store.commit({
        by: { person: "ann" },
        via: "window",
        op: "priv.edit",
        do: [editChange],
      }, undefined, undefined, true);
    }
  };

  await rejects(
    orbit.store.erase({
      scope: "private",
      by: { person: "ann" },
      targets: [{ in: notes.id, id: "note:target" }],
      revisions: new Map<string, Revision>([[notes.id + "/note:target", rev1]]),
    }),
    { code: "stale" },
  );
  ok(editPromise);
  await editPromise;
  equal(orbit.store.isErased(notes.id, "note:target"), false);
  await orbit.store.load(notes);
  equal(orbit.store.lookUp.get(notes, "note:target")?.title, "Edit in flight");
});

test("an incoming sync edit already being read stops concurrent erase with stale and survives", { tags: ["store.erase-private"] }, async t => {
  const { orbit, disk } = await openHarness({ seed: 912 });
  t.after(() => orbit.close());
  await orbit.store.load(notes);
  const table = orbit.store.table(notes);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "priv.create",
    do: [table.change("note:sync", { title: "Reviewed v1" }, true)],
  }, undefined, undefined, true);
  const rev1 = table.revision("note:sync");
  const syncChange = table.change("note:sync", { title: "Synced edit from phone" });
  const incomingAct = {
    v: 1,
    act: "phonewriter01.1",
    device: "phone-dev",
    n: 1,
    at: "2026-01-01T00:01:00.000Z",
    by: { person: "ann" },
    via: "window",
    op: "priv.edit",
    do: [syncChange],
  };
  const [incomingPath, incomingText] = encode([incomingAct], "private/log/phone-dev/joined");
  disk.data.set(incomingPath, incomingText);

  let slowed = false;
  disk.hook = async (kind, file) => {
    if (!slowed && kind === "read" && file === incomingPath) {
      slowed = true;
      await turn();
    }
  };

  const lookDone = orbit.store.look(incomingPath);
  const eraseDone = orbit.store.erase({
    scope: "private",
    by: { person: "ann" },
    targets: [{ in: notes.id, id: "note:sync" }],
    revisions: new Map<string, Revision>([[notes.id + "/note:sync", rev1]]),
  });

  await lookDone;
  await rejects(eraseDone, { code: "stale" });
  equal(orbit.store.isErased(notes.id, "note:sync"), false);
  equal(orbit.store.lookUp.get(notes, "note:sync")?.title, "Synced edit from phone");
});

test("a crash after committing a private erase act and before removing attachments cleans exclusive files on next start while keeping shared ones", { tags: ["store.erase-private"] }, async t => {
  const { orbit, disk, local } = await openHarness({ seed: 920 });
  t.after(() => orbit.close());
  await orbit.store.load(notes);
  const exclusive = await orbit.store.putPrivateFile(new TextEncoder().encode("only-on-erased-record"));
  const shared = await orbit.store.putPrivateFile(new TextEncoder().encode("shared-with-survivor"));
  const table = orbit.store.table(notes);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "priv.create",
    do: [
      table.change("note:erase", { title: "Secret attachment holder", file: exclusive, shared }, true),
      table.change("note:keep", { title: "Survivor", file: shared }, true),
    ],
  }, undefined, undefined, true);
  const rev = table.revision("note:erase");

  let crashAfterCommit: { disk: Disk; local: Disk } | undefined;
  let crashBeforeRemove: { disk: Disk; local: Disk } | undefined;
  const exclusiveRel = "private/files/" + exclusive + ".bin";
  disk.hook = (kind, file) => {
    if (!crashBeforeRemove && kind === "remove" && file === exclusiveRel) {
      crashBeforeRemove = { disk: disk.fork(), local: local.fork() };
    }
  };

  await orbit.store.erase({
    scope: "private",
    by: { person: "ann" },
    targets: [{ in: notes.id, id: "note:erase" }],
    revisions: new Map<string, Revision>([[notes.id + "/note:erase", rev]]),
    onCommitted: () => {
      crashAfterCommit = { disk: disk.fork(), local: local.fork() };
    },
  });

  ok(crashAfterCommit, "must capture crash right after erase act commits");
  ok(crashBeforeRemove, "must capture crash right before attachment deletion");
  ok(crashAfterCommit.disk.binaries.has(exclusiveRel));
  ok(crashBeforeRemove.disk.binaries.has(exclusiveRel));

  for (const snapshot of [crashAfterCommit, crashBeforeRemove]) {
    const restarted = await openHarness({ seed: 921, disk: snapshot.disk, local: snapshot.local });
    try {
      equal(restarted.orbit.store.isErased(notes.id, "note:erase"), true);
      equal(await restarted.orbit.store.getPrivateFile(exclusive), undefined);
      equal(snapshot.disk.binaries.has(exclusiveRel), false);
      const keptBytes = await restarted.orbit.store.getPrivateFile(shared);
      ok(keptBytes);
      equal(new TextDecoder().decode(keptBytes), "shared-with-survivor");
    } finally {
      await restarted.orbit.close();
    }
  }
});

test("a peer receiving a private erase act while the collection is unloaded removes exclusive attachments from cached images and raw logs while keeping shared ones", { tags: ["store.erase-private"] }, async t => {
  await t.test("peer with pre-erase local image and already-redacted disk cleans exclusive attachment before loading the collection", async () => {
    const { orbit, disk, local } = await openHarness({ seed: 924, carrierKind: "obsidian-sync", workspace: "solo" });
    try {
      await orbit.store.load(notes);
      const exclusive = await orbit.store.putPrivateFile(new TextEncoder().encode("peer-only-erased-image"));
      const shared = await orbit.store.putPrivateFile(new TextEncoder().encode("peer-shared-survivor-image"));
      const table = orbit.store.table(notes);
      await orbit.store.commit({
        by: { person: "ann" },
        via: "window",
        op: "priv.create",
        do: [
          table.change("note:peer", { title: "Peer erased", file: exclusive, shared }, true),
          table.change("note:keep", { title: "Peer kept", file: shared }, true),
        ],
      }, undefined, undefined, true);
      await orbit.store.saveNow();

      const exclusiveRel = "private/files/" + exclusive + ".bin";
      const sharedRel = "private/files/" + shared + ".bin";
      const exclusiveBytes = (await disk.readBytes(exclusiveRel)) ?? (await local.readBytes(exclusiveRel));
      const sharedBytes = (await disk.readBytes(sharedRel)) ?? (await local.readBytes(sharedRel));
      ok(exclusiveBytes && sharedBytes);
      const beforeLocal = local.fork();
      const rev = table.revision("note:peer");

      await orbit.store.erase({
        scope: "private",
        by: { person: "ann" },
        targets: [{ in: notes.id, id: "note:peer" }],
        revisions: new Map<string, Revision>([[notes.id + "/note:peer", rev]]),
      });

      const peerDisk = disk.fork();
      const peerLocal = beforeLocal.fork();
      peerDisk.binaries.set(exclusiveRel, { bytes: exclusiveBytes, changed: Date.now() });
      peerLocal.binaries.set(exclusiveRel, { bytes: exclusiveBytes, changed: Date.now() });
      peerDisk.binaries.set(sharedRel, { bytes: sharedBytes, changed: Date.now() });
      peerLocal.binaries.set(sharedRel, { bytes: sharedBytes, changed: Date.now() });

      const peer = await openHarness({ seed: 925, disk: peerDisk, local: peerLocal, carrierKind: "obsidian-sync", workspace: "solo" });
      try {
        equal(peer.orbit.store.isErased(notes.id, "note:peer"), true);
        equal(peer.disk.binaries.has(exclusiveRel) || peer.local.binaries.has(exclusiveRel), false);
        equal(await peer.orbit.store.getPrivateFile(exclusive), undefined);
        const kept = await peer.orbit.store.getPrivateFile(shared);
        ok(kept);
        equal(new TextDecoder().decode(kept), "peer-shared-survivor-image");
      } finally {
        await peer.orbit.close();
      }
    } finally {
      await orbit.close();
    }
  });

  await t.test("peer with no cached local image harvests attachment hashes from unredacted private logs before redaction", async () => {
    const { orbit, disk, local } = await openHarness({ seed: 926, carrierKind: "obsidian-sync", workspace: "solo" });
    try {
      await orbit.store.load(notes);
      const exclusive = await orbit.store.putPrivateFile(new TextEncoder().encode("peer-only-erased-log"));
      const shared = await orbit.store.putPrivateFile(new TextEncoder().encode("peer-shared-survivor-log"));
      const table = orbit.store.table(notes);
      await orbit.store.commit({
        by: { person: "ann" },
        via: "window",
        op: "priv.create",
        do: [
          table.change("note:peer-log", { title: "Peer log erased", file: exclusive, shared }, true),
          table.change("note:keep-log", { title: "Peer log kept", file: shared }, true),
        ],
      }, undefined, undefined, true);
      const exclusiveRel = "private/files/" + exclusive + ".bin";
      const sharedRel = "private/files/" + shared + ".bin";
      const exclusiveBytes = (await disk.readBytes(exclusiveRel)) ?? (await local.readBytes(exclusiveRel));
      const sharedBytes = (await disk.readBytes(sharedRel)) ?? (await local.readBytes(sharedRel));
      ok(exclusiveBytes && sharedBytes);
      const preEraseLogs = new Map([...disk.data].filter(([path]) => path.startsWith("private/log/")));
      const rev = table.revision("note:peer-log");

      await orbit.store.erase({
        scope: "private",
        by: { person: "ann" },
        targets: [{ in: notes.id, id: "note:peer-log" }],
        revisions: new Map<string, Revision>([[notes.id + "/note:peer-log", rev]]),
      });

      const peerDisk = disk.fork();
      for (const [path, raw] of preEraseLogs) peerDisk.data.set(path, raw);
      peerDisk.binaries.set(exclusiveRel, { bytes: exclusiveBytes, changed: Date.now() });
      peerDisk.binaries.set(sharedRel, { bytes: sharedBytes, changed: Date.now() });

      const peer = await openHarness({ seed: 927, disk: peerDisk, local: new Disk(), carrierKind: "obsidian-sync", workspace: "solo" });
      try {
        equal(peer.orbit.store.isErased(notes.id, "note:peer-log"), true);
        equal(peer.disk.binaries.has(exclusiveRel) || peer.local.binaries.has(exclusiveRel), false);
        const kept = await peer.orbit.store.getPrivateFile(shared);
        ok(kept);
        equal(new TextDecoder().decode(kept), "peer-shared-survivor-log");
      } finally {
        await peer.orbit.close();
      }
    } finally {
      await orbit.close();
    }
  });
});

for (const kind of ["checksum", "malformed"] as const) {
  test(`a ${kind}-damaged first device file is set aside and told once while healthy device files after it, save and image cleanup complete`, { tags: ["store.erase-private", "store.erase-copies"] }, async t => {
    const secret = "SecretDeviceLeak-" + kind;
    const told: Words[] = [];
    const { orbit, disk, local } = await openHarness({
      seed: kind === "checksum" ? 930 : 931,
      privacy: { tell: words => { told.push(words); } },
    });
    t.after(() => orbit.close());
    await orbit.store.load(notes);
    await orbit.store.load(deviceBeta);
    const notesTable = orbit.store.table(notes);
    await orbit.store.commit({
      by: { person: "ann" },
      via: "window",
      op: "priv.create",
      do: [notesTable.change("note:leak", { title: secret }, true)],
    }, undefined, undefined, true);
    await orbit.store.saveNow();

    const betaTable = orbit.store.table(deviceBeta);
    await orbit.store.commit({
      by: { person: "ann" },
      via: "window",
      op: "local.save",
      req: "r".repeat(20),
      sum: "s".repeat(20),
      out: { note: secret },
      do: [betaTable.change("row:beta", { title: "keep-beta" }, true)],
    }, undefined, deviceBeta.id);
    const betaAnswers = "kernel/device.answers/1-beta";
    const answers = JSON.parse(local.data.get(betaAnswers) ?? "[]") as [string, { op: string; sum: string; out?: unknown; targets?: { in: string; id: string }[] }][];
    answers.push(["r".repeat(20), { op: "local.save", sum: "s".repeat(20), out: secret, targets: [{ in: notes.id, id: "note:leak" }] }]);
    local.data.set(betaAnswers, JSON.stringify(answers));

    const damagedPath = "kernel/device.0-alpha";
    const damagedPayload = kind === "checksum"
      ? JSON.stringify({
          rows: [],
          stamps: [],
          answers: [["d".repeat(20), { op: "local.save", sum: "x".repeat(20), out: secret, targets: [{ in: notes.id, id: "note:leak" }] }]],
          sum: "0".repeat(20),
        })
      : '{"rows":[],"answers":[broken';

    const ordered = new Map<string, string>([[damagedPath, damagedPayload]]);
    for (const [k, v] of local.data) if (k !== damagedPath) ordered.set(k, v);
    local.data = ordered;
    local.data.set("kernel/priv.notes.deadbeef.json", JSON.stringify({ rows: [[secret]], stamps: [] }));

    await orbit.store.erase({
      scope: "private",
      by: { person: "ann" },
      targets: [{ in: notes.id, id: "note:leak" }],
      revisions: new Map<string, Revision>([[notes.id + "/note:leak", notesTable.revision("note:leak")]]),
    });

    equal(local.data.get("kernel/aside/device.0-alpha"), damagedPayload);
    equal(local.data.has(damagedPath), false);
    const betaFiles = () => [...local.data].filter(([path]) => path.startsWith("kernel/device.1-beta/") || path === betaAnswers).map(([, value]) => value).join("");
    ok(!betaFiles().includes(secret));
    equal(orbit.store.deviceAnswers.has("r".repeat(20)), false);
    equal(local.data.has("kernel/priv.notes.deadbeef.json"), false);
    for (const [path, value] of local.data) {
      if (path.startsWith("kernel/priv.notes.") && path.endsWith(".json")) {
        ok(!value.includes(secret), "no active erased collection image may keep erased words");
      }
    }
    equal(told.length, 1);
    const health = await orbit.store.health();
    ok(health.aside.some(item => item.path === damagedPath && item.why === (kind === "checksum" ? "altered" : "malformed")));

    await orbit.store.purgeDeviceAnswers([{ in: notes.id, id: "note:leak" }]);
    equal(told.length, 1);

    const toldOnRestart: Words[] = [];
    const restarted = await openHarness({
      seed: 932,
      disk: disk.fork(),
      local: local.fork(),
      privacy: { tell: words => { toldOnRestart.push(words); } },
    });
    try {
      equal(restarted.orbit.store.isErased(notes.id, "note:leak"), true);
      equal(toldOnRestart.length, 0);
      ok(![...restarted.local.data].filter(([path]) => path.startsWith("kernel/device.1-beta/") || path === betaAnswers).map(([, value]) => value).join("").includes(secret));
    } finally {
      await restarted.orbit.close();
    }
  });
}

test("erase preview names every unreachable copy across all five carrier and backup combinations and warns when Git history cannot be checked", { tags: ["store.erase-dialog", "store.erase-private", "store.erase-shared"] }, async t => {
  async function previewCase(spec: {
    seed: number;
    workspace: "solo" | "team";
    carrierKind: "git" | "obsidian-sync" | "folder" | "none";
    enableGitBackup?: boolean;
    otherDevice?: boolean;
    gitProof?: NonNullable<Host["privacy"]>["git"];
    scope: "private" | "shared";
  }) {
    const disk = new Disk();
    if (spec.otherDevice) {
      const folder = spec.scope === "private" && spec.workspace === "solo" ? "private/log/other-dev/joined" : "log/other-dev/joined";
      const [path, raw] = encode([{
        v: 1,
        act: "otherdevice01.1",
        device: "other-dev",
        n: 1,
        at: "2026-01-01T00:00:00.000Z",
        by: { person: "ann" },
        via: "window",
        op: "tasks.create",
        do: [],
      }], folder);
      disk.data.set(path, raw);
    }
    const { orbit } = await openHarness({
      seed: spec.seed,
      disk,
      workspace: spec.workspace,
      carrierKind: spec.carrierKind,
      withKeys: true,
      withGitSettings: true,
      privacy: {
        tell() {},
        ...(spec.gitProof && { git: spec.gitProof }),
      },
    });
    t.after(() => orbit.close());
    if (spec.enableGitBackup) {
      await orbit.me.call(updateSettings, { set: { [gitBackup.id]: true }, for: "device" });
    }
    await orbit.store.load(tasks);
    const table = orbit.store.table(tasks);
    const id = "task:" + spec.seed;
    await orbit.store.commit({
      by: { person: "ann" },
      via: "window",
      op: "tasks.create",
      do: [table.change(id, { title: "Preview item", ...taskFields }, true)],
    }, undefined, undefined, spec.scope === "private");
    const { out } = await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: id }] });
    return out;
  }

  await t.test("neither carrier nor Git backup reports only external backups", async () => {
    const out = await previewCase({ seed: 941, workspace: "solo", carrierKind: "none", scope: "private" });
    deepEqual(out.limits.map(l => l.kind), ["backups"]);
  });

  await t.test("Obsidian Sync alone omits Git when clean and adds Git history when private was once committed", async () => {
    const clean = await previewCase({ seed: 942, workspace: "solo", carrierKind: "obsidian-sync", otherDevice: true, scope: "private" });
    deepEqual(clean.limits.map(l => l.kind), ["obsidian-sync", "other-devices", "backups"]);
    const tracked = await previewCase({
      seed: 943, workspace: "solo", carrierKind: "obsidian-sync", otherDevice: true, gitProof: async () => "history", scope: "private",
    });
    deepEqual(tracked.limits.map(l => l.kind), ["obsidian-sync", "git-history", "other-devices", "backups"]);
  });

  await t.test("Git sync names Git and other devices for shared records and tracks private Git history accurately", async () => {
    const sharedOut = await previewCase({
      seed: 944, workspace: "team", carrierKind: "git", otherDevice: true, gitProof: async () => "excluded", scope: "shared",
    });
    deepEqual(sharedOut.limits.map(l => l.kind), ["git-history", "other-devices", "backups"]);
    const excludedOut = await previewCase({
      seed: 945, workspace: "team", carrierKind: "git", otherDevice: true, gitProof: async () => "excluded", scope: "private",
    });
    deepEqual(excludedOut.limits.map(l => l.kind), ["backups"]);
    const trackedOut = await previewCase({
      seed: 946, workspace: "solo", carrierKind: "git", gitProof: async () => "tracked", scope: "private",
    });
    deepEqual(trackedOut.limits.map(l => l.kind), ["git-history", "backups"]);
  });

  await t.test("hybrid Obsidian Sync with Git backup names both Obsidian Sync and Git history", async () => {
    const sharedOut = await previewCase({
      seed: 947, workspace: "solo", carrierKind: "obsidian-sync", enableGitBackup: true, otherDevice: true, gitProof: async () => "excluded", scope: "shared",
    });
    deepEqual(sharedOut.limits.map(l => l.kind), ["obsidian-sync", "git-history", "other-devices", "backups"]);
    const excludedPrivate = await previewCase({
      seed: 948, workspace: "solo", carrierKind: "obsidian-sync", enableGitBackup: true, otherDevice: true, gitProof: async () => "excluded", scope: "private",
    });
    deepEqual(excludedPrivate.limits.map(l => l.kind), ["obsidian-sync", "other-devices", "backups"]);
    const historyPrivate = await previewCase({
      seed: 949, workspace: "solo", carrierKind: "obsidian-sync", enableGitBackup: true, otherDevice: true, gitProof: async () => "history", scope: "private",
    });
    deepEqual(historyPrivate.limits.map(l => l.kind), ["obsidian-sync", "git-history", "other-devices", "backups"]);
  });

  await t.test("local folder with Git backup names Git history without Obsidian Sync", async () => {
    const out = await previewCase({
      seed: 950, workspace: "solo", carrierKind: "folder", enableGitBackup: true, scope: "shared",
    });
    deepEqual(out.limits.map(l => l.kind), ["git-history", "backups"]);
  });

  await t.test("when Git history of private records cannot be checked, preview says so instead of nothing", async () => {
    const thrown = await previewCase({
      seed: 951, workspace: "solo", carrierKind: "git", gitProof: async () => { throw new Error("git missing"); }, scope: "private",
    });
    const unknownLimit = thrown.limits.find(l => String(l.kind) === "git-unknown");
    ok(unknownLimit, "preview must warn when Git history check fails instead of saying nothing");
    match(unknownLimit.says.en, /could not check.*Git/i);
    match(unknownLimit.says.zh, /无法确认.*Git/);

    const missingIgnore = await previewCase({
      seed: 952, workspace: "solo", carrierKind: "obsidian-sync", enableGitBackup: true, gitProof: async () => "missing", scope: "private",
    });
    ok(missingIgnore.limits.some(l => String(l.kind) === "git-unknown"));

    const noProbe = await previewCase({
      seed: 953, workspace: "solo", carrierKind: "git", scope: "private",
    });
    ok(noProbe.limits.some(l => String(l.kind) === "git-unknown"));
  });

  await t.test("host privacy wiring reports Git backup status and private history across desktop, mobile, and failing checks", async () => {
    const stop = new AbortController();
    const offDesk = {
      status: () => ({ phase: "not-set-up" as const, cause: "off" as const, says: null, waiting: 0, held: 0, branch: null, separate: false, last: null }),
      latest: () => null,
    };
    const activeDesk = {
      status: () => ({ phase: "settled" as const, cause: null, says: null, waiting: 0, held: 0, branch: "orbit-backup", separate: false, last: { commit: "a".repeat(40), at: "2026-12-30T00:00:00.000Z" } }),
      latest: () => null,
    };
    const receiptDesk = {
      status: () => offDesk.status(),
      latest: () => ({ line: JSON.stringify({ vault: "0".repeat(64), commit: "a".repeat(40), at: "2026-12-30T00:00:00.000Z", partial: false }), key: "k", signature: "s" }),
    };

    let liveMethod: string | undefined = "obsidian-sync";
    const cleanSolo = vaultPrivacy(
      { privateFolderProof: async () => "history" },
      () => liveMethod,
      stop.signal,
      () => {},
      { workspace: "solo", hasGitDir: async () => false, desk: () => offDesk },
    );
    equal(cleanSolo.sharedSync, true);
    equal(cleanSolo.git, undefined);
    equal(typeof cleanSolo.gitBackup === "function" ? cleanSolo.gitBackup() : cleanSolo.gitBackup, false);
    equal(await cleanSolo.privateHistory?.(), "none");

    liveMethod = "git";
    equal(cleanSolo.sharedSync, false);
    equal(typeof cleanSolo.git, "function");
    equal(typeof cleanSolo.gitBackup === "function" ? cleanSolo.gitBackup() : cleanSolo.gitBackup, true);
    equal(await cleanSolo.privateHistory?.(), "history");

    const hybridWithHistory = vaultPrivacy(
      { privateFolderProof: async () => "history" },
      () => "obsidian-sync",
      stop.signal,
      () => {},
      { workspace: "solo", hasGitDir: async () => true, desk: () => activeDesk },
    );
    equal(hybridWithHistory.sharedSync, true);
    equal(typeof hybridWithHistory.gitBackup === "function" ? hybridWithHistory.gitBackup() : hybridWithHistory.gitBackup, true);
    equal(await hybridWithHistory.privateHistory?.(), "history");

    const priorReceiptOnly = vaultPrivacy(
      { privateFolderProof: async () => "excluded" },
      () => "obsidian-sync",
      stop.signal,
      () => {},
      { workspace: "solo", hasGitDir: async () => false, desk: () => receiptDesk },
    );
    equal(typeof priorReceiptOnly.gitBackup === "function" ? priorReceiptOnly.gitBackup() : priorReceiptOnly.gitBackup, true);
    equal(await priorReceiptOnly.privateHistory?.(), "excluded");

    const mobileWithGit = vaultPrivacy(
      undefined,
      () => "obsidian-sync",
      stop.signal,
      () => {},
      { workspace: "solo", hasGitDir: async () => true },
    );
    equal(await mobileWithGit.privateHistory?.(), "unknown");

    const failingProbe = vaultPrivacy(
      { privateFolderProof: async () => { throw new Error("git missing"); } },
      () => "git",
      stop.signal,
      () => {},
      { workspace: "team", hasGitDir: async () => true },
    );
    equal(typeof failingProbe.gitBackup === "function" ? failingProbe.gitBackup() : failingProbe.gitBackup, true);
    equal(await failingProbe.privateHistory?.(), "unknown");

    const failingStat = vaultPrivacy(
      undefined,
      () => "obsidian-sync",
      stop.signal,
      () => {},
      { workspace: "solo", hasGitDir: async () => { throw new Error("stat failed"); } },
    );
    equal(await failingStat.privateHistory?.(), "unknown");
  });
});
