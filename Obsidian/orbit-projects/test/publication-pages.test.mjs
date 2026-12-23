import test from "node:test";
import assert from "node:assert/strict";
import { createSandbox } from "../../orbit-collab-core/test/load.cjs";
import { createMockApp } from "./helpers/mock-env.mjs";
import { projectModules, turn } from "./helpers/project-session.mjs";

const { PathMoves } = createSandbox({}).source("orbit-collab-core/path-moves.js");

const BUDGET = "Docs/Budget.md", OLD = "Docs/Budget 2025.md", COPY = "Docs/Costs.md";
const UNSURE = "Orbit cannot tell whether this page was published before under another name.";
const FOLDER = "Collaboration/records/publications";
const HOUR = 36e5, START = Date.parse("2026-11-02T08:00:00.000Z");
const at = hour => START + hour * HOUR;
const sha = n => n.toString(16).padStart(40, "0");
const blob = n => (n + 0xb000).toString(16).padStart(40, "0");
const added = (path, page) => ({ status: "A", oldPath: "", path, oldBlob: "", newBlob: blob(page) });
const deleted = (path, page) => ({ status: "D", oldPath: path, path, oldBlob: blob(page), newBlob: "" });
const renamed = (from, to, page) => ({ status: "R", oldPath: from, path: to, oldBlob: blob(page), newBlob: blob(page) });
const commit = (hour, changes, { after = null, login = "bob", clock = hour } = {}) => ({ sha: sha(hour), email: `${login}@example.org`, login, at: at(clock), changes, after });

function teamHistory(commits) {
  const place = id => commits.findIndex(entry => entry.sha === id), between = (base, head) => commits.slice(base ? place(base) + 1 : 0, place(head) + 1);
  const git = {
    read: commits.length, answers: true,
    async available() { return git.answers; },
    async head() { if (!git.answers) throw new Error("Git does not answer."); return commits[git.read - 1].sha; },
    async isAncestor(older, newer) { return place(older) <= place(newer); },
    async changes(base, head) { return between(base, head); },
    async graph(base, head) { return new Map(between(base, head).map((entry, index, list) => [entry.sha, entry.after ?? [list[index - 1]?.sha ?? base].filter(Boolean)]).reverse()); },
    dispose() {},
  };
  return git;
}

async function device(t, { pages, commits, records = [], read = commits.length }) {
  const load = projectModules(), publish = load("publish"), publications = load("publications");
  const stored = records.map((fields, index) => publications.createPublication({
    id: `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`, by: "bob", repo: "org/repo", hash: "0123456789ab", ...fields, at: new Date(fields.at).toISOString(),
  }));
  const app = createMockApp({
    files: {
      "Collaboration/store.json": JSON.stringify({ schema: 1, layout: 2 }),
      ...Object.fromEntries(pages.map(path => [path, "Numbers\n"])),
      ...Object.fromEntries(stored.map(record => [`${FOLDER}/${record.id}.json`, JSON.stringify(record)])),
    },
  });
  const git = teamHistory(commits), moves = new PathMoves({ app, git, index: null });
  git.read = read;
  await moves.refresh();
  t.after(() => moves.dispose());
  app.plugins.plugins["orbit-identity"] = { api: { version: 1, moves } };
  const pulls = [];
  const client = {
    repo: async () => ({ default_branch: "main" }), ref: async (_, branch) => (branch === "main" ? "base" : null), createRef: async () => ({}),
    getContent: async () => null, putContent: async () => ({}), createPull: async () => ({ number: 90, html_url: "" }), openPulls: async () => pulls,
  };
  const plugin = {
    app, actor: () => "alice", connected: () => true, connection: { state: () => ({ login: "alice", connected: true }) }, client: async () => client, editRefusal: () => null,
    projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "org/repo", docs: "docs" }),
    frontmatterOf: file => app.metadataCache.getFileCache(file)?.frontmatter || {},
  };
  const fileAt = path => app.vault.getAbstractFileByPath(path);
  return {
    app, git, moves, plugin,
    shownAs: async path => (await publications.latestPublications(plugin)).get(path)?.pr ?? null,
    publish: path => publish.publishPage(plugin, fileAt(path), { target: "docs/page.md" }),
    kept: () => [...app._files.keys()].filter(path => path.startsWith(`${FOLDER}/`)).map(path => JSON.parse(app._files.get(path)).pr).sort((a, b) => a - b),
    async offered(path) {
      pulls.splice(0, Infinity, ...stored.map(({ pr }) => ({ number: pr, title: `docs: ${pr}`, head: { ref: `docs/p${pr}`, repo: { full_name: "org/repo" } }, user: { login: "alice" } })));
      const modal = await publish.openPublishDialog(plugin, fileAt(path));
      await turn(); await turn();
      const shown = { path: modal.contentEl.querySelector('input[data-field="path"]').value, pull: modal.contentEl.querySelector('select[data-field="pull"]').value, text: modal.contentEl.textContent };
      modal.close();
      return shown;
    },
  };
}

for (const [when, clock] of [["long after its publication", 100], ["an hour after it", 3], ["right after it, by a member whose clock is behind", 1.5]]) {
  test(`a page renamed ${when} keeps its publication, and publishing it again replaces the record`, async t => {
    const h = await device(t, {
      pages: [OLD], commits: [commit(1, [added(BUDGET, 1)]), commit(3, [renamed(BUDGET, OLD, 1)], { clock })],
      records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }],
    });
    assert.equal(await h.shownAs(OLD), 5);
    const { path, pull } = await h.offered(OLD);
    assert.deepEqual({ path, pull }, { path: "docs/budget.md", pull: "5" });
    await h.publish(OLD);
    assert.deepEqual(h.kept(), [90]);
  });
}

for (const [what, record, history] of [
  ["renamed there and back", { page: BUDGET, at: at(2) }, [commit(1, [added(BUDGET, 1)]), commit(50, [renamed(BUDGET, OLD, 1)]), commit(60, [renamed(OLD, BUDGET, 1)])]],
  ["renamed only in the case of its letters", { page: "Docs/budget.md", at: at(2) }, [commit(1, [added("Docs/budget.md", 1)]), commit(50, [renamed("Docs/budget.md", BUDGET, 1)])]],
  ["published by a colleague whose clock was behind its creation", { page: BUDGET, at: at(0.5) }, [commit(1, [added(BUDGET, 1)])]],
  ["deleted by mistake and restored", { page: BUDGET, at: at(2) }, [commit(1, [added(BUDGET, 1)]), commit(50, [deleted(BUDGET, 1)]), commit(51, [added(BUDGET, 1)])]],
]) test("a page " + what + " keeps its publication", async t => {
  const h = await device(t, { pages: [BUDGET], commits: history, records: [{ path: "docs/budget.md", pr: 5, ...record }] });
  const { path, pull, text } = await h.offered(BUDGET);
  assert.deepEqual([await h.shownAs(BUDGET), path, pull, text.includes(UNSURE)], [5, "docs/budget.md", "5", false]);
  await h.publish(BUDGET);
  assert.deepEqual(h.kept(), [90]);
});

test("publishing a page never removes the record of a later page that had its earlier name while the newest commits are unread", async t => {
  const h = await device(t, {
    pages: [OLD], read: 2,
    commits: [commit(1, [added(BUDGET, 1)]), commit(2, [renamed(BUDGET, OLD, 1)]), commit(50, [added(BUDGET, 2)]), commit(200, [deleted(BUDGET, 2)])],
    records: [{ page: BUDGET, path: "docs/budget.md", pr: 7, at: at(100) }],
  });
  h.git.read = 4;
  const { path, pull } = await h.offered(OLD);
  assert.deepEqual({ path, pull }, { path: "docs/Budget 2025.md", pull: "" });
  await h.publish(OLD);
  assert.deepEqual(h.kept(), [7, 90]);
});

test("a new page with the name of a renamed page neither gets nor removes that page's publication", async t => {
  const h = await device(t, {
    pages: [OLD, BUDGET], commits: [commit(1, [added(BUDGET, 1)]), commit(100, [renamed(BUDGET, OLD, 1)]), commit(200, [added(BUDGET, 2)])],
    records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }],
  });
  assert.deepEqual([await h.shownAs(OLD), await h.shownAs(BUDGET)], [5, null]);
  assert.equal((await h.offered(BUDGET)).pull, "");
  assert.equal((await h.offered(OLD)).pull, "5");
  await h.publish(BUDGET);
  assert.deepEqual(h.kept(), [5, 90]);
  assert.deepEqual([await h.shownAs(OLD), await h.shownAs(BUDGET)], [5, 90]);
});

for (const [what, page, history] of [
  ["that takes the last name of a published page which was renamed and deleted", OLD, [commit(100, [renamed(BUDGET, OLD, 1)]), commit(200, [deleted(OLD, 1)]), commit(300, [added(OLD, 2)])]],
  ["that had the name of a deleted published page before it was renamed", COPY, [commit(100, [deleted(BUDGET, 1)]), commit(200, [added(BUDGET, 2)]), commit(300, [renamed(BUDGET, COPY, 2)])]],
]) test("a new page " + what + " is not published, and publishing it keeps the record of the deleted page", async t => {
  const h = await device(t, { pages: [page], commits: [commit(1, [added(BUDGET, 1)]), ...history], records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }] });
  const { path, pull, text } = await h.offered(page);
  assert.deepEqual([await h.shownAs(page), path, pull, text.includes(UNSURE)], [null, page.replace("Docs/", "docs/"), "", false]);
  await h.publish(page);
  assert.deepEqual([h.kept(), await h.shownAs(page)], [[5, 90], 90]);
});

test("a page that two members renamed at once keeps its publication for both copies, and the dialog says that it cannot tell which one it was", async t => {
  const h = await device(t, {
    pages: [OLD, COPY],
    commits: [
      commit(1, [added(BUDGET, 1)]), commit(100, [renamed(BUDGET, OLD, 1)], { login: "alice" }), commit(101, [renamed(BUDGET, COPY, 1)], { after: [sha(1)] }),
      commit(102, [], { after: [sha(100), sha(101)] }),
    ],
    records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }],
  });
  for (const page of [OLD, COPY]) {
    const { pull, text } = await h.offered(page);
    assert.equal(pull, "");
    assert.ok(text.includes(UNSURE));
  }
  await h.publish(COPY);
  assert.deepEqual(h.kept(), [5, 90]);
});

test("while Git does not answer, publishing removes no record, and the dialog goes by the page's own name and says so when that finds nothing", async t => {
  const h = await device(t, {
    pages: [OLD, COPY], commits: [commit(1, [added(BUDGET, 1), added(COPY, 2)]), commit(100, [renamed(BUDGET, OLD, 1)])],
    records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }, { page: COPY, path: "docs/costs.md", pr: 6, at: at(3) }],
  });
  h.git.answers = false;
  const own = await h.offered(COPY), moved = await h.offered(OLD);
  assert.deepEqual([own.path, own.pull, own.text.includes(UNSURE)], ["docs/costs.md", "6", false]);
  assert.deepEqual([moved.path, moved.pull, moved.text.includes(UNSURE)], ["docs/Budget 2025.md", "", true]);
  await h.publish(COPY);
  await h.publish(OLD);
  assert.deepEqual(h.kept(), [5, 6, 90, 90]);
  h.git.answers = true;
  await h.publish(COPY);
  await h.publish(OLD);
  assert.deepEqual(h.kept(), [90, 90]);
});

test("a record stays when a clock that is hours wrong makes it look like the record of the page before", async t => {
  for (const [slow, records] of [[5, { page: BUDGET, path: "docs/budget.md", pr: 7, at: at(45) }], [-5, { page: BUDGET, path: "docs/budget.md", pr: 5, at: at(51) }]]) {
    const h = await device(t, {
      pages: [OLD, BUDGET], commits: [commit(1, [added(BUDGET, 1)]), commit(48, [renamed(BUDGET, OLD, 1)]), commit(49, [added(BUDGET, 2)])], records: [records],
    });
    await h.publish(slow > 0 ? OLD : BUDGET);
    assert.deepEqual(h.kept(), [records.pr, 90]);
  }
});

for (const [what, page, history] of [
  ["deleted", BUDGET, [commit(50, [deleted(BUDGET, 1)])]],
  ["renamed and then deleted", OLD, [commit(50, [renamed(BUDGET, OLD, 1)]), commit(60, [deleted(OLD, 1)])]],
]) test("a published page that was " + what + " and is put back may still be that page until its commit is read: the dialog says that it cannot tell, and both records stay", async t => {
  const commits = [commit(1, [added(BUDGET, 1)]), ...history, commit(70, [added(page, 1)])], read = commits.length - 1;
  const records = [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }];
  for (const isSeen of [true, false]) {
    const h = await device(t, { pages: [page], read, commits, records });
    if (isSeen) h.moves.noteCreation(page);
    assert.ok((await h.offered(page)).text.includes(UNSURE));
    h.git.read = commits.length;
    const { path, pull, text } = await h.offered(page);
    assert.deepEqual([path, pull, text.includes(UNSURE)], ["docs/budget.md", "5", false]);
    h.git.read = read;
  }
  const h = await device(t, { pages: [page], read, commits, records });
  await h.publish(page);
  assert.deepEqual(h.kept(), [5, 90]);
});

test("a published page that is put back under the other Unicode form of its name is in doubt until its commit is read, and a new page there is new from then on", async t => {
  const composed = "Docs/Übersicht.md".normalize("NFC"), decomposed = composed.normalize("NFD");
  for (const [inGit, onDisk] of [[composed, decomposed], [decomposed, composed]]) for (const [text, pull] of [[1, "5"], [2, ""]]) {
    const commits = [commit(1, [added(inGit, 1)]), commit(50, [deleted(inGit, 1)]), commit(70, [added(inGit, text)])];
    const h = await device(t, { pages: [onDisk], read: 2, commits, records: [{ page: inGit, path: "docs/overview.md", pr: 5, at: at(2) }] });
    h.moves.noteCreation(onDisk);
    const before = await h.offered(onDisk);
    assert.deepEqual([before.pull, before.text.includes(UNSURE)], ["", true]);
    h.git.read = 3;
    const after = await h.offered(onDisk);
    assert.deepEqual([after.pull, after.text.includes(UNSURE)], [pull, false]);
  }
});

test("a page beside a deleted published page is offered as new without a doubt before its own commit is read", async t => {
  const h = await device(t, { pages: [COPY], commits: [commit(1, [added(BUDGET, 1)]), commit(50, [deleted(BUDGET, 1)])], records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }] });
  const { path, pull, text } = await h.offered(COPY);
  assert.deepEqual([path, pull, text.includes(UNSURE)], ["docs/Costs.md", "", false]);
});

test("a page renamed in this session keeps its publication before the rename is committed", async t => {
  const h = await device(t, { pages: [OLD], commits: [commit(1, [added(BUDGET, 1)])], records: [{ page: BUDGET, path: "docs/budget.md", pr: 5, at: at(2) }] });
  h.moves.noteRename(BUDGET, OLD);
  assert.equal((await h.offered(OLD)).pull, "5");
  await h.publish(OLD);
  assert.deepEqual(h.kept(), [90]);
});
