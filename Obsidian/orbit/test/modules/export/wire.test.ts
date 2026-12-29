import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signal } from "@preact/signals";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { docmodelModule } from "../../../src/contracts/docmodel.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { act, embedModule, linkedKinds, openHere, type LinkedNow } from "../../../src/contracts/embed.ts";
import { exportHost, exportModule, getMarkdown, openExport, replaceBuiltinPdf } from "../../../src/contracts/export.ts";
import { lifecycleModule, noteLinks } from "../../../src/contracts/lifecycle.ts";
import { contract, files as filesService, give, implement, offer, Orbit, pages, Refusal, updateSettings, ways, type FileInfo, type Files, type Key, type Module } from "../../../src/kernel/index.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { modules as all } from "../../../src/modules/index.ts";
import type { ExportModule } from "../../../src/modules/export/module.ts";
import type { Format } from "../../../src/modules/export/session.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createMockPdfWorld, type MockPdfHostOptions } from "./helpers/pdf-host.ts";

const modules = all.filter(({ of }) => of === exportModule);
const FILES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n", "Other.md": "x" };

async function running(options: MockPdfHostOptions = {}, kind: "solo" | "team" = "solo") {
  const pdf = await createMockPdfWorld({ files: FILES, ...options }), world = new World(5), opened: [readonly string[], Format | undefined, string | undefined][] = [];
  let module: ExportModule | undefined;
  const { host } = pdf.exports.ui;
  const mac = new Device(world, modules, "ada");
  const orbit: Orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), workspace: { kind, name: "Vault" }, services: [
      offer(screens, { for: () => ({ host, here: null, note: signal(null), stay: (until: AbortSignal) => orbit.stay(orbit.me, until) }) as unknown as Screens }),
      offer(exportHost, { for: () => ({ open: async () => ({ adapter: pdf.adapter, word: pdf.word.adapter }), runs: found => {
        module = found as ExportModule | undefined;
        if (module) { module.open = (files, format, from) => { opened.push([files.map(({ path }) => path), format, from]); }; module.say = () => {}; }
      } }) }),
    ] }));
  await world.finish(orbit.caughtUp());
  const stop = orbit.me.items(startsWithOrbit, () => {});
  await world.finish(orbit.still());
  return { pdf, world, orbit, opened, get module() { return module; }, async end() { stop(); await world.finish(orbit.close()); pdf.dispose(); } };
}

describe("the export as a module", () => {
  it("opens for a note, a folder and several of them, each note once, and says so where there is none", { tags: ["export.pdf-batch", "export.pdf-replace"] }, async () => {
    const one = await running();
    try {
      const { orbit, world, opened } = one, call = (input: object) => world.finish(orbit.me.call(openExport, input as never));
      await call({ path: "Set/One.md" });
      await call({ path: "Set", format: "docx" });
      await call({ path: "Other.md", format: "md" });
      await call({ paths: ["Other.md", "Set", "Set/One.md"] });
      assert.deepEqual(opened, [
        [["Set/One.md"], undefined, "Set/One.md"], [["Set/One.md", "Set/Two.md"], "docx", "Set"], [["Other.md"], "md", "Other.md"], [["Other.md", "Set/One.md", "Set/Two.md"], undefined, undefined],
      ]);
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

  it("runs while every other module is off, and speaks Orbit's language, not that of the program", { tags: ["export.pdf-standalone"] }, async () => {
    const one = await running({ language: "en" });
    try {
      assert.deepEqual([modules.length, one.module!.canPrint], [1, true]);
      const { host } = one.pdf.exports.ui;
      (host.language as { value: "zh" | "en" }).value = "zh";
      assert.deepEqual([one.module!.pdf.engineHost.t("Properties"), one.module!.inLanguage(["是", "yes"])], ["属性", "是"]);
      (host.language as { value: "zh" | "en" }).value = "en";
      assert.deepEqual([one.module!.pdf.engineHost.t("Properties"), one.module!.inLanguage(["是", "yes"])], ["Properties", "yes"]);
    } finally { await one.end(); }
  });

  it("the production adapter lets a person alone export his private preview, and refuses it in a team before opening vault contents", { tags: ["export.redact"] }, async () => {
    const team = await running({ files: { "Private/Diary.md": "not for export" } }, "team");
    try {
      let opened = false;
      team.pdf.adapter.readNoteMarkdown = async () => { opened = true; return "not for export"; };
      await assert.rejects(team.module!.adapter.readNoteMarkdown(team.pdf.note("Private/Diary.md")), { code: "no-note" });
      assert.equal(opened, false);
    } finally { await team.end(); }
    const solo = await running({ files: { "Private/Diary.md": "my own private words" } }, "solo");
    try {
      assert.equal(await solo.module!.adapter.readNoteMarkdown(solo.pdf.note("Private/Diary.md")), "my own private words");
    } finally { await solo.end(); }
  });

  it("converts readable item links on PDF/Word and Markdown export while hiding missing or private items", { tags: ["embed.paper"] }, async () => {
    const noteText = "See [Old](obsidian://orbit?task=t1), [Secret](obsidian://orbit?task=priv1) and [Missing](obsidian://orbit?task=none).";
    const pdf = await createMockPdfWorld({ files: { "Set/One.md": noteText } });
    const world = new World(5);
    let module: ExportModule | undefined;
    const { host } = pdf.exports.ui;
    const memPages = new MemoryPages();
    memPages.files.set("Set/One.md", noteText);
    const fakeItems = contract({
      id: "fakeexportembed",
      name: { zh: "导出测试条目", en: "Export embed test items" },
      what: { zh: "测试", en: "Test" },
      gives: [
        give(linkedKinds, { id: "fakeexportembed.task" as const, feature: "embed.link", data: { kind: "task", name: { zh: "任务", en: "Task" }, icon: "check", opens: (item: Key) => act(openHere, { path: item }, []) } }),
      ],
    });
    const fakeMod: Module = {
      of: fakeItems,
      load: async () => ({
        default: implement(fakeItems, () => ({
          gives: {
            "fakeexportembed.task": {
              watch: (item: Key, stay: { readPrivate(): boolean }, show: (now: LinkedNow) => void) => {
                if (item === "task:t1") show({ is: "here", title: "Ship release", state: { words: { zh: "进行中", en: "In progress" }, mark: "in-progress" }, steps: [] });
                else if (item === "task:priv1" && stay.readPrivate()) show({ is: "here", title: "Secret Canary", state: { words: { zh: "私密", en: "Private" }, mark: "in-progress" }, steps: [] });
                else show({ is: "unknown" });
                return () => {};
              },
            },
          },
        })),
      }),
    };
    const needed = new Set<string>([exportModule.id, embedModule.id, documentModule.id, docmodelModule.id, editorModule.id, detailModule.id, lifecycleModule.id]);
    const mods = [...all.filter(({ of }) => needed.has(of.id)), fakeMod];
    const mac = new Device(world, mods, "ada");
    const info = (path: string): FileInfo => ({ path, bytes: memPages.files.get(path)!.length, changed: 1, folder: false });
    const vault: Files = {
      all: () => [...memPages.files.keys()].map(info),
      get: path => (memPages.files.has(path) ? info(path) : undefined),
      read: async path => memPages.files.get(path)!,
      bytes: async path => new TextEncoder().encode(memPages.files.get(path)!),
      write: async () => false,
      move: async () => false,
      trash: async () => {},
    };
    const orbit: Orbit = await world.finish(Orbit.open(mac.host(), mac.modules, {
      ...mac.setup(),
      services: [
        offer(filesService, { for: () => vault }),
        offer(noteLinks, { for: () => ({ follow: () => null, backlinks: () => [], unresolved: () => [] }) as never }),
        offer(pages, memPages),
        offer(screens, { for: () => ({ host, here: null, note: signal(null), notes: { text: async () => null, picked: () => null, show: async () => "shown", cursor: () => null }, stay: (until: AbortSignal) => orbit.stay(orbit.me, until) }) as unknown as Screens }),
        offer(exportHost, { for: () => ({ open: async () => ({ adapter: pdf.adapter, word: pdf.word.adapter }), runs: found => { module = found as ExportModule | undefined; } }) }),
      ],
    }));
    try {
      await world.finish(orbit.caughtUp());
      await world.finish(orbit.part("export").start());
      await world.finish(orbit.part("embed").start());
      await world.finish(orbit.part("fakeexportembed").start());
      const pdfWordMd = await module!.adapter.readNoteMarkdown(pdf.note("Set/One.md"));
      assert.match(pdfWordMd, /See Ship release（进行中，\d{4}-\d{2}-\d{2}）, 未知条目 and 未知条目\./);
      assert.ok(!pdfWordMd.includes("obsidian://"));
      assert.ok(!pdfWordMd.includes("Secret Canary"));
      const { out: mdOut } = await world.finish(orbit.me.call(getMarkdown, { file: "Set/One.md", reader: "github" }));
      assert.match(mdOut.text, /See Ship release（进行中，\d{4}-\d{2}-\d{2}）, 未知条目 and 未知条目\./);
      assert.ok(!mdOut.text.includes("obsidian://"));
      assert.ok(!mdOut.text.includes("Secret Canary"));
    } finally {
      await world.finish(orbit.close());
      pdf.dispose();
    }
  });

  it("leaves the command of a phone to Word", async () => {
    const one = await running({ available: { available: false, reason: { zh: "手机", en: "phone" } } });
    try {
      assert.deepEqual([one.module!.canPrint, one.pdf.builtinState.proto.printToPdf(one.pdf.note("Other.md")), one.pdf.builtinState.calls], [false, undefined, 1]);
      const declared = (exportModule.gives ?? []).filter(gift => gift.to === ways).map(({ id, when }) => [id, when?.device]);
      assert.deepEqual(declared.filter(([, device]) => device === "computer").map(([id]) => id), ["export.run"]);
    } finally { await one.end(); }
  });
});
