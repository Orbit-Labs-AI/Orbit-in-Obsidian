import { editorModule } from "../contracts/editor.ts";
import type { Module } from "../kernel/index.ts";

export const modules: readonly Module[] = [
  { of: editorModule, load: () => import("./editor/index.ts") },
];
