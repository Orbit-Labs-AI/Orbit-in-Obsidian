import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExportPdfModule } from "../../../src/modules/export/pdf/module.ts";
import { DEFAULT_SETTINGS, settingsFrom } from "../../../src/modules/export/pdf/settings.ts";
import { defaultPaperForLanguage } from "../../../src/shared/word-export.ts";
import { createMockPdfWorld } from "./helpers/pdf-host.ts";

const NOTES = {
  "Set/One.md": "# One\n",
  "Set/Two.md": "# Two\n",
  "Set/Sub/One.md": "# One again\n",
};

describe("PDF export settings and legacy migration", () => {
  it("has all 38 keys in DEFAULT_SETTINGS and replaces wrong-typed stored values by their defaults", async () => {
    assert.equal(Object.keys(DEFAULT_SETTINGS).length, 38);
    const parsed = settingsFrom({ pageSize: "A5", customCss: null, scale: "wide", outline: "yes", unknownKey: 42 });
    assert.deepEqual([parsed.pageSize, parsed.customCss, parsed.scale, parsed.outline], ["A5", "", DEFAULT_SETTINGS.scale, true]);
    assert.equal(Object.hasOwn(parsed, "unknownKey"), false);
    assert.equal(settingsFrom({ internalLinks: "path" }).internalLinks, "path");
    assert.equal(settingsFrom({ internalLinks: "embed" }).internalLinks, "embed");
    assert.equal(settingsFrom({ internalLinks: "invalid" }).internalLinks, "obsidian");
  });

  it("reads what the dialog remembers from legacy orbit-pdf data until this device has its own", async () => {
    const legacy = {
      ...DEFAULT_SETTINGS,
      replaceBuiltin: false,
      pageSize: "Letter",
      customWidth: 180,
      customHeight: 260,
      landscape: true,
      margin: "custom",
      marginTop: 15,
      marginRight: 14,
      marginBottom: 16,
      marginLeft: 13,
      zoomMode: "match",
      scale: 85,
      theme: "dark",
      pageBackground: false,
      includeTitle: false,
      showProperties: true,
      outline: false,
      expandCallouts: false,
      wrapCode: false,
      fitWide: false,
      avoidBreaks: false,
      breakBefore: "h2",
      headerLeft: "{{title}}",
      headerCenter: "{{vault}}",
      headerRight: "{{date}}",
      footerLeft: "{{time}}",
      footerCenter: "{{page}}",
      footerRight: "{{pages}}",
      hfFontSize: 11,
      fontFamily: '"Georgia"',
      cjkFont: '"Songti SC"',
      fontSize: 15,
      internalLinks: "plain",
      usePrintStyles: true,
      customCss: "h1 { letter-spacing: 0.02em; }",
      openAfterExport: false,
      multiMode: "separate",
      lastDir: "/legacy/exports",
    };
    const world = await createMockPdfWorld({ files: NOTES, legacySettings: legacy });
    try {
      await world.module.load();
      assert.deepEqual(world.module.settings, legacy);
      assert.equal(world.storedOwnData, null);
      await world.module.rememberSettings({ ...world.module.settings, pageSize: "B5" }, "/new/exports");
      const saved = world.storedOwnData as Record<string, unknown> | null;
      assert.equal(saved?.pageSize, "B5");
      assert.equal(saved?.replaceBuiltin, undefined);
      assert.equal(saved?.customCss, undefined);
      assert.equal(saved?.lastDir, "/new/exports");
    } finally {
      world.dispose();
    }
  });

  it("derives default paper size from Orbit language (A4 except en-US/en-CA) and ignores Obsidian OS-locale pageSize", async () => {
    const zhWorld = await createMockPdfWorld({
      files: NOTES,
      language: "zh",
      vaultConfig: {
        pdfExportSettings: {
          pageSize: "Letter",
          landscape: true,
          includeName: false,
          downscalePercent: 75,
          margin: "2",
        },
      },
    });
    try {
      await zhWorld.module.load();
      assert.deepEqual(
        [zhWorld.module.settings.pageSize, zhWorld.module.settings.landscape, zhWorld.module.settings.includeTitle, zhWorld.module.settings.scale, zhWorld.module.settings.margin],
        ["A4", true, false, 75, "narrow"],
      );
    } finally {
      zhWorld.dispose();
    }
    for (const [lang, expected] of [["zh", "A4"], ["zh-CN", "A4"], ["en", "A4"], ["en-GB", "A4"], ["en-US", "Letter"], ["en-CA", "Letter"]] as const) {
      assert.equal(defaultPaperForLanguage(lang), expected, lang);
      const world = await createMockPdfWorld({ files: NOTES, language: lang });
      try {
        const direct = new ExportPdfModule(world.adapter, { read: () => null, write: async () => {} }, () => lang.startsWith("zh") ? "zh" : "en");
        await direct.load();
        assert.equal(direct.settings.pageSize, expected, lang);
        direct.stop();
      } finally {
        world.dispose();
      }
    }
  });
});
