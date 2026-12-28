import { documentModule } from "../contracts/document.ts";
import { projectModule } from "../contracts/project.ts";
import { taskModule } from "../contracts/task.ts";
import type { Module } from "../kernel/index.ts";

export const modules: readonly Module[] = [
  { of: documentModule, load: () => import("./document/index.ts") },
  { of: projectModule, load: () => import("./project/index.ts") },
  { of: taskModule, load: () => import("./task/index.ts") },
];
