import test from "node:test";
import assert from "node:assert/strict";
import { documentModule } from "../../../src/contracts/document.ts";
import { forgeModule, type Item } from "../../../src/contracts/forge.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { newPullUrl, projectForFolder, select, foreign, urlOf } from "../../../src/modules/forge/display.ts";
import { ageOf, rowStatus } from "../../../src/modules/forge/view.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";
import { FakeGitHub } from "./fake-github.ts";

test("a clock set backwards does not make an old copy look recent", () => {
  const age = ageOf({ source: "copy", checked: 86_400_001, partial: false, items: [], conversation: [] }, 1);
  assert.match(age[1], /unknown/i);
});

const base: Item = {
  number: 1, author: "alice", labels: ["docs"], title: "指南", kind: "issue",
  state: "open", updated: "2026-11-27T12:00:00Z", checks: "none",
};
const items: Item[] = [base, { ...base, number: 2, title: "Guide", kind: "pull", state: "merged", author: "bob", labels: ["change"] }];

test("a compact Forge row shows just the most important signal, never solo review requests", () => {
  const pull = { ...base, kind: "pull", checks: "pending", facts: { pull: { decision: "waiting", merges: "clean" } } } as Item;
  assert.deepEqual(rowStatus(base, false), ["#1 · docs", "#1 · docs"]);
  assert.equal(rowStatus(pull, true)[1], "#1 · Pending");
  assert.equal(rowStatus({ ...pull, checks: "none" }, false)[1], "#1");
  assert.equal(rowStatus({ ...pull, checks: "none" }, true)[1], "#1 · Review required");
  assert.equal(rowStatus({ ...pull, checks: "failure" }, true)[1], "#1 · Checks failed");
});

test("filter by kind, state and every search term; closed includes merged", { tags: ["forge.scope"] }, () => {
  const filter = (search: string, kind = "all", state = "all") => select(items, search, kind, state).map(one => one.number);
  assert.deepEqual(filter("指南 Docs"), [1]);
  assert.deepEqual(filter("BOB #2", "pull", "closed"), [2]);
  assert.deepEqual(filter("Guide", "issue"), []);
  assert.deepEqual(filter("Guide", "pull", "open"), []);
  assert.deepEqual(filter("", "all", "merged"), [2]);
});

test("foreign text never loads images or opens an active URL; issue and pull URLs use the project, not response HTML", { tags: ["forge.safe-text", "forge.copy-open"] }, () => {
  const body = "![a](https://example.org/diagram.svg) <script>throw 1</script> " +
    "![trap](javascript:alert(1)) ![b](data:image/png,hi) <img src='https://example.org/raw.jpg'>";
  const links = foreign(body);
  assert.deepEqual(links.map(link => body.slice(link.from, link.to)), ["![a](https://example.org/diagram.svg)", "<img src='https://example.org/raw.jpg'>"]);
  assert.deepEqual(foreign(body).map(link => link.href), ["https://example.org/diagram.svg", "https://example.org/raw.jpg"]);
  assert.equal(urlOf("Owner/Repo", items[0]!), "https://github.com/Owner/Repo/issues/1");
  assert.equal(urlOf("Owner/Repo", items[1]!), "https://github.com/Owner/Repo/pull/2");
  assert.equal(urlOf("Owner/Repo", items[1]!, { branch: "main" }), "https://github.com/Owner/Repo/tree/main");
  assert.equal(newPullUrl("Owner/Repo"), "https://github.com/Owner/Repo/compare");
});

test("mine filter, folder-to-project switcher and ribbon/folder entry ways work cleanly", { tags: ["forge.view", "forge.switch-project", "forge.health", "forge.keyboard", "forge.new-item"] }, () => {
  const mineItems: Item[] = [
    { ...base, number: 10, facts: { created: base.updated, locked: false, mine: true, assignees: ["alice"], labels: [], reactions: [] } },
    { ...base, number: 11, facts: { created: base.updated, locked: false, mine: false, assignees: ["bob"], labels: [], reactions: [] } },
  ];
  assert.deepEqual(select(mineItems, "", "all", "all", true).map(i => i.number), [10]);
  const found = projectForFolder([
    { key: "project:root", name: "Root", formerNames: [], about: {} as never, lead: "", members: [], note: null, folders: { a: "docs" }, files: [], repositories: ["a/b"], branches: {}, targets: {}, archived: false, $: {} as never },
    { key: "project:deep", name: "Deep", formerNames: [], about: {} as never, lead: "", members: [], note: null, folders: { a: "docs/sub" }, files: [], repositories: ["a/c"], branches: {}, targets: {}, archived: false, $: {} as never },
  ], "docs/sub/page.md");
  assert.equal(found?.key, "project:deep");
  assert.ok(forgeModule.gives?.some(g => g.id === "forge.ribbon"));
  assert.ok(forgeModule.gives?.some(g => g.id === "forge.folder"));
});

test("forge module stays idle with zero secret or network calls until first use", { tags: ["forge.lazy-start"] }, async () => {
  const world = new World();
  const modules = [
    ...taskModules,
    { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
    { of: forgeModule, load: () => import("../../../src/modules/forge/index.ts") },
  ];
  const device = new Device(world, modules, "ada");
  const fake = new FakeGitHub();
  let secretReads = 0;
  const trackedSecrets: Secrets = {
    get: async () => { secretReads++; return undefined; },
    set: async () => {},
  };
  device.orbit = await world.finish(Orbit.open(device.host(), modules, {
    ...device.setup(),
    services: [offer(net, fake.controller.service), offer(secrets, trackedSecrets)],
  }));
  await world.finish(device.orbit.caughtUp());
  assert.equal(secretReads, 0);
  assert.equal(fake.requests.length, 0);
  await device.close();
});
