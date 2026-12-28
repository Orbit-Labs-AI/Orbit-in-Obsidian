import { ok, strictEqual } from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import {
  documentModule,
  fileRegister,
  fileSnapshot,
  registeredFiles,
  type FileKey,
  type FileRegister,
} from "../../../src/contracts/document.ts";
import {
  digest,
  files,
  offer,
  Orbit,
  type Act,
  type Module,
} from "../../../src/kernel/index.ts";
import { writeWhole } from "../../../src/kernel/store/host.ts";
import { stampOf } from "../../../src/kernel/store/seen.ts";
import { Table } from "../../../src/kernel/store/table.ts";
import { Device, World } from "../../kit/world/world.ts";
import { documentEntry, VaultFiles } from "./harness.ts";

test("10,000 files start in under 20 ms beyond loading the image and perform zero note reads", async () => {
  const COUNT = 10_000;
  const world = new World(40);
  const vault = new VaultFiles(() => world.now, () => undefined);
  const devId = "devscale0001";
  const writer = "writer000001";
  const nowIso = new Date(world.now).toISOString();

  const fileTable = new Table(registeredFiles);
  const snapFlat: (string | number)[] = [];
  const sampleKeys: [FileKey, string][] = [];

  for (let i = 0; i < COUNT; i++) {
    const folder = `Folder${String(Math.floor(i / 200)).padStart(2, "0")}`;
    const path = `${folder}/Note-${String(i).padStart(5, "0")}.md`;
    const bytes = 256 + (i % 4096);
    const changed = world.now - (COUNT - i) * 1000;
    const key = `file:${digest(`seed-${i}`).slice(0, 10)}` as FileKey;
    vault.seedMeta(path, bytes, changed);
    snapFlat.push(key, path, bytes, changed);
    const act: Act = {
      v: 1,
      act: `${writer}.${i + 1}`,
      n: i + 1,
      at: nowIso,
      by: { person: "ada" },
      device: devId,
      via: "automatic",
      op: "document.ensure-key",
      do: [{ in: registeredFiles.id, id: key, made: true, seen: [], set: { path, gone: false, sameAs: null } }],
    };
    fileTable.fold(stampOf(act), act.do[0]!);
    if (i === 0 || i === 5000 || i === COUNT - 1) sampleKeys.push([key, path]);
  }

  const snapTable = new Table(fileSnapshot);
  const snapAct: Act = {
    v: 1,
    act: `${writer}.${COUNT + 1}`,
    n: COUNT + 1,
    at: nowIso,
    by: { person: "ada" },
    device: devId,
    via: "automatic",
    op: "document.save-snapshot",
    do: [{ in: fileSnapshot.id, id: "latest", made: true, seen: [], set: { entries: JSON.stringify(snapFlat) } }],
  };
  snapTable.fold(stampOf(snapAct), snapAct.do[0]!);

  const device = new Device(world, [documentEntry] satisfies readonly Module[], "ada", {
    device: {
      id: devId,
      renew: async () => undefined,
    },
  });
  device.disk.slow = 0;
  device.local.slow = 0;

  const imageFile = "kernel/document.files.seed0001.json";
  await world.finish(writeWhole(device.local, imageFile, fileTable.toText()));
  await world.finish(writeWhole(device.local, "kernel/device." + fileSnapshot.id, snapTable.toText()));
  const head = {
    v: 1,
    device: devId,
    began: true,
    origins: `${writer}:1-${COUNT}`,
    seen: `${writer}:1-${COUNT}`,
    n: COUNT,
    mine: `${writer}.${COUNT}`,
    missing: [],
    files: [],
    unread: [],
    incoming: [],
    blocked: [],
    since: [],
    skips: [],
    names: [],
    first: [],
    keys: [],
    images: [[registeredFiles.id, { print: fileTable.print, file: imageFile, since: [] }]],
    more: { follows: { todo: [], known: [] }, sound: ["document"] },
  };
  await world.finish(writeWhole(device.local, "kernel/head.json", JSON.stringify(head)));

  const orbit = await world.finish(
    Orbit.open(device.host(), [documentEntry], { person: "ada", services: [offer(files, vault.service)] }),
  );
  await world.finish(orbit.store.load(registeredFiles));
  await world.finish(orbit.store.load(fileSnapshot));
  for (const row of orbit.store.lookUp.all(registeredFiles)) void row;
  const code = await documentEntry.load();

  const startedAt = performance.now();
  await world.finish(orbit.part(documentModule.id).start());
  const elapsedMs = performance.now() - startedAt;
  void code;

  ok(elapsedMs < 20, `expected document start for 10,000 files beyond image under 20 ms, got ${elapsedMs.toFixed(2)} ms`);

  let reg: FileRegister | undefined;
  const stop = orbit.me.items(fileRegister, items => { reg = items[0]?.code; });
  await world.finish(orbit.still());
  stop();
  ok(reg);

  const lookupStart = performance.now();
  for (const [k, path] of sampleKeys) {
    strictEqual(reg.keyOf(path), k);
    const state = reg.about(k);
    strictEqual(state.is, "here");
    strictEqual(state.path, path);
  }
  const lookupMs = performance.now() - lookupStart;
  ok(lookupMs < 5, `expected instant O(1) lookups, got ${lookupMs.toFixed(2)} ms`);
  strictEqual(vault.counts.reads, 0);
  strictEqual(vault.counts.bytes, 0);
  strictEqual(vault.counts.writes, 0);
  await world.finish(orbit.close());
});
