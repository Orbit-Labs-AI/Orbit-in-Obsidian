import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { runStateMachine } from "../../orbit-testkit/random.mjs";

const PLAN = "Notes/Plan.md", TODAY = "2026-12-10", MEMBERS = ["alice", "bob", "carol", "dave"], MAINTAINER = "carol";
const page = ({ authors = ["alice"], owner = "alice", reviewers = ["bob"] } = {}) => [
  "---", "added: 2026-12-01", "updated: 2026-12-01", "Author:", ...authors.map(login => "  - " + login), "Owner: " + owner, "Agent: []",
  "Reviewer:", ...reviewers.map(login => "  - " + login), "Types: []", "mood: calm", "---", "", "Text", "",
].join("\n");

const clock = createClock({ now: TODAY + "T12:00:00Z" }), { source } = loader.createSandbox({}, { globals: clock.globals() });
const { PagePeople } = source("orbit-collab-core/page-people.js"), { parse } = source("orbit-core/collab/properties.js"), isAdmin = login => login === MAINTAINER;
source("orbit-core/collab/permissions.js").configurePermissions({ isAdmin });

async function pages(files, { actor = "alice" } = {}) {
  const { app, vault, disk, dispose } = createObsidian({ files, clock }), state = { actor, refuses: "", over: false }, audits = [], redrawn = [];
  await vault.load();
  const people = new PagePeople({
    app,
    ws: { scope: { excludedFolders: [] }, assertWrite() {}, async audit(entry) { audits.push(entry); return "audit-" + audits.length; } },
    actor: () => state.actor, members: () => MEMBERS.map(id => ({ id })), isAdmin,
    access: () => ({ assert() { if (state.refuses) throw new Error(state.refuses); } }), validatePath() {}, allowed: () => true,
    sectionOf: () => "human", locationOf: () => null, changed: path => redrawn.push(path), disposed: () => state.over,
  });
  return {
    people, state, audits, redrawn, vault, disk, dispose, text: (path = PLAN) => disk.text(path), properties: (path = PLAN) => parse(disk.text(path)).frontmatter,
  };
}

test("the people of a page change without a window that shows it, and the page stays as it was in everything else", async t => {
  const h = await pages({ [PLAN]: page() });
  t.after(h.dispose);
  assert.deepEqual(await h.people.setAuthors(PLAN, { add: ["dave"], remove: ["alice"] }), { path: PLAN, authors: ["dave"] });
  assert.deepEqual(await h.people.setReviewers(PLAN, { set: ["alice", "carol"] }), { path: PLAN, reviewers: ["alice", "carol"] });
  assert.deepEqual(await h.people.setOwner(PLAN, "@Bob"), { path: PLAN, owner: "bob" });
  assert.equal(h.text(), page({ authors: ["dave"], owner: "bob", reviewers: ["alice", "carol"] }).replace("updated: 2026-12-01", "updated: " + TODAY));
  assert.deepEqual(h.redrawn, [PLAN, PLAN, PLAN]);
  assert.deepEqual(h.audits.map(entry => [entry.action, entry.intent]), [
    ["author-change-intent", undefined], ["author-change-completed", "audit-1"], ["owner-change-intent", undefined], ["owner-change-completed", "audit-3"],
  ]);
});

test("a right that is lost, an account that changes and a plugin that unloads right before the write leave the page alone", async t => {
  const losses = { right: [state => { state.refuses = "Access rules restrict edit"; }, /Access rules/], account: [state => { state.actor = "bob"; }, { code: "CONFLICT" }], plugin: [state => { state.over = true; }, { code: "CONFLICT" }] };
  for (const [name, [lose, reason]] of Object.entries(losses)) {
    for (const change of [people => people.setAuthors(PLAN, { add: ["bob"] }), people => people.setOwner(PLAN, "bob"), people => people.setReviewers(PLAN, { set: [] })]) {
      const h = await pages({ [PLAN]: page() });
      t.after(h.dispose);
      const process = h.vault.process.bind(h.vault);
      h.vault.process = (...args) => { lose(h.state); return process(...args); };
      await assert.rejects(change(h.people), reason, name);
      assert.equal(h.text(), page(), name);
      assert.deepEqual([h.redrawn, h.audits.filter(entry => /completed/.test(entry.action))], [[], []], name);
    }
  }
});

test("one page at a time and all pages at once put the same order into the properties", async t => {
  const unsorted = name => "---\nmood: calm\nOwner: alice\nupdated: 2026-12-02\nAuthor: [alice]\nadded: 2026-12-01\n---\n\n" + name + "\n";
  const files = Object.fromEntries(["a", "b", "c"].map(name => ["Notes/" + name + ".md", unsorted(name)]));
  const one = await pages(files, { actor: MAINTAINER }), all = await pages(files, { actor: MAINTAINER });
  for (const h of [one, all]) t.after(h.dispose);
  for (const path of Object.keys(files)) assert.equal((await one.people.normalizeDocument(path)).changed, true);
  assert.deepEqual((await all.people.normalizeAll({ dryRun: true })).totals, { files: 3, changed: 3, written: 0, refused: 0, missing: 3, kept: 0, skipped: 0 });
  assert.deepEqual(Object.keys(files).map(all.text), Object.values(files));
  assert.equal((await all.people.normalizeAll({ dryRun: false })).totals.written, 3);
  for (const path of Object.keys(files)) {
    assert.equal(all.text(path), one.text(path));
    assert.deepEqual(Object.keys(all.properties(path)), ["added", "updated", "Author", "Owner", "mood"]);
    assert.ok(all.text(path).endsWith(files[path].slice(files[path].lastIndexOf("---\n"))));
  }
});

const OWN_LINES = ["mood: calm # since Monday", "tags:", "  - plan", "quote: 'it''s fine'"];
const mayHandOver = ({ owner, authors }, actor) => actor === MAINTAINER || (owner ? owner === actor : authors.includes(actor));

test("whatever the team does to the people of a page, the page says it and keeps every other line", async () => {
  await runStateMachine({
    name: "people of a page", trials: 12, steps: 25,
    async setup(random) {
      const crlf = random.bool(0.3), mark = random.bool(0.2) ? "\uFEFF" : "", model = { authors: random.shuffle(MEMBERS).slice(0, 1), owner: random.pick(["", ...MEMBERS]), reviewers: [] };
      const lines = ["---", ...OWN_LINES, "Author: " + model.authors[0], ...(model.owner ? ["Owner: " + model.owner] : []), "---", "Text of the page", "", "- [ ] a task", ""];
      const h = await pages({ [PLAN]: mark + lines.join(crlf ? "\r\n" : "\n") });
      return { h, model, body: lines.slice(lines.lastIndexOf("---") + 1).join("\n") };
    },
    generateCommand: random => random.weighted([
      [3, { does: "authors", change: { add: random.shuffle(MEMBERS).slice(0, random.int(0, 2)), remove: random.shuffle(MEMBERS).slice(0, random.int(0, 2)) } }],
      [2, { does: "authors", change: { set: random.shuffle(MEMBERS).slice(0, random.int(0, 3)) } }],
      [3, { does: "reviewers", change: { set: random.shuffle(MEMBERS).slice(0, random.int(0, 3)) } }],
      [3, { does: "owner", to: random.pick(MEMBERS) }],
      [2, { does: "account", login: random.pick(MEMBERS) }],
      [1, { does: "elsewhere", line: "Line " + random.int(1, 1e6) }],
    ]),
    async execute(env, { does, change, to, login, line }) {
      const { h, model } = env, { people, state } = h;
      if (does === "account") { state.actor = login; return; }
      if (does === "elsewhere") {
        h.disk.outside.write(PLAN, h.text() + line + "\n");
        env.body += line + "\n";
        return;
      }
      if (does === "reviewers") { await people.setReviewers(PLAN, change); model.reviewers = change.set; return; }
      if (does === "authors") {
        await people.setAuthors(PLAN, change);
        model.authors = [...new Set(change.set || [...model.authors, ...change.add])].filter(name => !change.remove?.includes(name));
        return;
      }
      if (!mayHandOver(model, state.actor)) { await assert.rejects(people.setOwner(PLAN, to), { code: "FORBIDDEN" }); return; }
      await people.setOwner(PLAN, to);
      model.owner = to;
    },
    checkInvariant({ h, model, body }) {
      const text = h.text().replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), found = h.properties(), list = value => [value ?? []].flat();
      assert.deepEqual([list(found.Author), found.Owner ?? "", list(found.Reviewer)], [model.authors, model.owner, model.reviewers]);
      for (const own of OWN_LINES) assert.ok(text.includes("\n" + own + "\n"), own);
      assert.equal(text.slice(text.indexOf("\n---\n", 4) + 5), body);
    },
    cleanup: ({ h }) => h.dispose(),
  });
});
