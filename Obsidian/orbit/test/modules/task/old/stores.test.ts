import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { readNote, readTaskLogs, settle, type OldTask } from "../../../../src/modules/task/old/index.ts";

const kit = new URL("../../../../../orbit-testkit/old-stores/index.mjs", import.meta.url), isHere = existsSync(kit);
interface Kit { listAvailableStores(): string[]; readStore(name: string): { files: Map<string, Buffer> }; readExpected(name: string): { edition: "team" | "personal"; collections: { tasks?: Record<string, unknown>[] } } }
const state = (status: string) => status === "done" || status === "in-progress" || status === "in-review" ? status : status === "canceled" ? "cancelled" : "open";
const plain = (one: OldTask) => ({
  title: one.title, state: state(one.status), priority: one.priority, due: one.due, parent: one.parentId || null, blockedBy: [...one.blockedBy].sort(), related: [...one.related].sort(), archived: one.archived, text: one.description, when: one.createdAt, updatedAt: one.updatedAt,
  who: one.owner, assignees: [...one.assignees].sort(), editors: [...one.editors].sort(), permission: one.permission, labels: one.labels,
});

test("every task and checkbox in the stores of dev.20 to dev.23 and Personal is found, and nothing else", { skip: !isHere && "orbit-testkit/old-stores isn't on this branch yet" }, async () => {
  const { listAvailableStores, readStore, readExpected }: Kit = await import(kit.href);
  for (const name of listAvailableStores()) {
    const files = [...readStore(name).files].map(([path, bytes]) => ({ path, text: bytes.toString("utf8") })), { edition, collections: { tasks: expected = [] } } = readExpected(name), paths = new Set(files.map(one => one.path));
    const isPage = (path: string) => path.endsWith(".md") && !path.startsWith(".") && !path.endsWith("/README.md") && (!/^(?:Collaboration|Orbit)\//.test(path) || path.includes("/records/tasks/") || path === "Orbit/任务.md");
    const pages = files.filter(one => isPage(one.path)).map(one => readNote(one.path, one.text, edition, path => paths.has(path))), logs = files.filter(one => /^Orbit\/data\/tasks\/.*\.jsonl$/.test(one.path));
    const { tasks } = settle(pages, readTaskLogs(logs)), mine = new Map(tasks.filter(one => one.deletedAt === undefined).map(one => [one.id, plain(one)] as const));
    const boxes = new Map(pages.filter(one => one.copyOf === null).flatMap(page => page.boxes.map(box => [box.id ?? box.former, [page.path, state(box.status)]] as const)));
    for (const one of expected) {
      const id = String(one.oldId);
      if (one.origin === "note-checkbox") {
        assert.deepEqual(boxes.get(id), [one.oldFile, one.state], `${name} ${id}`);
        boxes.delete(id);
        continue;
      }
      const found = mine.get(id) as Record<string, unknown> | undefined, sorted = (value: unknown) => Array.isArray(value) ? [...value].sort() : value;
      assert.ok(found, `${name} ${id}`);
      mine.delete(id);
      for (const field of Object.keys(found)) if (Object.hasOwn(one, field)) assert.deepEqual(sorted(found[field]), sorted(one[field]), `${name} ${id} ${field}`);
    }
    assert.deepEqual([[...mine.keys()], [...boxes.values()].map(([path]) => path)], [[], name === "accident-git-conflict-markers" ? ["Docs/冲突标记页.md"] : []], name);
  }
});
