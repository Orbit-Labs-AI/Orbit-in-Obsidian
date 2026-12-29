import assert from "node:assert/strict";
import { test } from "node:test";
import { fileRegister } from "../../../src/contracts/document.ts";
import { items, type ItemCode, type ItemNow } from "../../../src/contracts/detail.ts";
import { files, type Files } from "../../../src/kernel/index.ts";
import { noteReferencesItem, parseUnifiedPatch } from "../../../src/modules/forge/display.ts";
import { openMergeDialog } from "../../../src/modules/forge/item/merge.ts";
import { findBacklinkedNotes } from "../../../src/modules/forge/item/page.ts";
import { domHost } from "../../ui/dom-host.ts";
import { comment, issue, repo } from "./fake-github.ts";
import { start } from "./fixture.ts";

test("parseUnifiedPatch reconstructs before and after text for Diff and noteReferencesItem detects URL and short refs", { tags: ["forge.item", "forge.back-links"] }, () => {
  const patch = "@@ -1,3 +1,3 @@\n keep\n-old line\n+new line\n end";
  assert.deepEqual(parseUnifiedPatch(patch), { before: "keep\nold line\nend", after: "keep\nnew line\nend" });
  assert.equal(noteReferencesItem("See https://github.com/Orbit-Labs/Guide/pull/12 for details", "orbit-labs/guide", 12), true);
  assert.equal(noteReferencesItem("Tracked in orbit-labs/guide#12.", "Orbit-Labs/Guide", 12), true);
  assert.equal(noteReferencesItem("Not orbit-labs/guide#120", "Orbit-Labs/Guide", 12), false);
});

for (const kind of ["solo", "team"] as const) for (const login of ["alice", "bob"]) {
  test(`${kind} pull request assigned to ${login}: only teams see people and assignment controls`, { tags: ["forge.item", "forge.merge", "forge.actions"] }, async t => {
    const team = kind === "team";
    const { world, device, fake, me, entry } = await start({ team });
    t.after(() => device.close());
    const account = await world.finish(entry.change("synthetic-first-entry", me(), device.orbit.press()));
    if ("ticket" in account) await world.finish(entry.change({ accept: account.ticket }, me(), device.orbit.press()));
    fake.items = [{
      ...issue(7, true),
      title: "Refactor forge views",
      user: { login: "bob" },
      labels: [{ name: "ui", color: "123456" }],
      assignees: [{ login }],
    }];

    const draft = login === "bob";
    fake.pulls.set(7, { draft });
    let itemCode: ItemCode | undefined;
    let loadItem: (() => Promise<ItemCode>) | undefined;
    const stopItem = me().items(items, all => {
      const one = all.find(x => x.id === "forge.item");
      itemCode = one?.code;
      loadItem = one?.load;
    });
    await world.run();
    stopItem();
    const code = itemCode ?? await world.finish(loadItem!());
    assert.ok(code.parts.conversation?.draw);
    assert.ok(code.parts.changes?.draw);
    assert.ok(code.parts.tasks?.draw);
    const key = `github:${repo.toLowerCase()}#7` as const;
    const got = Promise.withResolvers<ItemNow>();
    const stop = code.watch(key, me(), now => {
      if (now.fate === "here" && now.item.title === "Refactor forge views") {
        stop();
        got.resolve(now);
      }
    });
    const dom = domHost(), end = new AbortController();
    t.after(() => { end.abort(); dom.dispose(); });
    const el = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(el);
    const screen = { el, host: dom.host, input: { item: key }, signal: end.signal, title() {}, close: () => end.abort(), pressed: () => device.orbit.press() };
    await code.parts.conversation.draw(screen, me());
    const changes = dom.win.document.createElement("div");
    dom.win.document.body.appendChild(changes);
    await code.parts.changes.draw({ ...screen, el: changes }, me());
    const latest = await world.finish(got.promise);
    assert.ok(latest.fate === "here");
    assert.ok(!latest.tools?.some(t => t.id === "merge"));
    assert.equal(latest.next, draft ? "ready" : undefined);
    assert.ok(latest.tools?.some(t => t.id === "copy-branch"));
    assert.ok(latest.steps.some(s => s.id === "close"));
    assert.ok(latest.lines.some(l => l.words.en.includes("→")));
    assert.ok(latest.lines.some(l => l.words.en === "Labels: ui"));

    dom.flushFrames();
    const buttons = [...el.querySelectorAll("button")].map(b => b.textContent);
    assert.deepEqual(dom.errors.map(String), []);
    for (const action of ["Comment", "Approve", "Request changes", "Labels"]) {
      assert.ok(buttons.some(label => label?.startsWith(action)), action);
    }
    assert.equal(buttons.includes("Merge pull request"), !draft);
    assert.ok(!buttons.includes("Add label"));
    assert.equal(el.querySelectorAll(".orbit-filter-chip").length, 1);
    assert.equal(el.querySelector(".orbit-filter-chip")?.getAttribute("aria-pressed"), "true");
    assert.ok(buttons.includes("Reactions"));
    assert.match(el.textContent!, /Review commit/);
    assert.doesNotMatch(el.textContent!, /Comment on/);
    assert.match(changes.textContent!, /Files 2/);
    assert.deepEqual({
      request: el.textContent?.includes("Request reviewer"),
      people: latest.lines.filter(l => /^(Assignees|Reviewers):/.test(l.words.en)).map(l => l.words),
      assignment: latest.steps.filter(s => s.id.endsWith("assign-me")).map(s => s.id),
    }, {
      request: team,
      people: team ? [
        { zh: "等待审阅：@sam", en: "Reviewers: @sam" },
        { zh: `负责人：@${login}`, en: `Assignees: @${login}` },
      ] : [],
      assignment: team ? [login === "alice" ? "unassign-me" : "assign-me"] : [],
    });
  });
}

test("an item part draws with the stay the dialog gives it and shows the conversation", { tags: ["forge.item"] }, async t => {
  const { world, device, fake, me, entry } = await start({ team: false });
  t.after(() => device.close());
  const account = await world.finish(entry.change("synthetic-first-entry", me(), device.orbit.press()));
  if ("ticket" in account) await world.finish(entry.change({ accept: account.ticket }, me(), device.orbit.press()));
  fake.items = [{ ...issue(1, true), title: "Show the conversation" }];
  fake.comments = [{ ...comment(1), body: "Could we cover the keyboard shortcut as well?" }];
  let itemCode: ItemCode | undefined;
  let loadItem: (() => Promise<ItemCode>) | undefined;
  const stopItem = me().items(items, all => {
    const one = all.find(x => x.id === "forge.item");
    itemCode = one?.code;
    loadItem = one?.load;
  });
  await world.run();
  stopItem();
  const code = itemCode ?? await world.finish(loadItem!());
  assert.ok(code.parts.conversation?.draw);
  const key = `github:${repo.toLowerCase()}#1` as const;
  const answered = Promise.withResolvers<ItemNow>();
  const stopWatch = code.watch(key, me(), now => {
    if (now.fate === "here" && now.item.title === "Show the conversation") {
      stopWatch();
      answered.resolve(now);
    }
  });
  const end = new AbortController(), dom = domHost();
  t.after(() => { end.abort(); dom.dispose(); });
  const dialogStay = device.orbit.stay(device.orbit.me, end.signal);
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const screen = { el, host: dom.host, input: { item: key }, signal: end.signal, title() {}, close() {}, pressed: () => device.orbit.press() };
  await code.parts.conversation.draw(screen, dialogStay);
  await world.finish(answered.promise);
  await world.run();
  dom.flushFrames();
  assert.match(el.textContent ?? "", /Could we cover the keyboard shortcut/);
  assert.deepEqual(dom.errors.map(String), []);
});

test("merge confirmation names the enterprise host and an account change supersedes the conflict warning", async t => {
  const dom = domHost();
  t.after(dom.dispose);
  const account = { host: "git.example.org", login: "alice", connection: "initial" };
  const item = { number: 7, kind: "pull", state: "open", facts: { pull: { head: "123456789", base: "main", merges: "conflicts" } } };
  const session = { account, find: () => item };
  let changed: () => void;
  const ui = { here: dom.ground, host: dom.host, stay: () => ({ on: (_: unknown, notify: (input: object) => void) => { changed = () => notify({}); } }) };
  openMergeDialog({ now: () => 1, use: () => ui } as never, {} as never, session as never, repo, item as never, account as never);
  dom.flushFrames();
  const body = dom.win.document.body;
  assert.ok(body.textContent!.includes("git.example.org/" + repo + "#7"));
  assert.match(body.textContent!, /has conflicts/);
  session.account = { ...account, connection: "changed" };
  changed!();
  await Promise.resolve();
  dom.flushFrames();
  assert.doesNotMatch(body.textContent!, /has conflicts/);
  assert.equal(body.querySelector("button[aria-disabled=true]")?.textContent?.startsWith("Merge "), true);
  assert.deepEqual(dom.errors.map(String), []);
});

test("item back-links show related notes and skip private ones", { tags: ["forge.back-links"] }, async t => {
  const { world, device, me } = await start({ team: true });
  t.after(() => device.close());
  const notes = new Map<string, string>();
  notes.set("docs/design.md", `Linked to https://github.com/${repo}/pull/7`);
  notes.set("docs/other.md", "Unrelated note");
  notes.set("Orbit-Ob/private/secret.md", `Private ref ${repo}#7`);
  const memFiles = {
    *all() {
      for (const [path, text] of notes) yield { path, bytes: text.length, changed: 1, folder: false };
    },
    read: async (path: string) => notes.get(path)!,
  } satisfies Pick<Files, "all" | "read">;
  const regLike = {
    privacy: (p: string) => p.includes("/private/") ? "private" as const : "shared" as const,
  };
  const ctxLike = {
    has: (svc: unknown) => svc === files,
    use: () => memFiles,
    items: (point: unknown, cb: (all: readonly { readonly code: unknown }[]) => void) => {
      if (point === fileRegister) cb([{ code: regLike }]);
      return () => {};
    },
    workspace: { kind: "team" as const },
  } as never;
  const backlinks = await world.finish(findBacklinkedNotes(ctxLike, me(), repo, 7, new AbortController().signal));
  assert.deepEqual(backlinks, ["docs/design.md"]);
});
