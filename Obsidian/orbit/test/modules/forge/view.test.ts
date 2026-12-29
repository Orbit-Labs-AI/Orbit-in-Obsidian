import test from "node:test";
import assert from "node:assert/strict";
import { select, foreign, urlOf } from "../../../src/modules/forge/display.ts";
import type { Item } from "../../../src/contracts/forge.ts";
import { ageOf } from "../../../src/modules/forge/view.ts";

test("a clock set backwards does not make an old copy look recent", () => {
  const age = ageOf({ source: "copy", checked: 86_400_001, partial: false, items: [], conversation: [] }, 1);
  assert.match(age[1], /unknown/i);
});

const base: Item = {
  number: 1, author: "alice", labels: ["docs"], title: "指南", kind: "issue",
  state: "open", updated: "2026-11-27T12:00:00Z", checks: "none",
};
const items: Item[] = [base, { ...base, number: 2, title: "Guide", kind: "pull", state: "merged", author: "bob", labels: ["change"] }];

test("filter by kind, state and every search term; closed includes merged", { tags: ["forge.scope"] }, () => {
  const filter = (search: string, kind = "all", state = "all") => select(items, search, kind, state).map(one => one.number);
  assert.deepEqual(filter("指南 Docs"), [1]);
  assert.deepEqual(filter("BOB #2", "pull", "closed"), [2]);
  assert.deepEqual(filter("Guide", "issue"), []);
  assert.deepEqual(filter("Guide", "pull", "open"), []);
  assert.deepEqual(filter("", "all", "merged"), [2]);
});

test("foreign text never loads images or opens an active URL; issue and pull URLs use the project, not response HTML", { tags: ["forge.safe-text"] }, () => {
  const body = "![a](https://example.org/diagram.svg) <script>throw 1</script> " +
    "![trap](javascript:alert(1)) ![b](data:image/png,hi) <img src='https://example.org/raw.jpg'>";
  const links = foreign(body);
  assert.deepEqual(links.map(link => body.slice(link.from, link.to)), ["![a](https://example.org/diagram.svg)", "<img src='https://example.org/raw.jpg'>"]);
  assert.deepEqual(foreign(body).map(link => link.href), ["https://example.org/diagram.svg", "https://example.org/raw.jpg"]);
  assert.equal(urlOf("Owner/Repo", items[0]!), "https://github.com/Owner/Repo/issues/1");
  assert.equal(urlOf("Owner/Repo", items[1]!), "https://github.com/Owner/Repo/pull/2");
});
