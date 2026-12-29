import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { oldPublications } from "../../../src/modules/forge/old.ts";

test("earlier publication data cannot approve new content, and a misplaced receipt stays for review", { tags: ["forge.published-list"] }, async () => {
  const id = "a445b220-7c17-47ad-8356-42008f399fdc";
  const text = JSON.stringify({ schema: 1, id, at: "2026-09-05T00:00:00.000Z", by: "mira", page: "Draft.md",
    path: "docs/page.md", repo: "team/guide", hash: "123456789abc", pr: 9 });
  const result = [];
  for await (const item of oldPublications.read({
    edition: "team", roster: [], person: name => name, isHere: () => true, private: () => false,
    file: () => "file:draft", project: () => null, pause: async () => {},
    async *files() {
      yield { path: "Collaboration/records/publications/" + id + ".json", text };
      yield { path: "Collaboration/records/publications/other.json", text };
    },
  })) result.push(item);
  const [first, other] = result;
  ok(first && "record" in first && first.record.values);
  const value = first.record.values;
  deepStrictEqual([value.number, value.to, value.oldSum], [9, "docs/page.md", "123456789abc"]);
  equal(value.sum, undefined);
  equal(value.ticked, undefined);
  ok(other && "remark" in other && other.private && other.unread);
});
