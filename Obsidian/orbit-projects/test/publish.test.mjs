import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createMockApp, installObsidianMock } from "./helpers/mock-env.mjs";

installObsidianMock();
const require = createRequire(import.meta.url);
const publish = require("../src/publish.js");

test("SLICE7-14: CommonMark inline code scanner is linear time and leaves multi-backtick spans intact", () => {
  // Adversarial input with thousands of unmatched mixed-length backtick spans must complete well under 250ms.
  const hostile = "` `` ``` ```` ".repeat(4000) + " [secret](<Folder/Private Note.md>)";
  const t0 = performance.now();
  const res = publish.prepare(hostile);
  const dt = performance.now() - t0;
  assert.ok(dt < 500, `Expected linear runtime (<500ms), took ${dt.toFixed(1)}ms`);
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

test("SLICE7-16: orbit_published hash is computed after processFrontMatter normalizes custom YAML properties", async () => {
  const initialNote = [
    "---",
    "title: 'My Page'",
    "tags: [alpha, beta]",
    "---",
    "",
    "Hello world",
  ].join("\n");

  const app = createMockApp({ files: { "Docs/page.md": initialNote } });
  const file = app.vault.getAbstractFileByPath("Docs/page.md");

  let pushedText = "";
  const mockClient = {
    repo: async () => ({ default_branch: "main" }),
    ref: async (repo, branch) => (branch === "main" ? "abc123" : null),
    createRef: async () => ({}),
    getContent: async () => null,
    putContent: async (repo, p, body) => { pushedText = body.text; return {}; },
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

  const result = await publish.publishPage(plugin, file, { target: "docs/human/en-US/page.md" });
  const settledDiskRaw = await app.vault.read(file);
  const { text: settledPrepared } = publish.prepare(settledDiskRaw);
  const parsed = publish.parsePublished(result.value);

  assert.ok(pushedText.includes("Hello world"));
  assert.equal(parsed.pr, 42);
  // settledDiskRaw has normalized YAML (`title: My Page`, block `- alpha\n- beta`), different from `initialNote`,
  // and `orbit_published`'s hash MUST equal the hash of `settledPrepared`!
  assert.equal(parsed.hash, publish.textHash(settledPrepared));
  assert.notEqual(parsed.hash, publish.textHash(publish.prepare(initialNote).text));
});

test("SLICE7-17: orphan remote branch created during publish is deleted when putContent or createPull fails, preserved once PR exists", async () => {
  const makeHarness = ({ failPut = false, failPull = false, failFrontmatter = false } = {}) => {
    const deleted = [];
    const created = [];
    const app = createMockApp({ files: { "Docs/note.md": "Hello\n" } });
    if (failFrontmatter) {
      app.fileManager.processFrontMatter = async () => { throw new Error("disk full"); };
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

  // Failure at putContent cleans up orphan remote branch.
  const h1 = makeHarness({ failPut: true });
  await assert.rejects(() => publish.publishPage(h1.plugin, h1.file, { target: "docs/note.md" }));
  assert.equal(h1.created.length, 1);
  assert.deepEqual(h1.deleted, h1.created);

  // Failure at createPull cleans up orphan remote branch.
  const h2 = makeHarness({ failPull: true });
  await assert.rejects(() => publish.publishPage(h2.plugin, h2.file, { target: "docs/note.md" }));
  assert.equal(h2.created.length, 1);
  assert.deepEqual(h2.deleted, h2.created);

  // Failure AFTER PR created (processFrontMatter) must NOT delete the PR's head branch.
  const h3 = makeHarness({ failFrontmatter: true });
  await assert.rejects(() => publish.publishPage(h3.plugin, h3.file, { target: "docs/note.md" }));
  assert.equal(h3.created.length, 1);
  assert.deepEqual(h3.deleted, []);
});
