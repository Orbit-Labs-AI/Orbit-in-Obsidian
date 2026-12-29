import { deletionDecided, transferGuard, type Guard, type GuardReason, type Moving } from "../../../../src/contracts/guard.ts";
import { commentModule } from "../../../../src/contracts/comment.ts";
import { config } from "../../../../src/contracts/config.ts";
import { detailModule } from "../../../../src/contracts/detail.ts";
import { documentModule } from "../../../../src/contracts/document.ts";
import { editorModule } from "../../../../src/contracts/editor.ts";
import { syncModule } from "../../../../src/contracts/sync.ts";
import { contract, give, implement, type Module } from "../../../../src/kernel/index.ts";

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

const guard = contract({ id: "guard", signals: [deletionDecided], points: [transferGuard], gives: [give(transferGuard, { id: "guard.check", feature: "guard.private-folder", data: null })] });
export const modules: readonly Module[] = [
  { of: commentModule, load: () => import("../../../../src/modules/comment/wire.ts") },
  { of: config, load: () => import("../../../../src/modules/config/main.ts") },
  { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") },
  { of: documentModule, load: () => import("../../../../src/modules/document/index.ts") },
  { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") },
  { of: guard, load: async () => ({ default: implement(guard, () => ({ gives: { "guard.check": simpleGuard } })) }) },
  { of: syncModule, load: () => import("../../../../src/modules/sync/index.ts") },
];
