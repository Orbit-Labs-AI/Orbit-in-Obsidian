import type { StateField } from "@codemirror/state";
import { editorInfoField, MarkdownView } from "obsidian";
import { createObsidianPages as createPagesAdapter, type ObsidianPagesController } from "./adapter.ts";

export type { ObsidianPagesController, PageInternalsReport } from "./adapter.ts";

export function createObsidianPages(
  options: Omit<Parameters<typeof createPagesAdapter>[0], "markdownViewClass" | "editorInfoField">,
): ObsidianPagesController {
  return createPagesAdapter({
    ...options,
    markdownViewClass: MarkdownView as unknown as abstract new (...args: never[]) => unknown,
    editorInfoField: editorInfoField as unknown as StateField<unknown>,
  });
}
