import type { Module } from "../../../src/kernel/index.ts";
import { modules as answering } from "../agent/stand-in.modules.ts";
import { modules as choosing } from "./asking.modules.ts";

const models = choosing.find(({ of }) => of.id === "model")!;
export const modules: readonly Module[] = answering.map(one => one.of.id === "model" ? models : one);
