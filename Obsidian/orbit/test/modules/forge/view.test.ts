import test from "node:test";
import assert from "node:assert/strict";
import { forgeModule, type Item } from "../../../src/contracts/forge.ts";
import { createIssue } from "../../../src/contracts/forge-act.ts";
import { net, secrets, type Secrets } from "../../../src/contracts/services.ts";
import { offer, Orbit } from "../../../src/kernel/index.ts";
import { newPullUrl, projectForFolder, select, foreign, urlOf } from "../../../src/modules/forge/display.ts";
import { ageOf, openNewIssueDialog, rowStatus } from "../../../src/modules/forge/view.ts";
import { status } from "../../../src/modules/forge/item/page.ts";
import { localDay, stampText } from "../../../src/shared/day.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, World } from "../../kit/world/world.ts";
import { forgeModules } from "./fixture.ts";
import { FakeGitHub } from "./fake-github.ts";

test("the retry time uses the same local clock and date as the rest of the page in each language", () => {
  const at = "2026-12-29T10:05:37Z", until = Date.parse(at), now = until - 1;
  const view = status({ source: "copy", checked: now, partial: false, items: [], conversation: [], until }, now, async () => {});
  assert.ok(view && typeof view === "object" && "props" in view);
  for (const [i, lang] of (["zh", "en"] as const).entries()) {
    assert.ok(view.props.text[i].includes(stampText(at, lang, localDay(now))), view.props.text[i]);
  }
});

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
  assert.ok(forgeModule.gives?.some(g => g.id === "forge.folder"));
});

test("forge module stays idle with zero secret or network calls until first use", { tags: ["forge.lazy-start"] }, async () => {
  const world = new World();
  const modules = forgeModules;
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

test("the new issue dialog mounts a WritingField title and sends formatted text", { tags: ["forge.new-item"] }, async t => {
  const env = domHost();
  t.after(() => env.dispose());
  const calls: { id: string; input: unknown }[] = [];
  const stay = { call: async (op: { id: string }, input: unknown) => { calls.push({ id: op.id, input }); return { out: { number: 7 } }; } };
  const ui = { host: env.host, here: env.ground, pressed: () => undefined };
  const context = { use: () => ui, now: () => 0 };
  const session = { account: { login: "ada", host: "github.com", connection: 1 } };
  openNewIssueDialog(context as never, stay as never, session as never, "Orbit/Orbit");
  const settle = async () => { for (let i = 0; i < 6; i += 1) { await Promise.resolve(); env.flushFrames(); await new Promise(done => setImmediate(done)); } };
  await settle();
  const doc = env.dom.document;
  const title = doc.querySelector<HTMLTextAreaElement>(".orbit-dialog .orbit-writing-field textarea");
  assert.ok(title, "the issue title is a WritingField");
  const body = [...doc.querySelectorAll<HTMLTextAreaElement>(".orbit-dialog .orbit-writing-field textarea")].find(one => one !== title);
  assert.ok(body, "the issue body stays a WritingField");
  title.value = "**Tide** [[Notes/A|link]]";
  title.dispatchEvent(new env.win.Event("input", { bubbles: true }));
  body.value = "The **body** with $x^2$";
  body.dispatchEvent(new env.win.Event("input", { bubbles: true }));
  await settle();
  const create = [...doc.querySelectorAll<HTMLButtonElement>(".orbit-dialog button")].find(one => one.textContent?.trim() === "Create issue");
  assert.ok(create, "the create button stands in the dialog");
  create.click();
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.id, createIssue.id);
  assert.equal((calls[0]!.input as { title: string; text: string }).title, "**Tide** [[Notes/A|link]]");
  assert.equal((calls[0]!.input as { text: string }).text, "The **body** with $x^2$");
  assert.equal(doc.querySelector(".orbit-dialog"), null, "the dialog closes after creating the issue");
  assert.deepEqual(env.errors, []);
});
