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
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import { Device, World } from "../../kit/world/world.ts";
import { RegisterIndex } from "../../../src/modules/document/index-state.ts";
import { documentEntry, VaultFiles } from "./harness.ts";

test("10,000 files start faster than reloading their image and perform zero note reads", async t => {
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
  const image = fileTable.toText();
  await world.finish(writeWhole(device.local, imageFile, image));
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
    Orbit.open(device.host(), [documentEntry], { person: "ada", workspace: { kind: "solo", name: "" }, services: [offer(files, vault.service)] }),
  );
  await world.finish(orbit.store.load(registeredFiles));
  await world.finish(orbit.store.load(fileSnapshot));
  for (const row of orbit.store.lookUp.all(registeredFiles)) void row;
  await documentEntry.load();
  const part = orbit.part(documentModule.id);
  const steps = countSteps();
  await world.finish(part.start());
  assertSteps(t, steps() / COUNT, 25, "starting with 10,000 files whose image is loaded, for each file");

  let reg: FileRegister | undefined;
  const stop = orbit.me.items(fileRegister, items => { reg = items[0]?.code; });
  await world.finish(orbit.still());
  stop();
  ok(reg);

  steps();
  for (const [n, [k, path]] of [...sampleKeys].entries()) {
    strictEqual(reg.keyOf(path, orbit.me), k);
    const state = reg.about(k, orbit.me);
    strictEqual(state.is, "here");
    strictEqual(state.path, path);
    assertSteps(t, steps(), n ? 200 : 2 * COUNT, n ? "a later lookup among 10,000 files" : "the first lookup, which may walk through all of them once");
  }
  strictEqual(vault.counts.reads, 0);
  strictEqual(vault.counts.bytes, 0);
  strictEqual(vault.counts.writes, 0);
  const rows = [...orbit.store.lookUp.all(registeredFiles)];
  const aliases = rows.slice(0, 2_000).map((row, i) => ({
    ...row, file: `file:zz${String(i).padStart(8, "0")}` as FileKey, sameAs: row.file,
    $: { ...row.$, made: { ...row.$.made, n: COUNT + i + 1 } },
  }));
  let checks = 0;
  const index = new RegisterIndex(() => { checks++; return true; });
  index.rebuild([...rows, ...aliases]);
  checks = 0;
  const moved = rows.slice(0, 500).map(row => ({ ...row, path: "Moved/" + row.path }));
  steps();
  index.apply(moved);
  assertSteps(t, steps() / moved.length, 200, "one move among 10,000 files with 2,000 aliases");
  strictEqual(checks, 1_500);
  for (const [i, row] of moved.entries()) {
    strictEqual(index.keyOf(row.path), index.canonical(aliases[i]!.file));
  }
  await world.finish(orbit.close());
});
