import type { Guard, GuardReason, Moving } from "../../../../src/contracts/guard.ts";

const many = 100;
const simple = async (files: readonly Moving[]) => {
  const mass = files.filter(({ gone }) => gone).length > many, held = new Map<string, GuardReason>();
  for (const { path, gone, ignored, tracked } of files) {
    if (gone && mass) held.set(path, "many");
    else if (ignored !== false && !tracked) held.set(path, "excluded");
  }
  return held;
};
export const simpleGuard: Guard = {
  going: simple, coming: simple, limit: many, generation: 0, ignoresChanged() {}, delivered() {}, excluded: () => false, async beforeWrite() {},
  privacy: (_, ignored) => ignored === null ? "unknown" : ignored ? "private" : "shared",
};
