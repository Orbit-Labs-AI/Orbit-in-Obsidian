import assert from "node:assert/strict";
import { test } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { decisionModule, decisions, quickDecision } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { keepIntent } from "../../../src/contracts/docmodel.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, implement, type Module } from "../../../src/kernel/index.ts";
import { desk, DELTA } from "../docmodel/desk.ts";

test("a failed save receipt never leaves a card in place of the selected words without its decision", { tags: ["decision.quick", "decision.places"] }, async () => {
  let interrupted = false;
  const access = contract({ id: "access", name: { en: "Access", zh: "权限" }, what: { en: "Interrupt a save receipt", zh: "中断保存回执" }, guards: true });
  const guard: Module = {
    of: access,
    load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true,
      may({ operation, input }) {
        if (!interrupted && operation === keepIntent && input && typeof input === "object" && "state" in input && input.state === "saved") {
          interrupted = true;
          return { yes: false, code: "failed", says: { en: "Save receipt unavailable", zh: "保存回执不可用" } };
        }
        return { yes: true };
      },
    } })) }),
  };
  const before = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nKeep these words.\r\n";
  const one = await desk({ [DELTA]: before }, true, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
    guard,
  ]);
  try {
    await one.world.finish(one.orbit.part("document").start());
    await one.world.finish(one.orbit.part("decision").start());
    await one.world.run();
    const { version } = await one.read({ file: DELTA });
    const text = before.replaceAll("\r\n", "\n");
    try {
      await one.finish(one.orbit.me.call(quickDecision, {
        path: DELTA, at: text.indexOf("- Smooth"), end: text.indexOf("\n\n"), since: version,
      }));
    } catch (error) {
      assert.equal((error as { code?: string }).code, "failed");
    }
    assert.ok(interrupted);
    const after = one.pages.files.get(DELTA);
    const rows = [...one.orbit.me.all(decisions)];
    if (rows.length === 0) assert.equal(after, before);
    else {
      assert.equal(rows.length, 1);
      assert.ok(after && after.includes(rows[0]!.key));
      assert.deepEqual(rows[0]!.options.map(option => option.words), ["Smooth", "Rough"]);
      assert.ok(after.endsWith("Keep these words.\r\n"));
    }
  } finally {
    await one.close();
  }
});

test("when a save receipt fails and someone edits the note before rollback, the concurrent edit and decision are both kept", { tags: ["decision.quick", "decision.places"] }, async () => {
  let interrupted = false;
  let editedDuringFailure: (() => void) | null = null;
  const access = contract({ id: "access", name: { en: "Access", zh: "权限" }, what: { en: "Interrupt a save receipt", zh: "中断保存回执" }, guards: true });
  const guard: Module = {
    of: access,
    load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true,
      may({ operation, input }) {
        if (!interrupted && operation === keepIntent && input && typeof input === "object" && "state" in input && input.state === "saved") {
          interrupted = true;
          editedDuringFailure?.();
          return { yes: false, code: "failed", says: { en: "Save receipt unavailable", zh: "保存回执不可用" } };
        }
        return { yes: true };
      },
    } })) }),
  };
  const before = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nKeep these words.\r\n";
  const one = await desk({ [DELTA]: before }, true, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
    guard,
  ]);
  try {
    await one.world.finish(one.orbit.part("document").start());
    await one.world.finish(one.orbit.part("decision").start());
    await one.world.run();
    const { version } = await one.read({ file: DELTA });
    const text = before.replaceAll("\r\n", "\n");
    editedDuringFailure = () => {
      const current = one.pages.files.get(DELTA) ?? "";
      one.pages.files.set(DELTA, current + "Added meanwhile.\r\n");
    };
    await assert.rejects(
      one.finish(one.orbit.me.call(quickDecision, {
        path: DELTA, at: text.indexOf("- Smooth"), end: text.indexOf("\n\n"), since: version,
      })),
      (error: unknown) => (error as { code?: string }).code === "failed",
    );
    assert.ok(interrupted);
    const after = one.pages.files.get(DELTA);
    const rows = [...one.orbit.me.all(decisions)];
    assert.equal(rows.length, 1);
    assert.ok(after && after.includes(rows[0]!.key));
    assert.deepEqual(rows[0]!.options.map(option => option.words), ["Smooth", "Rough"]);
    assert.ok(after.endsWith("Keep these words.\r\nAdded meanwhile.\r\n"));
  } finally {
    await one.close();
  }
});

test("when a save receipt fails and the card ID line is changed before rollback, the decision and both options stay", { tags: ["decision.quick", "decision.places"] }, async () => {
  let interrupted = false;
  let editedDuringFailure: (() => void) | null = null;
  const access = contract({ id: "access", name: { en: "Access", zh: "权限" }, what: { en: "Interrupt a save receipt", zh: "中断保存回执" }, guards: true });
  const guard: Module = {
    of: access,
    load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true,
      may({ operation, input }) {
        if (!interrupted && operation === keepIntent && input && typeof input === "object" && "state" in input && input.state === "saved") {
          interrupted = true;
          editedDuringFailure?.();
          return { yes: false, code: "failed", says: { en: "Save receipt unavailable", zh: "保存回执不可用" } };
        }
        return { yes: true };
      },
    } })) }),
  };
  const before = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nKeep these words.\r\n";
  const one = await desk({ [DELTA]: before }, true, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
    guard,
  ]);
  try {
    await one.world.finish(one.orbit.part("document").start());
    await one.world.finish(one.orbit.part("decision").start());
    await one.world.run();
    const { version } = await one.read({ file: DELTA });
    const text = before.replaceAll("\r\n", "\n");
    editedDuringFailure = () => {
      const current = one.pages.files.get(DELTA) ?? "";
      one.pages.files.set(DELTA, current.replace(/id: decision:[^\r\n]+/, "id: decision:edited"));
    };
    await assert.rejects(
      one.finish(one.orbit.me.call(quickDecision, {
        path: DELTA, at: text.indexOf("- Smooth"), end: text.indexOf("\n\n"), since: version,
      })),
      (error: unknown) => (error as { code?: string }).code === "failed",
    );
    assert.ok(interrupted);
    const after = one.pages.files.get(DELTA);
    const rows = [...one.orbit.me.all(decisions)];
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]!.options.map(option => option.words), ["Smooth", "Rough"]);
    assert.ok(after && after.includes("id: decision:edited"));
    assert.ok(after.endsWith("Keep these words.\r\n"));
  } finally {
    await one.close();
  }
});

test("when a save receipt fails and the note can no longer be read, the decision and both options stay", { tags: ["decision.quick", "decision.places"] }, async () => {
  let interrupted = false;
  let removedDuringFailure: (() => void) | null = null;
  const access = contract({ id: "access", name: { en: "Access", zh: "权限" }, what: { en: "Interrupt a save receipt", zh: "中断保存回执" }, guards: true });
  const guard: Module = {
    of: access,
    load: async () => ({ default: implement(access, () => ({ guard: {
      sees: () => true,
      may({ operation, input }) {
        if (!interrupted && operation === keepIntent && input && typeof input === "object" && "state" in input && input.state === "saved") {
          interrupted = true;
          removedDuringFailure?.();
          return { yes: false, code: "failed", says: { en: "Save receipt unavailable", zh: "保存回执不可用" } };
        }
        return { yes: true };
      },
    } })) }),
  };
  const before = "Which paper?\r\n- Smooth\r\n- Rough\r\n\r\nKeep these words.\r\n";
  const one = await desk({ [DELTA]: before }, true, [
    { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
    { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
    { of: taskModule, load: () => import("../../../src/modules/task/index.ts") },
    { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
    { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
    { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") },
    guard,
  ]);
  try {
    await one.world.finish(one.orbit.part("document").start());
    await one.world.finish(one.orbit.part("decision").start());
    await one.world.run();
    const { version } = await one.read({ file: DELTA });
    const text = before.replaceAll("\r\n", "\n");
    removedDuringFailure = () => {
      one.pages.files.delete(DELTA);
    };
    await assert.rejects(
      one.finish(one.orbit.me.call(quickDecision, {
        path: DELTA, at: text.indexOf("- Smooth"), end: text.indexOf("\n\n"), since: version,
      })),
      (error: unknown) => (error as { code?: string }).code === "failed",
    );
    assert.ok(interrupted);
    const rows = [...one.orbit.me.all(decisions)];
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]!.options.map(option => option.words), ["Smooth", "Rough"]);
  } finally {
    await one.close();
  }
});
