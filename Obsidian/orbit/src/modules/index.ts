import type { Module } from "../kernel/index.ts";
import { config } from "../contracts/config.ts";

export const modules: readonly Module[] = [
  { of: config, load: () => import("./config/main.ts") },
];
