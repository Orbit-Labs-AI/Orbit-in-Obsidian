import type { Module } from "../../../../src/kernel/index.ts";
import { guideUnpackCounts } from "../../../../src/ui/index.ts";

(globalThis as Record<string, unknown>).__orbitGuideUnpackCounts = guideUnpackCounts;

export const modules: readonly Module[] = [];
