import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule, recordRule } from "../../../src/contracts/access.ts";
import { createTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import {
  collection, contract, implement, key, operation, shape, text, writes,
  type May, type Module, type Operation, type Setup,
} from "../../../src/kernel/index.ts";
import { readLine } from "../../../src/kernel/store/act.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";

const legacyItems = collection({
  id: "opsrest.legacy",
  feature: "ops.admin-receipt",
  key: { key: key("legacy") },
  fields: { title: text(200) },
});
const importLegacy = operation({
  id: "opsrest.import",
  feature: "ops.admin-receipt",
  does: "write",
  agent: "never",
  name: { en: "Import legacy item", zh: "导入旧记录" },
  what: { en: "Import one old record.", zh: "导入一条旧记录。" },
  input: shape({ id: key("legacy"), title: text(200), owner: text(80) }),
  writes: [writes(legacyItems, { create: true, fields: ["title"] })],
  says: () => "Import legacy item",
});
const editLegacy = operation({
  id: "opsrest.edit-legacy",
  feature: "ops.admin-receipt",
  does: "write",
  agent: "may",
  name: { en: "Edit legacy item", zh: "编辑旧记录" },
  what: { en: "Edit one legacy record.", zh: "编辑一条旧记录。" },
  input: shape({ id: key("legacy"), title: text(200) }),
  writes: [writes(legacyItems, { fields: ["title"] })],
  says: () => "Edit legacy item",
});
const legacyContract = contract({
  id: "opsrest",
  collections: [legacyItems],
  operations: { importLegacy, editLegacy },
});
const legacyModule: Module = {
  of: legacyContract,
  load: async () => ({
    default: implement(legacyContract, () => ({
      operations: {
        importLegacy(tx, { id, title, owner }) {
          tx.takeOver(legacyItems, id, {
            from: "dev23",
            place: "Collaboration/log/admin/2026-09/item.json",
            edition: "team",
            by: { person: owner },
            at: "2026-09-10T10:00:00.000Z",
            made: { by: { person: owner }, at: "2026-09-09T09:00:00.000Z" },
            values: { title },
          });
        },
        editLegacy(tx, { id, title }) {
          tx.change(legacyItems, id, { title });
        },
      },
    })),
  }),
};

test("a maintainer edit keeps the original owner, records the maintainer in history, keeps dev.23 receipts readable, and stays hidden alone", { tags: ["ops.admin-receipt"] }, async () => {
  const world = new World(21);
  const teamDevice = new Device(world, [...taskModules, legacyModule], "gh-keeper");
  teamDevice.setup = (): Setup => ({ person: "gh-keeper", workspace: { kind: "team", name: "Press" } });
  const team = await teamDevice.open();
  const ann = team.as({ person: "gh-ann" }, "window");
  const bo = team.as({ person: "gh-bo" }, "window");

  const taskKey = (await world.finish(ann.call(createTask, { title: "Draft", editing: "asker" }))).out.tasks[0]!;
  await assert.rejects(world.finish(bo.call(updateTask, { tasks: [taskKey], set: { title: "No" } })), { code: "not-allowed" });
  team.setRole("maintainer");
  await world.finish(team.me.call(updateTask, { tasks: [taskKey], set: { title: "Revised" } }));

  const taskRow = team.me.get(tasks, taskKey)!;
  assert.equal(taskRow.$.made.by?.person, "gh-ann");
  assert.equal(taskRow.$.last.by?.person, "gh-keeper");
  const taskHistory = await world.finish(team.store.history(tasks, taskKey));
  assert.equal(taskHistory.length, 2);
  assert.equal(taskHistory[0]!.by.person, "gh-ann");
  assert.equal(taskHistory[0]!.do[0]!.made, true);
  assert.equal(taskHistory[1]!.by.person, "gh-keeper");
  assert.equal(taskHistory[1]!.do[0]!.made, undefined);
  assert.equal(taskHistory[1]!.do[0]!.set.title, "Revised");
  for (const act of taskHistory) {
    assert.deepEqual(readLine(JSON.stringify(act)), act);
  }

  const legacyId = "legacy:item0001" as const;
  await world.finish(team.me.call(importLegacy, { id: legacyId, title: "Old", owner: "gh-ann" }, { press: team.press() }));
  await world.finish(team.me.call(editLegacy, { id: legacyId, title: "Updated" }));
  const legacyRow = team.me.get(legacyItems, legacyId)!;
  assert.equal(legacyRow.$.made.by?.person, "gh-ann");
  assert.equal(legacyRow.$.made.old?.from, "dev23");
  assert.equal(legacyRow.$.made.old?.place, "Collaboration/log/admin/2026-09/item.json");
  assert.equal(legacyRow.$.made.old?.broughtBy?.person, "gh-keeper");
  assert.equal(legacyRow.$.last.by?.person, "gh-keeper");
  assert.equal(legacyRow.$.last.old, undefined);
  const legacyHistory = await world.finish(team.store.history(legacyItems, legacyId));
  assert.equal(legacyHistory.length, 2);
  assert.equal(legacyHistory[0]!.do[0]!.old?.from, "dev23");
  assert.equal(legacyHistory[1]!.by.person, "gh-keeper");
  for (const act of legacyHistory) {
    assert.deepEqual(readLine(JSON.stringify(act)), act);
  }
  await teamDevice.close();

  const soloWorld = new World(22);
  const soloDevice = new Device(soloWorld, [legacyModule], "me");
  const solo = await soloDevice.open();
  assert.equal(solo.unmet({ workspace: "team", role: "maintainer" }), "workspace");
  assert.equal(solo.unmet({ role: "maintainer" }), "role");
  await soloWorld.finish(solo.me.call(importLegacy, { id: legacyId, title: "Kept", owner: "gh-ann" }, { press: solo.press() }));
  const kept = solo.me.get(legacyItems, legacyId)!;
  assert.equal(kept.$.made.by?.person, "gh-ann");
  assert.equal(kept.$.made.old?.from, "dev23");
  await soloDevice.close();
});

const verdictItems = collection({
  id: "verdict.items",
  feature: "ops.edit-verdict",
  key: { key: key("verdict") },
  fields: { title: text(200) },
});
const label = { en: "Verdict item", zh: "判定项" };
const editOpen = operation({
  id: "verdict.open",
  feature: "ops.edit-verdict",
  does: "write",
  agent: "may",
  inNotes: true,
  name: label,
  what: label,
  input: shape({ id: key("verdict"), title: text(200) }),
  writes: [writes(verdictItems, { create: true, fields: ["title"] })],
  says: () => "Edit verdict item",
});
const editWindowOnly = operation({
  id: "verdict.window",
  feature: "ops.edit-verdict",
  does: "write",
  agent: "may",
  name: label,
  what: label,
  input: shape({ id: key("verdict"), title: text(200) }),
  writes: [writes(verdictItems, { create: true, fields: ["title"] })],
  says: () => "Edit outside note",
});
const editPersonOnly = operation({
  id: "verdict.person",
  feature: "ops.edit-verdict",
  does: "write",
  agent: "never",
  inNotes: true,
  name: label,
  what: label,
  input: shape({ id: key("verdict"), title: text(200) }),
  writes: [writes(verdictItems, { create: true, fields: ["title"] })],
  says: () => "Edit as person",
});

type VerdictMode = "allow" | "notice" | "deny" | "not-ready" | "bad-notice";
const noticeWords = { en: "Allowed with a reminder.", zh: "允许操作，但请注意。" };
const deniedWords = { en: "This change is blocked.", zh: "当前不允许此修改。" };

const verdictOwner = (mode: () => VerdictMode, startGate?: Promise<void>): Module => {
  const of = contract({
    id: "verdict",
    needs: [accessModule],
    collections: [verdictItems],
    operations: { editOpen, editWindowOnly, editPersonOnly },
    gives: [recordRule(verdictItems, (): May => {
      const current = mode();
      if (current === "deny") return { yes: false, code: "not-allowed", says: deniedWords };
      if (current === "notice") return { yes: true, notice: noticeWords };
      if (current === "bad-notice") return { yes: true, notice: { en: 42 } } as unknown as May;
      return { yes: true };
    })],
  });
  return {
    of,
    load: async () => {
      if (startGate) await startGate;
      return {
        default: implement(of, () => ({
          operations: {
            editOpen: (tx, { id, title }) => {
              if (tx.get(verdictItems, id)) tx.change(verdictItems, id, { title });
              else tx.create(verdictItems, { title }, { key: id });
            },
            editWindowOnly: (tx, { id, title }) => {
              if (tx.get(verdictItems, id)) tx.change(verdictItems, id, { title });
              else tx.create(verdictItems, { title }, { key: id });
            },
            editPersonOnly: (tx, { id, title }) => {
              if (tx.get(verdictItems, id)) tx.change(verdictItems, id, { title });
              else tx.create(verdictItems, { title }, { key: id });
            },
          },
        })),
      };
    },
  };
};

test("window, note, agent and cli get the same verdict before the button and at the attempt", { tags: ["ops.edit-verdict"] }, async () => {
  let mode: VerdictMode = "allow";
  let releaseReady!: () => void;
  const holdReady = new Promise<void>(resolve => { releaseReady = resolve; });
  const guardContract = contract({ id: "opsguard", guards: true, name: label, what: label });
  const guardModule: Module = {
    of: guardContract,
    load: async () => ({
      default: implement(guardContract, () => ({
        guard: {
          sees: () => true,
          may: ({ operation: op }) => {
            if (op === editWindowOnly || op === editPersonOnly) return { yes: true };
            if (mode === "not-ready") return { yes: false, code: "not-ready", says: { en: "Rules are still loading.", zh: "规则仍在加载。" } };
            if (mode === "deny") return { yes: false, code: "not-allowed", says: deniedWords };
            if (mode === "notice") return { yes: true, notice: noticeWords };
            return { yes: true };
          },
        },
      })),
    }),
  };

  const world = new World(29);
  const access = { of: accessModule, load: () => import("../../../src/modules/access/index.ts") };
  const device = new Device(world, [access, guardModule, verdictOwner(() => mode)], "ada");
  const orbit = await device.open();
  await world.finish(orbit.part("access").start());
  await world.finish(orbit.part("opsguard").start());
  await world.finish(orbit.part("verdict").start());

  const callers = {
    window: orbit.as({ person: "ada" }, "window"),
    note: orbit.as({ person: "ada" }, "note"),
    agent: orbit.as({ person: "ada", agent: { id: "alphaino" } }, "agent"),
    cli: orbit.as({ person: "ada" }, "cli"),
  } as const;
  type Entry = keyof typeof callers;
  const entries: readonly Entry[] = ["window", "note", "agent", "cli"];
  const cases: readonly {
    name: string;
    mode: VerdictMode;
    op: Operation<any, any, any>;
    via: Entry;
    expected: May;
  }[] = [
    ...entries.map(via => ({ name: `allow:${via}`, mode: "allow" as const, op: editOpen, via, expected: { yes: true } as May })),
    ...entries.map(via => ({ name: `notice:${via}`, mode: "notice" as const, op: editOpen, via, expected: { yes: true, notice: noticeWords } as May })),
    ...entries.map(via => ({ name: `deny:${via}`, mode: "deny" as const, op: editOpen, via, expected: { yes: false, code: "not-allowed", says: deniedWords } as May })),
    ...entries.map(via => ({ name: `not-ready:${via}`, mode: "not-ready" as const, op: editOpen, via, expected: { yes: false, code: "not-ready", says: { en: "Rules are still loading.", zh: "规则仍在加载。" } } as May })),
    { name: "person-only:window", mode: "allow", op: editPersonOnly, via: "window", expected: { yes: true } },
    { name: "person-only:note", mode: "allow", op: editPersonOnly, via: "note", expected: { yes: true } },
    { name: "person-only:agent", mode: "allow", op: editPersonOnly, via: "agent", expected: { yes: false, code: "person-only", says: { en: "verdict.person is done by the person in the window, by nobody else", zh: "只有本人可以在窗口中操作" } } },
    { name: "person-only:cli", mode: "allow", op: editPersonOnly, via: "cli", expected: { yes: false, code: "person-only", says: { en: "verdict.person is done by the person in the window, by nobody else", zh: "只有本人可以在窗口中操作" } } },
    { name: "note-restricted:window", mode: "allow", op: editWindowOnly, via: "window", expected: { yes: true } },
    { name: "note-restricted:note", mode: "allow", op: editWindowOnly, via: "note", expected: { yes: false, code: "not-allowed", says: { en: "verdict.window cannot be started from a note", zh: "笔记中不可触发此操作" } } },
    { name: "note-restricted:agent", mode: "allow", op: editWindowOnly, via: "agent", expected: { yes: true } },
    { name: "note-restricted:cli", mode: "allow", op: editWindowOnly, via: "cli", expected: { yes: true } },
  ];

  let n = 0;
  for (const row of cases) {
    mode = row.mode;
    const input = { id: `verdict:row${++n}` as `verdict:${string}`, title: row.name };
    const caller = callers[row.via];
    const before = caller.may(row.op, input);
    assert.deepEqual(before, row.expected, `${row.name} before`);
    const needsPress = row.via === "note" || row.op === editPersonOnly;
    if (before.yes) {
      const done = await world.finish(caller.call(row.op, input, needsPress ? { press: orbit.press() } : undefined));
      assert.deepEqual(done.notice, before.notice, `${row.name} notice`);
    } else {
      await assert.rejects(
        world.finish(caller.call(row.op, input, needsPress ? { press: orbit.press() } : undefined)),
        (error: any) => error.code === before.code && error.says.en === before.says.en && error.says.zh === before.says.zh,
        `${row.name} attempt`,
      );
    }
  }

  mode = "bad-notice";
  await assert.rejects(world.finish(callers.window.call(editOpen, { id: "verdict:bad", title: "Bad" })), { code: "not-ready" });
  await device.close();

  let coldMode: VerdictMode = "notice";
  const coldWorld = new World(30);
  const coldDevice = new Device(coldWorld, [access, verdictOwner(() => coldMode, holdReady)], "ada");
  const cold = await coldDevice.open();
  const coldAccess = await coldWorld.finish(cold.part("access").start());
  const coldGuard = coldAccess.handlers.guard!;
  const pending = cold.part("verdict").start();
  const pendingAnswer = coldGuard.may({
    by: { person: "ada" },
    via: "window",
    operation: editOpen,
    input: {},
    changes: [{ in: verdictItems.id, id: "verdict:cold", made: true, seen: [], set: { title: "Cold" } }],
  });
  assert.equal(pendingAnswer.yes, false);
  assert.equal(pendingAnswer.code, "not-ready");
  releaseReady();
  await coldWorld.finish(pending);
  const noticeAnswer = coldGuard.may({
    by: { person: "ada" },
    via: "window",
    operation: editOpen,
    input: {},
    changes: [{ in: verdictItems.id, id: "verdict:cold", made: true, seen: [], set: { title: "Cold" } }],
  });
  assert.deepEqual(noticeAnswer, { yes: true, notice: noticeWords });
  coldMode = "deny";
  const denyAnswer = coldGuard.may({
    by: { person: "ada" },
    via: "window",
    operation: editOpen,
    input: {},
    changes: [{ in: verdictItems.id, id: "verdict:cold2", made: true, seen: [], set: { title: "Deny" } }],
  });
  assert.deepEqual(denyAnswer, { yes: false, code: "not-allowed", says: deniedWords });
  await coldDevice.close();
});
