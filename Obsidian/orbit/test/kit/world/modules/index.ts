import { cardPart } from "../contracts/cards.ts";
import { commentPart } from "../contracts/comments.ts";
import { taskPart } from "../contracts/tasks.ts";
import type { Module } from "../../../../src/kernel/index.ts";

export const modules: readonly Module[] = [
  { of: taskPart, load: () => import("./tasks/index.ts") },
  { of: commentPart, load: () => import("./comments/index.ts") },
  { of: cardPart, load: () => import("./cards/index.ts") },
];
