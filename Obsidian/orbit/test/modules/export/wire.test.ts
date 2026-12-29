import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signal } from "@preact/signals";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { exportHost, exportModule, openExport, replaceBuiltinPdf } from "../../../src/contracts/export.ts";
import { offer, Orbit, Refusal, updateSettings, ways } from "../../../src/kernel/index.ts";
import { modules as all } from "../../../src/modules/index.ts";
import type { ExportModule } from "../../../src/modules/export/module.ts";
import type { Format } from "../../../src/modules/export/session.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createMockPdfWorld, type MockPdfHostOptions } from "./helpers/pdf-host.ts";

const modules = all.filter(({ of }) => of === exportModule);
const FILES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n", "Other.md": "x" };

async function running(options: MockPdfHostOptions = {}) {
  const pdf = await createMockPdfWorld({ files: FILES, ...options }), world = new World(5), opened: [readonly string[], Format | undefined][] = [];
  let module: ExportModule | undefined;
  const { host } = pdf.exports.ui;
  const mac = new Device(world, modules, "ada");
  const orbit: Orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), services: [
      offer(screens, { for: () => ({ host, here: null, note: signal(null), stay: (until: AbortSignal) => orbit.stay(orbit.me, until) }) as unknown as Screens }),
      offer(exportHost, { for: () => ({ open: async () => ({ adapter: pdf.adapter, word: pdf.word.adapter }), runs: found => {
        module = found as ExportModule | undefined;
        if (module) { module.open = (paths, format) => { opened.push([paths, format]); }; module.say = () => {}; }
      } }) }),
    ] }));
  await world.finish(orbit.caughtUp());
  const stop = orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  return { pdf, world, orbit, opened, get module() { return module; }, async end() { stop(); await world.finish(orbit.close()); pdf.dispose(); } };
}

describe("the export as a module", () => {
  it("opens for a note, a folder and several of them, and is offered for nothing else", { tags: ["export.pdf-batch", "export.pdf-replace"] }, async () => {
    const one = await running();
    try {
      const { orbit, world, opened } = one, call = (input: object) => world.finish(orbit.me.call(openExport, input as never));
      await call({ path: "Set/One.md" });
      await call({ path: "Set", format: "docx" });
      await call({ paths: ["Other.md", "Set"] });
      assert.deepEqual(opened, [[["Set/One.md"], undefined], [["Set"], "docx"], [["Other.md", "Set"], undefined]]);
      assert.deepEqual(one.module!.notesIn(["Other.md", "Set", "Set/One.md"]).map(({ path }) => path), ["Other.md", "Set/One.md", "Set/Two.md"]);
      assert.equal(orbit.me.may(openExport, { path: "Set/One.md" } as never).yes, true);
      const no = orbit.me.may(openExport, { path: "Picture.png" } as never);
      assert.equal(no.yes, false);
      await assert.rejects(() => call({ path: "Picture.png" }), (error: unknown) => error instanceof Refusal && error.code === "no-notes");
    } finally { await one.end(); }
  });

  it("takes Obsidian's own command only while the setting says so, and gives it back when it ends", { tags: ["export.pdf-replace"] }, async () => {
    const one = await running();
    const { orbit, world, opened, pdf } = one, print = () => { pdf.builtinState.proto.printToPdf(pdf.note("Other.md")); return [opened.length, pdf.builtinState.calls]; };
    const set = async (value: boolean) => { await world.finish(orbit.me.call(updateSettings, { set: { [replaceBuiltinPdf.id]: value }, for: replaceBuiltinPdf.for })); await world.finish(orbit.still()); };
    assert.deepEqual(print(), [1, 0]);
    await set(false);
    assert.deepEqual(print(), [1, 1]);
    await set(true);
    assert.deepEqual(print(), [2, 1]);
    await one.end();
    assert.deepEqual([print(), one.module], [[2, 2], undefined]);
  });

  it("remembers the options of the last export on this device, over what the old plugin had", { tags: ["export.pdf-replace"] }, async () => {
    const one = await running({ legacySettings: { pageSize: "Letter", scale: 85 } });
    try {
      assert.deepEqual([one.module!.settings.pageSize, one.module!.settings.scale], ["Letter", 85]);
      await one.world.finish(one.module!.pdf.rememberSettings({ ...one.module!.settings, pageSize: "A5" }, "/out"));
      await one.world.finish(one.module!.pdf.load());
      assert.deepEqual([one.module!.settings.pageSize, one.module!.settings.scale, one.module!.settings.lastDir], ["A5", 85, "/out"]);
    } finally { await one.end(); }
  });

  it("leaves the command of a phone to Word", async () => {
    const one = await running({ available: { available: false, reason: { zh: "手机", en: "phone" } } });
    try {
      assert.deepEqual([one.module!.canPrint, one.pdf.builtinState.proto.printToPdf(one.pdf.note("Other.md")), one.pdf.builtinState.calls], [false, undefined, 1]);
      const declared = (exportModule.gives ?? []).filter(gift => gift.to === ways).map(({ id, when }) => [id, when?.device]);
      assert.deepEqual(declared.filter(([, device]) => device === "computer").map(([id]) => id), ["export.run-pdf", "export.quick-pdf"]);
    } finally { await one.end(); }
  });
});
