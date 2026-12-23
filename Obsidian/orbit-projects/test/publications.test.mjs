import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createMockApp, installObsidianMock } from "./helpers/mock-env.mjs";
import { mountView } from "./helpers/view-env.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const publish = require("../src/publish.js");
const publications = require("../src/publications.js");
const OrbitProjectsPlugin = require("../src/plugin.js");

const STORE = { "Collaboration/store.json": `${JSON.stringify({ schema: 1, layout: 2 })}\n` };
const FOLDER = "Collaboration/records/publications";
const ID = "0b6f3c1e-8f2a-4c3d-9e4f-5a6b7c8d9e0f";
const record = (fields = {}) => ({ schema: 1, id: ID, at: "2026-12-03T10:00:00.000Z", by: "alice", page: "Docs/page.md", repo: "org/repo", path: "docs/page.md", hash: "0123456789ab", pr: 4, ...fields });
const storedRecords = app => [...app._files.keys()].filter(path => path.startsWith(`${FOLDER}/`)).map(path => JSON.parse(app._files.get(path)));

function publisher(files, { login = "Alice" } = {}) {
  const app = createMockApp({ files: { ...STORE, ...files } });
  let pulls = 40;
  const pushed = [], writes = [];
  const client = {
    repo: async () => ({ default_branch: "main" }),
    ref: async (repo, branch) => (branch === "main" ? "abc123" : null),
    createRef: async () => ({}),
    getContent: async () => null,
    putContent: async (repo, path, body) => { pushed.push({ path, text: body.text }); return {}; },
    createPull: async () => { pulls++; return { number: pulls, html_url: `https://github.com/org/repo/pull/${pulls}` }; },
    deleteRef: async () => null,
  };
  const processFrontMatter = app.fileManager.processFrontMatter.bind(app.fileManager);
  app.fileManager.processFrontMatter = async (file, fn) => { writes.push(file.path); return processFrontMatter(file, fn); };
  const modify = app.vault.modify.bind(app.vault);
  app.vault.modify = async (file, text) => { writes.push(file.path); return modify(file, text); };
  const plugin = {
    app,
    connection: { state: () => ({ login, connected: true }) },
    projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "org/repo", docs: "" }),
    frontmatterOf: file => app.metadataCache.getFileCache(file)?.frontmatter || {},
    editRefusal: () => null,
    connected: () => true,
    client: async () => client,
  };
  const publishTo = (path, target) => publish.publishPage(plugin, app.vault.getAbstractFileByPath(path), { target });
  return { app, plugin, publishTo, pushed, writes };
}

test("a publication record holds exactly its fields, and a file that is anything else is not read as one", () => {
  assert.deepEqual(publications.validPublication(record(), `${ID}.json`), record());
  assert.ok(Object.isFrozen(publications.validPublication(record())));
  for (const [what, value, name] of [
    ["another file name", record(), "other.json"],
    ["an extra field", { ...record(), title: "docs: page" }],
    ["a missing field", (({ hash, ...rest }) => rest)(record())],
    ["another schema", record({ schema: 2 })],
    ["an id that is no UUID", record({ id: "page" })],
    ["a time without its zone", record({ at: "2026-12-03 10:00" })],
    ["a login in capitals", record({ by: "Alice" })],
    ["a page outside the vault", record({ page: "../outside.md" })],
    ["a page that is no Markdown file", record({ page: "Docs/page.canvas" })],
    ["a repository that is no owner/name", record({ repo: "org" })],
    ["a repository path that climbs", record({ path: "docs/../../page.md" })],
    ["a short hash", record({ hash: "0123" })],
    ["pull request zero", record({ pr: 0 })],
    ["a pull request that is no integer", record({ pr: 4.5 })],
  ]) assert.equal(publications.validPublication(value, name ?? `${ID}.json`), null, what);
  assert.equal(publications.createPublication({ by: "Alice", page: "Docs/page.md", repo: "org/repo", path: "docs/page.md", hash: "0123456789ab", pr: 4 }).by, "alice");
  assert.throws(() => publications.createPublication({ by: "alice", page: "Docs/page.md", repo: "org/repo", path: "docs/page.md", hash: "zz", pr: 4 }));
});

test("publishing records the publication in the store, not in the page; publishing the page again replaces its record, and other pages keep theirs", async () => {
  const page = "---\ntitle: Page\n---\n\nHello\n";
  const h = publisher({ "Docs/page.md": page, "Docs/other.md": "Other\n" });
  const first = await h.publishTo("Docs/page.md", "docs/page.md");
  assert.equal(h.app._files.get("Docs/page.md"), page);
  assert.deepEqual(h.writes, []);
  assert.equal(h.app._files.has(`${FOLDER}/${first.record.id}.json`), true);
  assert.deepEqual(storedRecords(h.app), [{ ...first.record }]);
  assert.deepEqual(Object.keys(first.record), [...publications.PUBLICATION_KEYS]);
  assert.deepEqual({ by: first.record.by, page: first.record.page, repo: first.record.repo, path: first.record.path, pr: first.record.pr },
    { by: "alice", page: "Docs/page.md", repo: "org/repo", path: "docs/page.md", pr: first.pr });
  assert.equal(first.record.hash, publish.textHash(h.pushed[0].text));
  assert.equal(first.value, `org/repo:docs/page.md@${first.record.hash}#${first.pr}`);

  const other = await h.publishTo("Docs/other.md", "docs/other.md");
  const again = await h.publishTo("Docs/page.md", "docs/page.md");
  assert.notEqual(again.record.id, first.record.id);
  assert.deepEqual(storedRecords(h.app).map(item => item.id).sort(), [other.record.id, again.record.id].sort());
  assert.deepEqual(h.writes, []);
});

test("a page that carries orbit_published from an earlier build keeps it until it is published again, and then loses only that property", async () => {
  const page = "---\ntitle: Page\norbit_published: org/repo:docs/page.md@0123456789ab#3\n---\n\nHello\n";
  const h = publisher({ "Docs/page.md": page });
  const result = await h.publishTo("Docs/page.md", "docs/page.md");
  const after = h.app._files.get("Docs/page.md");
  assert.ok(!after.includes("orbit_published"), after);
  assert.match(after, /title: Page/);
  assert.match(after, /Hello/);
  assert.deepEqual([...new Set(h.writes)], ["Docs/page.md"]);
  assert.equal(result.record.hash, publish.textHash(publish.prepare(after).text));
  assert.deepEqual(storedRecords(h.app), [{ ...result.record }]);
});

test("the publish dialog starts from the page's store record, and opening it writes nothing", async () => {
  const pull = { number: 7, title: "docs: page", head: { ref: "docs/page-20261101", repo: { full_name: "org/repo" } }, user: { login: "alice" } };
  const page = "---\norbit_published: org/repo:docs/old/page.md@0123456789ab#3\n---\n\nHello\n";
  const app = createMockApp({ files: { ...STORE, "Docs/page.md": page, [`${FOLDER}/${ID}.json`]: JSON.stringify(record({ path: "docs/kept/page.md", pr: 7 })) } });
  const file = app.vault.getAbstractFileByPath("Docs/page.md");
  const plugin = {
    app, actor: () => "alice",
    connection: { state: () => ({ login: "alice", connected: true }) },
    projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "org/repo" }),
    frontmatterOf: target => app.metadataCache.getFileCache(target)?.frontmatter || {},
    editRefusal: () => null,
    connected: () => true,
    client: () => Promise.resolve({ openPulls: async () => [pull] }),
    publishPage: async () => ({ repo: "org/repo", pr: 7 }),
  };
  const modal = await publish.openPublishDialog(plugin, file);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(modal.contentEl.querySelector('input[data-field="path"]').value, "docs/kept/page.md");
  assert.equal(modal.contentEl.querySelector('select[data-field="pull"]').value, "7");
  modal.close();
  assert.equal(app._files.get("Docs/page.md"), page);
});

test("the Published tab lists pages from their store records, follows a moved page, reads orbit_published only for pages without a record, and writes nothing", async () => {
  const body = "---\ntitle: Guide\n---\n\nBody\n";
  const hash = publish.textHash(publish.prepare(body).text);
  const moved = "0b6f3c1e-8f2a-4c3d-9e4f-5a6b7c8d9e01", both = "0b6f3c1e-8f2a-4c3d-9e4f-5a6b7c8d9e02";
  const app = createMockApp({
    files: {
      ...STORE,
      "Tools/obsidian/projects.json": JSON.stringify({ schema: 1, projects: { docs: { name: "Docs", folder: "Docs", repo: "org/docs" } } }),
      "Docs/renamed.md": body,
      "Docs/legacy.md": `---\ntitle: Guide\norbit_published: org/docs:docs/legacy.md@${hash}#3\n---\n\nBody\n`,
      "Docs/both.md": `---\ntitle: Guide\norbit_published: org/docs:docs/both.md@${hash}#2\n---\n\nBody\n`,
      [`${FOLDER}/${moved}.json`]: JSON.stringify(record({ id: moved, page: "Docs/guide.md", repo: "org/docs", path: "docs/guide.md", hash, pr: 5 })),
      [`${FOLDER}/${both}.json`]: JSON.stringify(record({ id: both, page: "Docs/both.md", repo: "org/docs", path: "docs/both.md", hash, pr: 8 })),
    },
  });
  const writes = [];
  for (const method of ["write", "remove"]) {
    const original = app.vault.adapter[method];
    app.vault.adapter[method] = async (path, ...rest) => { writes.push(path); return original(path, ...rest); };
  }
  const modify = app.vault.modify.bind(app.vault);
  app.vault.modify = async (file, text) => { writes.push(file.path); return modify(file, text); };
  const plugin = new OrbitProjectsPlugin(app, { id: "orbit-projects", dir: ".obsidian/plugins/orbit-projects", version: "0.1.0" });
  await plugin.onload();
  await plugin.loadBindings();
  plugin.http = async () => ({ status: 404, headers: {}, text: "{}" });
  app.plugins.plugins["orbit-identity"] = { api: { version: 1, moves: { resolve: path => (path === "Docs/guide.md" ? "Docs/renamed.md" : path) } } };
  const h = await mountView({ app, plugin, open: false });
  try {
    await h.view.loadPublished(plugin.project("docs"));
    const rows = Object.fromEntries(h.view.published.rows.map(row => [row.file.path, row]));
    assert.deepEqual(Object.keys(rows).sort(), ["Docs/both.md", "Docs/legacy.md", "Docs/renamed.md"]);
    assert.deepEqual([rows["Docs/renamed.md"].info.pr, rows["Docs/renamed.md"].info.path, rows["Docs/renamed.md"].changed], [5, "docs/guide.md", false]);
    assert.equal(rows["Docs/both.md"].info.pr, 8);
    assert.equal(rows["Docs/legacy.md"].info.pr, 3);
    assert.deepEqual(writes.filter(path => path.startsWith("Docs/") || path.startsWith(FOLDER)), []);
  } finally {
    await h.close();
  }
});
