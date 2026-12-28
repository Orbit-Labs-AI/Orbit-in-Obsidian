import { Plugin } from "obsidian";
import { ExportModule, type ExportRunInput, type ExportRunOutput } from "./modules/export/index.ts";
import type { ExportPdfModule } from "./modules/export/pdf/module.ts";
import { createObsidianExportAdapter } from "./platform/export-adapter.ts";
import { createObsidianWordAdapter } from "./platform/word-adapter.ts";

export default class Orbit extends Plugin {
  exportModule: ExportModule | null = null;
  exportPdf: ExportPdfModule | null = null;

  override async onload(): Promise<void> {
    const adapter = createObsidianExportAdapter(this);
    const wordAdapter = createObsidianWordAdapter(this);
    const mod = new ExportModule(adapter, wordAdapter);
    this.exportModule = mod;
    this.exportPdf = mod.pdf;
    await mod.start();
  }

  runExport(input: ExportRunInput): Promise<ExportRunOutput> {
    if (!this.exportModule) throw new Error("Export module is not loaded.");
    return this.exportModule.run(input);
  }

  override onExternalSettingsChange(): void {
    void this.exportModule?.onExternalSettingsChange();
  }

  override onunload(): void {
    this.exportModule?.stop();
    this.exportModule = null;
    this.exportPdf = null;
  }
}
