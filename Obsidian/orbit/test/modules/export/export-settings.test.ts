import assert from "node:assert/strict";
import { allSettings } from "../../../scripts/settings/all.ts";
import { describe, it } from "node:test";
import { signal } from "@preact/signals";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { exportHost, exportModule, openExport, pdfCustomCss, replaceBuiltinPdf } from "../../../src/contracts/export.ts";
import { deviceSettings, offer, Orbit, settings, updateSettings, type Json, type Setting } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { followChoices } from "../../../src/modules/export/choices.ts";
import type { ExportModule } from "../../../src/modules/export/module.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createMockPdfWorld, type MockPdfHostOptions } from "./helpers/pdf-host.ts";

const modules = own.filter(({ of }) => of === exportModule);
const NOTE = "Notes/One.md";

async function kernel() {
  const world = new World(7), mac = new Device(world, modules);
  const open = () => world.finish(Orbit.open(mac.host(), modules, mac.setup()));
  let orbit = await open();
  return {
    get orbit() { return orbit; },
    settle: () => world.finish(orbit.still()),
    set: async (of: Setting, value: Json) => { await world.finish(orbit.me.call(updateSettings, { set: { [of.id]: value }, for: of.for })); await world.finish(orbit.still()); },
    values: () => [orbit.me.setting(replaceBuiltinPdf), orbit.me.setting(pdfCustomCss)],
    close: () => world.finish(orbit.close()),
  };
}

async function running(options: MockPdfHostOptions = {}) {
  const home = await kernel(), host = await createMockPdfWorld({ files: { [NOTE]: "# One\n" }, ...options });
  const stop = followChoices(home.orbit.me, next => host.module.choose(next));
  await home.settle();
  await host.module.load();
  return { home, host, end: async () => { stop(); await home.close(); host.dispose(); } };
}

async function startExport(
  world: World,
  mac: Device,
  options: MockPdfHostOptions = {},
  overrideRead?: () => Promise<Record<string, unknown>>,
) {
  const pdf = await createMockPdfWorld({ files: { [NOTE]: "# One\n" }, ...options });
  const reported: unknown[] = [];
  let module: ExportModule | undefined;
  const host = { ...pdf.exports.ui.host, report: (error: unknown) => { reported.push(error); } };
  const adapter = overrideRead ? { ...pdf.adapter, readOldChoices: overrideRead } : pdf.adapter;
  const orbit: Orbit = await world.finish(Orbit.open(mac.host(), modules, {
    ...mac.setup(),
    services: [
      offer(screens, { for: () => ({ host, here: null, note: signal(null), stay: (until: AbortSignal) => orbit.stay(orbit.me, until) }) as unknown as Screens }),
      offer(exportHost, { for: () => ({ open: async () => ({ adapter, word: pdf.word.adapter }), runs: found => {
        module = found as ExportModule | undefined;
        if (module) { module.open = () => {}; module.say = () => {}; }
      } }) }),
    ],
  }));
  await world.finish(orbit.caughtUp());
  const stop = orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  return {
    orbit, pdf, reported,
    get module() { return module; },
    values: () => [orbit.me.setting(replaceBuiltinPdf), orbit.me.setting(pdfCustomCss)],
    set: async (of: Setting, value: Json) => { await world.finish(orbit.me.call(updateSettings, { set: { [of.id]: value }, for: of.for })); await world.finish(orbit.still()); },
    end: async () => { stop(); await world.finish(orbit.close()); pdf.dispose(); },
  };
}

describe("the two settings of the export", () => {
  it("are declared as the register of settings holds them", () => {
    const rows = allSettings();
    for (const one of [replaceBuiltinPdf, pdfCustomCss] as readonly Setting[]) {
      const row = rows.find(({ id }) => id === one.id), type = one.type as unknown as { readonly multiline?: true; readonly placeholder?: unknown; readonly json: { readonly type: string; readonly maxLength?: number } };
      assert.ok(row, `missing register row for ${one.id}`);
      const { id, feature, name, what, says, words, when, level, normal } = one;
      assert.deepEqual({ id, feature, for: one.for, level, normal, name, what, says, words, when }, Object.fromEntries((["id", "feature", "for", "level", "normal", "name", "what", "says", "words", "when"] as const).map(key => [key, row[key]])));
      assert.equal(one.at, `${row.page}/${row.group}`);
      assert.deepEqual([type.json.type, type.json.maxLength, type.multiline, type.placeholder], row.type.kind === "flag" ? ["boolean", undefined, undefined, undefined] : ["string", row.type.max, row.type.multiline, row.type.placeholder]);
      assert.deepEqual(one.replaces?.map(({ key }) => key), row.replaces.map((old: { edition: string; plugin: string; key: string }) => `${old.edition}/${old.plugin}/setting/${old.key}`));
    }
  });

  it("put a changed CSS into the next export and never into the file of the dialog", async () => {
    const { home, host, end } = await running();
    try {
      await home.set(pdfCustomCss, "h1 { color: teal }");
      assert.equal(host.module.settings.customCss, "h1 { color: teal }");
      await host.module.rememberSettings({ ...host.module.settings, pageSize: "A5" });
      assert.equal(host.storedOwnData?.pageSize, "A5");
      assert.deepEqual(Object.keys(host.storedOwnData!).filter(key => key === "customCss" || key === "replaceBuiltin"), []);
      await host.module.load();
      assert.equal(host.module.settings.customCss, "h1 { color: teal }");
    } finally { await end(); }
  });

  it("show and use the same choices as the settings rows before the first write, after a write and after a reset, without startup writes or cross-device conflicts", async () => {
    const old = { replaceBuiltin: false, customCss: "p { color: red }", pageSize: "A3" };
    const world = new World(9), macA = new Device(world, modules, "lin-a"), macB = new Device(world, modules, "lin-b");
    const copy = (from: Device, to: Device) => { for (const path of from.disk.names()) { const data = from.disk.peek(path); if (data !== undefined) to.disk.put(path, data); } };
    type Run = Awaited<ReturnType<typeof startExport>>;
    const same = (run: Run) => {
      const rows = [run.orbit.me.explain(replaceBuiltinPdf), run.orbit.me.explain(pdfCustomCss)];
      assert.deepEqual([run.module!.settings.replaceBuiltin, run.module!.settings.customCss], rows.map(row => row.value));
      return rows.map(row => row.value);
    };
    let a = await startExport(world, macA, { legacySettings: old });
    let b = await startExport(world, macB, { legacySettings: old });
    try {
      assert.deepEqual(a.values(), [true, ""]);
      assert.deepEqual(same(a), [true, ""]);
      assert.deepEqual([a.module!.settings.replaceBuiltin, a.module!.settings.customCss, a.module!.settings.pageSize], [true, "", "A3"]);
      assert.equal(a.orbit.me.get(settings, "export@me"), undefined);
      assert.equal(a.orbit.me.get(deviceSettings, "export"), undefined);

      await world.finish(a.module!.pdf.rememberSettings({ ...a.module!.settings, pageSize: "A5" }));
      await a.set(replaceBuiltinPdf, false);
      assert.deepEqual(same(a), [false, ""]);
      await a.set(pdfCustomCss, "p { color: red }");
      assert.deepEqual(same(a), [false, "p { color: red }"]);
      await a.set(replaceBuiltinPdf, null);
      await a.set(pdfCustomCss, null);
      assert.deepEqual(same(a), [true, ""]);
      copy(macA, macB);
      copy(macB, macA);
      await world.finish(a.orbit.still());
      await world.finish(b.orbit.still());
      assert.deepEqual(a.values(), [true, ""]);
      assert.deepEqual(b.values(), [true, ""]);
      assert.deepEqual(same(b), [true, ""]);

      await a.end();
      await b.end();
      a = await startExport(world, macA, { legacySettings: old });
      b = await startExport(world, macB, { legacySettings: old });
      assert.deepEqual([a.module!.settings.replaceBuiltin, a.module!.settings.customCss, a.module!.settings.pageSize], [true, "", "A5"]);
      assert.deepEqual(same(a), [true, ""]);
      assert.deepEqual(same(b), [true, ""]);
      assert.deepEqual(a.orbit.me.get(settings, "export@me")?.$.open ?? [], []);
      assert.deepEqual(b.orbit.me.get(settings, "export@me")?.$.open ?? [], []);
      await b.set(pdfCustomCss, "p { color: blue }");
      copy(macB, macA);
      await world.finish(a.orbit.still());
      assert.deepEqual(a.values(), [true, "p { color: blue }"]);
      assert.deepEqual(b.values(), [true, "p { color: blue }"]);
      assert.deepEqual(same(a), [true, "p { color: blue }"]);
      assert.deepEqual(same(b), [true, "p { color: blue }"]);
      assert.equal(a.module!.settings.customCss, "p { color: blue }");
    } finally {
      await a.end();
      await b.end();
    }
  });

  it("keeps the saved paper and the Orbit choices after saving the dialog, and ignores old orbit-pdf choices", async () => {
    const world = new World(10), mac = new Device(world, modules);
    const first = await startExport(world, mac);
    try { await world.finish(first.module!.pdf.rememberSettings({ ...first.module!.settings, pageSize: "A5" })); }
    finally { await first.end(); }
    const run = await startExport(world, mac, { legacySettings: { replaceBuiltin: false, customCss: "x".repeat(20_001), pageSize: "A3" } });
    try {
      const { replaceBuiltin, customCss, pageSize } = run.module!.settings;
      assert.deepEqual([replaceBuiltin, customCss.length, pageSize], [true, 0, "A5"]);
    } finally { await run.end(); }
  });

  it("skip an old value of the wrong kind and shorten CSS that is too long in their replaces readers", () => {
    assert.equal(replaceBuiltinPdf.replaces[0].read("no"), undefined);
    assert.equal(replaceBuiltinPdf.replaces[0].read(false), false);
    assert.equal(pdfCustomCss.replaces[0].read(false), undefined);
    assert.equal(pdfCustomCss.replaces[0].read("x".repeat(20_001)), "x".repeat(20_000));
  });

  it("retry reading the device's old dialog options after a temporary read failure on start", async () => {
    const busy = Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    let reads = 0;
    const world = new World(11), mac = new Device(world, modules, "lin");
    const run = await startExport(world, mac, {}, async () => {
      reads++;
      if (reads === 1) throw busy;
      return { pageSize: "A3", customCss: "p { color: teal }" };
    });
    try {
      assert.equal(reads, 1);
      assert.equal(run.reported.length, 1);
      assert.equal(run.reported[0], busy);
      assert.equal(run.module!.settings.pageSize, "A4");

      await world.finish(run.orbit.me.call(openExport, { path: NOTE }));
      assert.equal(reads, 2);
      assert.deepEqual([run.module!.settings.pageSize, run.module!.settings.customCss], ["A3", ""]);
    } finally {
      await run.end();
    }
  });
});
