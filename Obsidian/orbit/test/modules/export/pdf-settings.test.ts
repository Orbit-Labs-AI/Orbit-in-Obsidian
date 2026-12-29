import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_SETTINGS, settingsFrom } from "../../../src/modules/export/pdf/settings.ts";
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
      assert.deepEqual(world.module.settings, { ...legacy, replaceBuiltin: true, customCss: "" });
      assert.equal(world.storedOwnData, null);
      await world.module.rememberSettings({ ...world.module.settings, pageSize: "B5" }, "/new/exports");
      const saved = world.storedOwnData as Record<string, unknown> | null;
      assert.equal(saved?.pageSize, "B5");
      assert.equal(saved?.lastDir, "/new/exports");
    } finally {
      world.dispose();
    }
  });

  it("imports Obsidian built-in pdfExportSettings when both own and legacy settings are missing", async () => {
    const world = await createMockPdfWorld({
      files: NOTES,
      vaultConfig: {
        pdfExportSettings: {
          pageSize: "Legal",
          landscape: true,
          includeName: false,
          downscalePercent: 75,
          margin: "2",
        },
      },
    });
    try {
      await world.module.load();
      assert.deepEqual(
        [world.module.settings.pageSize, world.module.settings.landscape, world.module.settings.includeTitle, world.module.settings.scale, world.module.settings.margin],
        ["Legal", true, false, 75, "narrow"],
      );
    } finally {
      world.dispose();
    }
  });
});
