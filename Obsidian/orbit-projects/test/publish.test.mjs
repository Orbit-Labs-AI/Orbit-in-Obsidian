import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { assertLinearCost } from "../../orbit-core/test/helpers/cpu-growth.mjs";
import { createMockApp, installObsidianMock, obsidianState } from "./helpers/mock-env.mjs";
import { projectModules } from "./helpers/project-session.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const publish = require("../src/publish.js");

test("SLICE7-14: CommonMark inline code scanner is linear time and leaves multi-backtick spans intact", () => {
  const res = assertLinearCost("inline code spans", 500, 4000, size => {
    const hostile = "` `` ``` ```` ".repeat(size) + " [secret](<Folder/Private Note.md>)";
    return () => publish.prepare(hostile);
  });
  assert.ok(!res.text.includes("Folder/Private Note.md"));
  assert.equal(res.removed.links, 1);

  const md = [
    "Keep `` `[[CodeLink]]` `` and ```` ```[keep](<Private File.md>)``` ```` intact.",
    "Rewrite escaped backtick: \\`[strip](<Docs/Internal Note.md>)\\`.",
  ].join("\n");
  const prepared = publish.prepare(md);
  assert.ok(prepared.text.includes("`` `[[CodeLink]]` ``"));
  assert.ok(prepared.text.includes("```` ```[keep](<Private File.md>)``` ````"));
  assert.ok(!prepared.text.includes("Docs/Internal Note.md"));
  assert.ok(prepared.text.includes("strip"));
});

test("SLICE7-14: angle-bracket links, attachments, adjacent links, nested embeds, and single-quoted card titles rewrite cleanly", () => {
  const input = [
    "---",
    "orbit_status: final",
    "title: Test Page",
    "---",
    "",
    "See [Guide](<Team Docs/Onboarding Guide.md> \"hover\") and [](<Hidden/Secret Note.md>).",
    "Adjacent: [A](<First File.md>)[B](second.md)",
    "Asset: ![Arch](<Assets/Diagram (v2).png> \"Diagram\")",
    "Nested: [![Thumb](<Assets/My Icon.png>)](<Docs/Target Page.md>)",
    "Cards: [Issue 1|480](https://github.com/org/repo/issues/1 'card') and [PR|600](https://github.com/org/repo/pull/2 \"nocard\")",
    "Escaped: \\[literal\\](not-a-link.md)",
  ].join("\n");

  const { text, removed } = publish.prepare(input);
  assert.ok(!text.includes("Team Docs/Onboarding Guide.md"));
  assert.ok(!text.includes("Hidden/Secret Note.md"));
  assert.ok(!text.includes("First File.md"));
  assert.ok(!text.includes("second.md"));
  assert.ok(!text.includes("Assets/Diagram (v2).png"));
  assert.ok(!text.includes("Assets/My Icon.png"));
  assert.ok(!text.includes("Docs/Target Page.md"));

  assert.ok(text.includes("See Guide and ."));
  assert.ok(text.includes("Adjacent: AB"));
  assert.ok(text.includes("Asset: (attachment: Diagram (v2).png)"));
  assert.ok(text.includes("Nested: (attachment: My Icon.png)"));
  assert.ok(text.includes("[Issue 1](https://github.com/org/repo/issues/1)"));
  assert.ok(text.includes("[PR](https://github.com/org/repo/pull/2)"));
  assert.ok(text.includes("\\[literal\\](not-a-link.md)"));
  assert.equal(removed.cardTitles, 2);
  assert.equal(removed.links, 5);
  assert.deepEqual(removed.attachments, ["Diagram (v2).png", "My Icon.png"]);
});

function publishHarness(initialNote) {
  const app = createMockApp({ files: { "Docs/page.md": initialNote } });
  const file = app.vault.getAbstractFileByPath("Docs/page.md");
  const pushed = { text: "" }, frontmatterWrites = [];
  const processFrontMatter = app.fileManager.processFrontMatter.bind(app.fileManager);
  app.fileManager.processFrontMatter = async (target, fn) => { frontmatterWrites.push(target.path); return processFrontMatter(target, fn); };
  const mockClient = {
    repo: async () => ({ default_branch: "main" }),
    ref: async (repo, branch) => (branch === "main" ? "abc123" : null),
    createRef: async () => ({}),
    getContent: async () => null,
    putContent: async (repo, p, body) => { pushed.text = body.text; return {}; },
    createPull: async () => ({ number: 42, html_url: "https://github.com/org/repo/pull/42" }),
    deleteRef: async () => null,
  };
  const plugin = {
    app,
    connection: { state: () => ({ login: "alice", connected: true }) },
    projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "org/repo", docs: "" }),
    frontmatterOf: f => app.metadataCache.getFileCache(f)?.frontmatter || {},
    editRefusal: () => null,
    connected: () => true,
    client: async () => mockClient,
  };
  return { app, file, plugin, pushed, frontmatterWrites };
}

test("SLICE7-16: publishing records the hash of the page as it stands, and a page without orbit_published is not written", async () => {
  const initialNote = [
    "---",
    "title: 'My Page'",
    "tags: [alpha, beta]",
    "---",
    "",
    "Hello world",
  ].join("\n");
  const { app, file, plugin, pushed, frontmatterWrites } = publishHarness(initialNote);

  const result = await publish.publishPage(plugin, file, { target: "docs/human/en-US/page.md" });
  const parsed = publish.parsePublished(result.value);

  assert.ok(pushed.text.includes("Hello world"));
  assert.equal(await app.vault.read(file), initialNote);
  assert.deepEqual(frontmatterWrites, []);
  assert.equal(parsed.pr, 42);
  assert.equal(parsed.hash, publish.textHash(publish.prepare(initialNote).text));
  assert.equal(parsed.hash, publish.textHash(pushed.text));
  assert.equal(result.record.hash, parsed.hash);
});

test("SLICE7-16: publishing a page that carries orbit_published removes that property, and the hash is computed after processFrontMatter normalizes custom YAML properties", async () => {
  const initialNote = [
    "---",
    "title: 'My Page'",
    "tags: [alpha, beta]",
    "orbit_published: org/repo:docs/old.md@0123456789ab#7",
    "---",
    "",
    "Hello world",
  ].join("\n");
  const { app, file, plugin, frontmatterWrites } = publishHarness(initialNote);

  const result = await publish.publishPage(plugin, file, { target: "docs/human/en-US/page.md" });
  const settledDiskRaw = await app.vault.read(file);
  const parsed = publish.parsePublished(result.value);

  assert.deepEqual([...new Set(frontmatterWrites)], ["Docs/page.md"]);
  assert.ok(!settledDiskRaw.includes("orbit_published"), settledDiskRaw);
  assert.match(settledDiskRaw, /title: /);
  assert.match(settledDiskRaw, /alpha/);
  assert.match(settledDiskRaw, /Hello world/);
  assert.equal(parsed.pr, 42);
  assert.equal(parsed.hash, publish.textHash(publish.prepare(settledDiskRaw).text));
  assert.notEqual(parsed.hash, publish.textHash(publish.prepare(initialNote).text));
});

test("publication keeps the failed step and branch visible but reports a filesystem cause separately", async () => {
  const load = projectModules(), publish = load("publish"), i18n = load("orbit-core/runtime/i18n");
  const { readableError } = load("orbit-core/runtime/error-text");
  load("catalog").ensureCatalogs();
  for (const language of ["en", "zh-CN"]) {
    i18n.configureI18n({ language });
    const { plugin, file } = publishHarness("Synthetic page");
    const raw = new Error("EACCES: open '/Users/reader/客户/plan.md'");
    (await plugin.client()).repo = async () => { throw raw; };
    await assert.rejects(publish.publishPage(plugin, file, { target: "docs/plan.md" }), error => {
      const logged = [];
      const message = readableError(error, cause => logged.push(cause.message));
      assert.doesNotMatch(error.message, /客户|EACCES|Users/);
      assert.match(message, language === "en" ? /Publishing stopped.*branch/ : /发布.*分支/);
      assert.deepEqual(logged, [raw.message]);
      return true;
    });
  }
});

test("publication failure never deletes a remote ref by name, even after an ambiguous upload or PR response", async () => {
  const makeHarness = ({ failPut = false, failPull = false, failFrontmatter = false, failRecord = false, page = "Hello\n" } = {}) => {
    const deleted = [];
    const created = [];
    const app = createMockApp({ files: { "Docs/note.md": page } });
    if (failFrontmatter) {
      app.fileManager.processFrontMatter = async () => { throw new Error("disk full"); };
    }
    if (failRecord) {
      app.vault.adapter.write = async () => { throw new Error("disk full"); };
    }
    const file = app.vault.getAbstractFileByPath("Docs/note.md");
    const mockClient = {
      repo: async () => ({ default_branch: "main" }),
      ref: async (repo, branch) => (branch === "main" ? "sha1" : null),
      createRef: async (repo, branch) => { created.push(branch); return {}; },
      deleteRef: async (repo, branch) => { deleted.push(branch); return null; },
      getContent: async () => null,
      putContent: async () => { if (failPut) throw new Error("put 500"); return {}; },
      createPull: async () => { if (failPull) throw new Error("pr 422"); return { number: 9, html_url: "https://github.com/org/repo/pull/9" }; },
    };
    const plugin = {
      app,
      connection: { state: () => ({ login: "alice", connected: true }) },
      projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "org/repo" }),
      frontmatterOf: () => ({}),
      editRefusal: () => null,
      connected: () => true,
      client: async () => mockClient,
    };
    return { plugin, file, created, deleted };
  };

  const h1 = makeHarness({ failPut: true });
  await assert.rejects(() => publish.publishPage(h1.plugin, h1.file, { target: "docs/note.md" }));
  assert.equal(h1.created.length, 1);
  assert.deepEqual(h1.deleted, []);

  const h2 = makeHarness({ failPull: true });
  await assert.rejects(() => publish.publishPage(h2.plugin, h2.file, { target: "docs/note.md" }));
  assert.equal(h2.created.length, 1);
  assert.deepEqual(h2.deleted, []);

  const h3 = makeHarness({ failRecord: true });
  await assert.rejects(() => publish.publishPage(h3.plugin, h3.file, { target: "docs/note.md" }));
  assert.equal(h3.created.length, 1);
  assert.deepEqual(h3.deleted, []);

  const h4 = makeHarness({ failFrontmatter: true, page: "---\norbit_published: org/repo:docs/note.md@0123456789ab#3\n---\nHello\n" });
  await assert.rejects(() => publish.publishPage(h4.plugin, h4.file, { target: "docs/note.md" }));
  assert.equal(h4.created.length, 1);
  assert.deepEqual(h4.deleted, []);
});

test("B-projects-08: hidden and vault-bound text never leaves the vault: comments to the end of the page or around code, reference definitions, HTML sources and vault links", () => {
  const unclosed = publish.prepare("Intro\n\n%% private plan\nSecret line\n\nMore secret");
  assert.equal(unclosed.text, "Intro\n");
  assert.equal(unclosed.removed.comments, 1);
  const aroundFence = publish.prepare("Before\n%%\n```js\nconst token = 1;\n```\n%%\nAfter");
  assert.ok(!aroundFence.text.includes("token"));
  assert.match(aroundFence.text, /Before[\s\S]*After/);
  const references = publish.prepare("See [plan][1].\n\n[1]: <Private/Secret Plan.md>\n[2]: https://example.com\n[^1]: footnote");
  assert.ok(!references.text.includes("Secret Plan"));
  assert.ok(references.text.includes("[2]: https://example.com"), "a definition of an external address stays");
  assert.ok(references.text.includes("[^1]: footnote"), "a footnote stays");
  const schemes = publish.prepare("[open](obsidian://open?vault=V&file=Secret) and [f](file:///Users/me/x.md) and <obsidian://open?file=x> and obsidian://open?file=y end");
  assert.ok(!/obsidian:|file:/.test(schemes.text));
  assert.equal(schemes.removed.links, 4);
  const html = publish.prepare('<img src="Attachments/photo.png" alt="x"> and <a href="Folder/Note.md">note</a> and <a href="https://ok.example">ok</a>');
  assert.ok(!html.text.includes("Attachments/") && !html.text.includes("Folder/Note.md"));
  assert.deepEqual(html.removed.attachments, ["photo.png"]);
  assert.ok(html.text.includes('<a href="https://ok.example">ok</a>'));
  const code = publish.prepare("Keep `%%` here, %%drop%% this\n\n```\n%% stays in code\n```");
  assert.ok(code.text.includes("Keep `%%` here,  this"));
  assert.ok(code.text.includes("%% stays in code"));
});

test("B-projects-08: a comment that spans lines is removed as Obsidian hides it, so pages published before keep their hash", () => {
  const { text } = publish.prepare("a %%x\ny%% b");
  assert.equal(text, "a  b\n");
});

function dialogHarness({ clientDelay = null, pulls = [], failPulls = false, frontmatter = {} } = {}) {
  const app = createMockApp({ files: { "Docs/note.md": "Hello\n" } });
  const file = app.vault.getAbstractFileByPath("Docs/note.md");
  let clientCalls = 0;
  const client = { openPulls: async () => { if (failPulls) throw new Error("offline"); return pulls; } };
  const plugin = {
    app,
    connection: { state: () => ({ login: "alice", connected: true }) },
    projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "org/repo" }),
    frontmatterOf: () => frontmatter,
    editRefusal: () => null,
    connected: () => true,
    client: () => { clientCalls++; return clientDelay || Promise.resolve(client); },
    publishPage: async () => ({ repo: "org/repo", pr: 1 }),
  };
  return { app, file, plugin, clientCalls: () => clientCalls, client };
}

test("B-projects-12: the publish dialog opens before GitHub answers, opens once per page, and shows a failed pull-request list with Retry", async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const harness = dialogHarness({ clientDelay: pending });
  obsidianState.openModals.length = 0;
  const modal = await publish.openPublishDialog(harness.plugin, harness.file);
  assert.ok(modal, "the dialog is open while the connection is still being checked");
  assert.equal(obsidianState.openModals.length, 1);
  const select = modal.contentEl.querySelector('select[data-field="pull"]');
  assert.ok(select.children.some(option => option.value === "loading"));
  const again = await publish.openPublishDialog(harness.plugin, harness.file);
  assert.ok(again === modal, "a second click returns the same open dialog");
  assert.equal(obsidianState.openModals.length, 1, "a second click does not open a second dialog");
  release(null);
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(select.children.some(option => option.value === "failed"));
  const retry = modal.contentEl.querySelector('[data-action="retry-pulls"]');
  assert.equal(retry.hidden, false);
  modal.close();
  const failing = dialogHarness({ failPulls: true });
  const second = await publish.openPublishDialog(failing.plugin, failing.file);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(second.contentEl.querySelector('select[data-field="pull"]').children.some(option => option.value === "failed"));
  second.close();
});

test("republishing a page starts from its last publication: the same path and, while it is open, the same pull request", async () => {
  const pull = { number: 7, title: "docs: note", head: { ref: "docs/note-20261101", repo: { full_name: "org/repo" } }, user: { login: "alice" } };
  const harness = dialogHarness({ pulls: [pull], frontmatter: { orbit_published: "org/repo:docs/kept/note.md@0123456789ab#7" } });
  const modal = await publish.openPublishDialog(harness.plugin, harness.file);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(modal.contentEl.querySelector('input[data-field="path"]').value, "docs/kept/note.md");
  assert.equal(modal.contentEl.querySelector('select[data-field="pull"]').value, "7");
  modal.close();
});

test("P-projects-17: publishing a new page reads the taken branch names in one request instead of probing them one by one, and sends independent requests together", async () => {
  const app = createMockApp({ files: { "Docs/page.md": "Hello\n" } });
  const file = app.vault.getAbstractFileByPath("Docs/page.md");
  const log = [];
  let inFlight = 0, overlap = 0;
  const step = (name, value) => async (...args) => {
    log.push(name); inFlight++; overlap = Math.max(overlap, inFlight);
    await new Promise(resolve => setImmediate(resolve));
    inFlight--;
    return typeof value === "function" ? value(...args) : value;
  };
  const base = publish.branchCandidates("page")[0];
  const client = {
    url: path => `https://api.github.com${path}`,
    repoPath: repo => `/repos/${repo}`,
    repo: step("repo", { default_branch: "main" }),
    conditional: step("matching-refs", { status: 200, body: [{ ref: `refs/heads/${base}` }] }),
    ref: step("ref", (repo, branch) => (branch === "main" ? "a".repeat(40) : null)),
    createRef: step("createRef", {}),
    getContent: step("getContent", null),
    putContent: step("putContent", {}),
    createPull: step("createPull", { number: 3, html_url: "https://github.com/o/r/pull/3" }),
    deleteRef: step("deleteRef", null),
  };
  const plugin = {
    app,
    connection: { state: () => ({ login: "alice", connected: true }) },
    projectOf: () => ({ id: "docs", name: "Docs", folder: "Docs", repo: "o/r" }),
    frontmatterOf: () => ({}),
    editRefusal: () => null,
    connected: () => true,
    client: async () => client,
  };
  const result = await publish.publishPage(plugin, file, { target: "docs/page.md" });
  assert.equal(result.branch, `${base}-2`, "the first free name after the taken one");
  assert.deepEqual(log.filter(name => name === "ref"), ["ref"], "no branch name is probed one by one");
  assert.ok(log.indexOf("getContent") < log.indexOf("putContent"));
  assert.ok(overlap >= 2, "independent requests run together");
  const fallback = { ...client, conditional: async () => { throw new Error("404"); } };
  const probes = [];
  fallback.ref = async (repo, branch) => { probes.push(branch); return branch === "main" ? "a".repeat(40) : null; };
  await publish.publishPage({ ...plugin, client: async () => fallback }, file, { target: "docs/page.md" });
  assert.deepEqual(probes, [base, "main"], "without the matching-refs answer the names are probed as before");
});

test("a page that is being published cannot start a second publication", async () => {
  const app = createMockApp({ files: { "Docs/busy.md": "Hello\n" } });
  const file = app.vault.getAbstractFileByPath("Docs/busy.md");
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const client = { repo: async () => { await gate; return { default_branch: "main" }; }, ref: async (repo, branch) => (branch === "main" ? "a".repeat(40) : null), createRef: async () => ({}), getContent: async () => null,
    putContent: async () => ({}), createPull: async () => ({ number: 2, html_url: "" }), deleteRef: async () => null };
  const plugin = { app, connection: { state: () => ({ login: "alice" }) }, projectOf: () => ({ repo: "o/r", folder: "Docs" }), frontmatterOf: () => ({}), editRefusal: () => null, connected: () => true, client: async () => client };
  const first = publish.publishPage(plugin, file, { target: "docs/busy.md" });
  await assert.rejects(() => publish.publishPage(plugin, file, { target: "docs/busy.md" }), /already/);
  release();
  await first;
});

test("a refused page sends nothing to GitHub", async () => {
  const app = createMockApp({ files: { "Docs/r.md": "---\nstatus: review\n---\nHello\n" } });
  const file = app.vault.getAbstractFileByPath("Docs/r.md");
  let clients = 0;
  const plugin = { app, connection: { state: () => ({ login: "alice" }) }, projectOf: () => ({ repo: "o/r", folder: "Docs" }), identity: () => ({ reviews: { check: async () => ({ state: "pending" }) } }), frontmatterOf: () => ({}), editRefusal: () => null, connected: () => true, client: async () => { clients++; return null; } };
  await assert.rejects(() => publish.publishPage(plugin, file, { target: "docs/r.md" }), /review/);
  assert.equal(clients, 0);
});

test("an HTML comment, which Obsidian hides like a %% comment, never reaches GitHub; one in code stays", () => {
  const page = "Public text.\n\n<!-- internal: salary 123 -->\nNext <!-- inline note --> words\n`<!-- in code -->`\n\n```\n<!-- fenced -->\n```\n<!-- several\nlines -->tail\n\nLast <!-- never closed\nhidden to the end";
  const { text, removed } = publish.prepare(page);
  for (const hidden of ["salary", "inline note", "several", "lines -->", "never closed", "hidden to the end"]) assert.ok(!text.includes(hidden), hidden);
  for (const kept of ["Public text.", "Next ", " words", "`<!-- in code -->`", "<!-- fenced -->", "tail", "Last"]) assert.ok(text.includes(kept), kept);
  assert.equal(removed.comments, 4);
});
