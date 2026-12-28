import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { exportModule, pdfCustomCss, replaceBuiltinPdf } from "../../../src/contracts/export.ts";
import { Orbit, updateSettings, type Json, type Setting } from "../../../src/kernel/index.ts";
import { modules as own } from "../../../src/modules/index.ts";
import { followChoices, takeOverChoices } from "../../../src/modules/export/choices.ts";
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
    finish: <T>(work: Promise<T>) => world.finish(work),
    set: async (of: Setting, value: Json) => { await world.finish(orbit.me.call(updateSettings, { set: { [of.id]: value }, for: of.for })); await world.finish(orbit.still()); },
    values: () => [orbit.me.setting(replaceBuiltinPdf), orbit.me.setting(pdfCustomCss)],
    async restart() { await world.finish(orbit.close()); orbit = await open(); },
  };
}

async function running(options: MockPdfHostOptions = {}) {
  const home = await kernel(), host = await createMockPdfWorld({ files: { [NOTE]: "# One\n" }, ...options });
  await home.finish(takeOverChoices(home.orbit.me, host.adapter));
  const stop = followChoices(home.orbit.me, next => host.module.choose(next));
  await home.settle();
  await host.module.start();
  return { home, host, end: () => { stop(); host.dispose(); } };
}

describe("the two settings of the export", () => {
  it("are declared as the register of settings holds them", () => {
    const rows = readFileSync(new URL("../../../scripts/settings/register.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line));
    for (const one of [replaceBuiltinPdf, pdfCustomCss] as readonly Setting[]) {
      const row = rows.find(({ id }) => id === one.id), type = one.type as unknown as { readonly multiline?: true; readonly placeholder?: unknown; readonly json: { readonly type: string; readonly maxLength?: number } };
      const { id, feature, name, what, says, words, when, level, normal } = one;
      assert.deepEqual({ id, feature, for: one.for, level, normal, name, what, says, words, when }, Object.fromEntries(["id", "feature", "for", "level", "normal", "name", "what", "says", "words", "when"].map(key => [key, row[key]])));
      assert.equal(one.at, `${row.page}/${row.group}`);
      assert.deepEqual([type.json.type, type.json.maxLength, type.multiline, type.placeholder], row.type.kind === "flag" ? ["boolean", undefined, undefined, undefined] : ["string", row.type.max, row.type.multiline, row.type.placeholder]);
      assert.deepEqual(one.replaces?.map(({ key }) => key), row.replaces.map((old: { edition: string; plugin: string; key: string }) => `${old.edition}/${old.plugin}/setting/${old.key}`));
    }
  });

  it("give Obsidian's own export back and replace it again while the plugin runs", async () => {
    const { home, host, end } = await running();
    try {
      const menu = () => host.triggerFileMenu(host.note(NOTE), "more-options", true).map(({ title }) => title);
      host.builtinState.proto.printToPdf(host.note(NOTE));
      assert.deepEqual([host.builtinState.calls, host.module.dialogs.size, menu()], [0, 1, []]);
      await home.set(replaceBuiltinPdf, false);
      host.builtinState.proto.printToPdf(host.note(NOTE));
      assert.deepEqual([host.builtinState.calls, host.module.dialogs.size, menu()], [1, 1, ["用 Orbit 导出为 PDF…"]]);
      await home.set(replaceBuiltinPdf, true);
      host.builtinState.proto.printToPdf(host.note(NOTE));
      assert.deepEqual([host.builtinState.calls, host.module.dialogs.size, menu()], [1, 2, []]);
    } finally { end(); }
  });

  it("put a changed CSS into the next export and never into the file of the dialog", async () => {
    const { home, host, end } = await running();
    try {
      await home.set(pdfCustomCss, "h1 { color: teal }");
      assert.equal(host.module.settings.customCss, "h1 { color: teal }");
      await host.module.rememberSettings({ ...host.module.settings, pageSize: "A5" });
      assert.equal(host.storedOwnData?.pageSize, "A5");
      assert.deepEqual(Object.keys(host.storedOwnData!).filter(key => key === "customCss" || key === "replaceBuiltin"), []);
      await host.module.onExternalSettingsChange();
      assert.equal(host.module.settings.customCss, "h1 { color: teal }");
    } finally { end(); }
  });

  for (const from of ["settings", "legacySettings"] as const) it(`are taken over from ${from === "settings" ? "this plugin's file" : "orbit-pdf"} and the old values stay where they are`, async () => {
    const old = { replaceBuiltin: false, customCss: "p { color: red }", pageSize: "A3" };
    const { home, host, end } = await running({ [from]: old });
    try {
      assert.deepEqual(home.values(), [false, "p { color: red }"]);
      assert.deepEqual([host.module.settings.replaceBuiltin, host.module.settings.customCss, host.module.settings.pageSize], [false, "p { color: red }", "A3"]);
      if (from === "settings") assert.deepEqual(host.storedOwnData, old);
    } finally { end(); }
  });

  it("are taken over once: what was changed or put back to normal afterwards stays so after a restart", async () => {
    const { home, host, end } = await running({ legacySettings: { replaceBuiltin: false, customCss: "p { color: red }" } });
    try {
      await home.set(replaceBuiltinPdf, null);
      await home.set(pdfCustomCss, "p { color: blue }");
      await home.restart();
      await home.finish(takeOverChoices(home.orbit.me, host.adapter));
      assert.deepEqual(home.values(), [true, "p { color: blue }"]);
    } finally { end(); }
  });

  it("skip an old value of the wrong kind and shorten CSS that is too long", async () => {
    const { home, end } = await running({ settings: { replaceBuiltin: "no", customCss: "x".repeat(20_001) } });
    try {
      assert.deepEqual(home.values(), [true, "x".repeat(20_000)]);
    } finally { end(); }
  });
});
