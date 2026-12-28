import { Plugin } from "obsidian";
import { ExportPdfModule } from "./modules/export/pdf/module.ts";
import { createObsidianExportAdapter } from "./platform/export-adapter.ts";

export default class Orbit extends Plugin {
  exportPdf: ExportPdfModule | null = null;

  override async onload(): Promise<void> {
    const adapter = createObsidianExportAdapter(this);
    const pdf = new ExportPdfModule(adapter);
    this.exportPdf = pdf;
    await pdf.start();
  }

  override onExternalSettingsChange(): void {
    void this.exportPdf?.onExternalSettingsChange();
  }

  override onunload(): void {
    this.exportPdf?.stop();
    this.exportPdf = null;
  }
}
