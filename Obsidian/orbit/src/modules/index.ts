import { documentModule } from "../contracts/document.ts";
import type { Module } from "../kernel/index.ts";

export const modules: readonly Module[] = [
  { of: documentModule, load: () => import("./document/index.ts") },
];
