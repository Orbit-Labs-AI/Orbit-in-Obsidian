import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";

const require = requireWithObsidian(import.meta.url);
const { pickerReasons, relationRefusal } = require("../plugins/orbit-board/src/ui.js");

const RECORD_READS_PER_TASK_MAX = 40;
const uuid = index => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;

function countedRecords(count) {
  const reads = { count: 0 };
  const records = Array.from({ length: count }, (_, index) => new Proxy({
    id: uuid(index + 1), nativeKind: "task", source: { personal: true, managed: true },
    values: { title: `Task ${index + 1}`, status: "todo", parentId: index % 10 ? uuid(index - (index % 10) + 1) : "", blockedBy: index % 7 === 3 ? [uuid(index)] : [], related: [] },
  }, { get(target, key, receiver) { reads.count++; return Reflect.get(target, key, receiver); } }));
  return { records, reads };
}
const row = task => ({ id: task.id, label: task.values.title });

describe("Board task pickers", () => {
  it("describe every task of a picker with record reads in proportion to the number of tasks", () => {
    for (const count of [300, 600]) {
      for (const [kind, ends] of [["parent", (task, target) => [task.id, target.id]], ["blocks", (task, target) => [task.id, target.id]], ["related", (task, target) => [target.id, task.id]]]) {
        const { records, reads } = countedRecords(count), target = records[count - 1];
        const described = records.map(pickerReasons(records, kind, task => ends(task, target), row));
        assert.equal(described.length, count);
        assert.ok(reads.count <= RECORD_READS_PER_TASK_MAX * count, `${kind}: ${reads.count} record reads for ${count} tasks`);
      }
    }
  });

  it("refuse the same relations as one check per task does", () => {
    const { records } = countedRecords(40), target = records[12];
    for (const kind of ["parent", "blocks", "related"]) {
      const described = records.map(pickerReasons(records, kind, task => [task.id, target.id], row));
      const single = records.map(task => relationRefusal({ tasks: records }, kind, task.id, target.id));
      assert.deepEqual(described.map(item => item.hint || ""), single);
      assert.deepEqual(described.map(item => Boolean(item.disabled)), single.map(Boolean));
    }
  });
});
