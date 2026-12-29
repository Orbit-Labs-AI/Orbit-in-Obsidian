import assert from "node:assert/strict";
import { test } from "node:test";
import { reading } from "../modules/board/world.ts";

test("work-52: Today includes the solo owner's tasks from another device without claiming a teammate's tasks", { tags: ["board.today"] }, () => {
  const tasks = [
    { id: "late", title: "Late", status: "todo", due: "2026-12-28" },
    { id: "active", title: "Active", status: "in-progress" },
  ];
  const today = (solo: boolean) => reading({
    today: "2026-12-29", workspace: { me: "phone-owner", solo }, tasks, people: [], agents: [], projects: [],
  }, "desktop-owner", rows => rows.map(row => ({
    ...row, $: { ...row.$, made: { ...row.$.made, device: "phone" } },
  }))).items.map(item => item.today);
  assert.deepEqual(today(true), ["overdue", "going"]);
  assert.deepEqual(today(false), [null, null]);
});
