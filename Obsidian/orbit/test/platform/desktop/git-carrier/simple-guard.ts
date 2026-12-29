import { guardModule, type Guard, type GuardReason, type Moving } from "../../../../src/contracts/guard.ts";
import { implement, type Module } from "../../../../src/kernel/index.ts";
import { modules as own } from "../../../../src/modules/index.ts";

const many = 100;
const simple = async (files: readonly Moving[]) => {
  const mass = files.filter(({ gone }) => gone).length > many, held = new Map<string, GuardReason>();
  for (const { path, gone, ignored, tracked } of files) {
    if (gone && mass) held.set(path, "many");
    else if (ignored !== false && !tracked) held.set(path, "excluded");
  }
  return held;
};
export const simpleGuard: Guard = { going: simple, coming: simple };

const guard: Module = { of: guardModule, load: async () => ({ default: implement(guardModule, () => ({ gives: { "guard.transfer": simpleGuard } })) }) };
export const modules: readonly Module[] = [...own.filter(({ of }) => of.id !== "guard"), guard];
