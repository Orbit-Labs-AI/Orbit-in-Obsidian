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

  it("reads what the dialog remembers from legacy orbit-pdf data without ever writing back to the old plugin", async () => {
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
      await world.module.start();
      assert.deepEqual(world.module.settings, { ...legacy, replaceBuiltin: true, customCss: "" });
      assert.equal(world.storedOwnData, null);
      await world.module.rememberSettings({ ...world.module.settings, pageSize: "B5" }, "/new/exports");
      assert.equal(world.legacyWrites.length, 0);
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
      await world.module.start();
      assert.deepEqual(
        [world.module.settings.pageSize, world.module.settings.landscape, world.module.settings.includeTitle, world.module.settings.scale, world.module.settings.margin],
        ["Legal", true, false, 75, "narrow"],
      );
    } finally {
      world.dispose();
    }
  });

  it("starts with defaults when settings cannot be read and never overwrites the unreadable file after an export", async () => {
    const world = await createMockPdfWorld({ files: NOTES, settingsState: "unreadable" });
    try {
      await world.module.start();
      assert.equal(world.module.settings.pageSize, "A4");
      assert.equal(world.module.settingsUnreadable, true);
      await world.module.rememberSettings({ ...world.module.settings, pageSize: "A3" }, "/out");
      assert.equal(world.storedState, "unreadable");
      assert.equal(world.storedOwnData, null);
    } finally {
      world.dispose();
    }
  });

  it("notifies and keeps in-memory options when saving settings fails", async () => {
    const world = await createMockPdfWorld({ files: NOTES, settings: { pageSize: "A4" }, failSaveWrite: true });
    try {
      await world.module.start();
      await world.module.rememberSettings({ ...world.module.settings, pageSize: "A3" }, "/out");
      assert.ok(world.messages.some(msg => msg.includes("设置没有保存")), world.messages.join(" | "));
      assert.equal(world.module.settings.pageSize, "A3");
    } finally {
      world.dispose();
    }
  });

  it("takes over options written externally by another device or sync tool", async () => {
    const world = await createMockPdfWorld({ files: NOTES, settings: { pageSize: "A4", customCss: "" } });
    try {
      await world.module.start();
      world.storedOwnData = { pageSize: "Legal", customCss: "p{color:blue}", unknown: 1 };
      await world.module.onExternalSettingsChange();
      assert.equal(world.module.settings.pageSize, "Legal");
      assert.equal(world.module.settings.customCss, "");
      assert.equal(Object.hasOwn(world.module.settings, "unknown"), false);
    } finally {
      world.dispose();
    }
  });
});
