import { commentModule } from "../contracts/comment.ts";
import type { Module } from "../kernel/index.ts";

export const modules: readonly Module[] = [
  { of: commentModule, load: () => import("./comment/wire.ts") },
];
