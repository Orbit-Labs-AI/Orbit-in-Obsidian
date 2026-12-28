import type { Module } from "../../../src/kernel/index.ts";
import { edgeModules } from "./edges.ts";
import { sampleModule } from "./sample.ts";

export const modules: readonly Module[] = [sampleModule], withEdges: readonly Module[] = [...modules, ...edgeModules];
