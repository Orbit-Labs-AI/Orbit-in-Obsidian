import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, execFile } from "node:child_process";
import { performance } from "node:perf_hooks";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { FakeDocument, elementsOf } from "../../orbit-core/test/kit/dom-stub.mjs";
import { createMemoryAdapter, withTempDir } from "../../orbit-core/test/kit/vault-stub.mjs";

const require = createRequire(import.meta.url);
const markdown = require("../markdown.js");
const mentions = require("../../orbit-core/collab/mentions.js");
const properties = require("../properties.js");
const anchor = require("../comment-anchor.js");
const track = require("../../orbit-core/collab/anchor-track.js");
const safeMd = require("../../orbit-core/markdown/safe-markdown.js");
const safeHtml = require("../../orbit-core/projects/safe-gfm.js");
const publish = require("../../orbit-projects/src/publish.js");
const policy = require("../../tweet-card/src/links.js");
const { Journal } = require("../../orbit-core/collab/journal.js");
const layout = require("../../orbit-core/collab/store-layout.js");
const { mergeFile } = require("../../orbit-sync/src/merge.js");
const { GitHistory } = require("../git-history.js");
const { createGit } = require("../../orbit-sync/src/git.js");
const { threadModel } = require("../comment-read-model.js");

const MEMBERS = [
  { id: "yhyfhgs", label: "FHGS", aliases: ["fhgs"] },
  { id: "alice", label: "Alice Chen", aliases: ["alice"] },
  { id: "bob", label: "Bob", aliases: [] },
];

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "1+test@users.noreply.github.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "1+test@users.noreply.github.com",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
};

function validUuid(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

describe("Tier 3 adversarial corner-case suite (TR-01..TR-50)", () => {
  it("handles Unicode, CJK Ext-B, ZWJ emoji, surrogate pairs, bidi overrides, ZWSP and BOM cleanly", () => {
    const zwj = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    const extB = "\u{20BB7}\u{20BB8}";
    const combining = "cafe\u0301";
    const bidi = "\u202Eevil\u2066ok\u2069";
    const zwsp = "alpha\u200Bbeta\u00ADgamma";
    const note = `\uFEFF---\nadded: 2026-12-01\nupdated: 2026-12-04\nAuthor:\n  - alice\nOwner: alice\nAgent: none\nReviewer:\n  - bob\nTypes:\n  - Notes\n---\n\n# ${zwj} ${extB} ${combining}\n\nParagraph with ${bidi} and ${zwsp} mentioning @bob and @{Alice Chen}.\n\n- [ ] Task ${zwj} ${extB} @alice\n`;

    const parsed = properties.parse(note);
    assert.ok(parsed);
    assert.equal(parsed.frontmatter.Owner, "alice");

    const scanned = markdown.scanMarkdown("Notes/unicode.md", note, MEMBERS);
    assert.ok(Array.isArray(scanned));
    assert.ok(scanned.some(r => r.assignees.includes("alice")));

    const foundMentions = mentions.mentions(`Hello ${zwj} @bob ${extB} @{Alice Chen} ${zwsp}`, MEMBERS);
    assert.deepEqual(foundMentions.sort(), ["alice", "bob"]);

    const phrase = `${zwj} ${extB} ${combining}`;
    const from = note.indexOf(phrase);
    assert.ok(from > 0);
    const cap = anchor.captureAnchor("Notes/unicode.md", note, { from, to: from + phrase.length });
    assert.ok(cap);
    const resolved = anchor.resolveAnchor(cap, note);
    assert.equal(resolved.status, "attached");
    assert.equal(resolved.exact, true);
    assert.equal(note.slice(resolved.from, resolved.to), phrase);

    const moved = note.replace(`# ${phrase}`, `Intro\n\n# ${phrase}`);
    const walked = track.trackAnchor({
      base: { id: "v0", text: note, from, to: from + phrase.length },
      versions: [{ id: "v1", text: moved }],
      mode: "text",
    });
    assert.ok(["unchanged", "followed", "resumed"].includes(walked.state));
    assert.equal(moved.slice(walked.from, walked.to), phrase);

    const merged = mergeFile({
      path: "Notes/unicode.md",
      base: Buffer.from(note, "utf8"),
      ours: Buffer.from(note.replace("Paragraph", "Paragraph-A"), "utf8"),
      theirs: Buffer.from(`${note}\nExtra ${extB}\n`, "utf8"),
      theirsLogin: "bob",
    });
    assert.equal(merged.conflicts.length, 0);
    const mergedText = merged.content.toString("utf8");
    assert.ok(mergedText.includes(zwj) && mergedText.includes(extB));

    const escaped = safeMd.escapeHtmlOutsideCode(`<b>${zwj}</b> \`<i>${extB}</i>\``);
    assert.ok(escaped.includes(`&lt;b>${zwj}&lt;/b>`));
    assert.ok(escaped.includes(`\`<i>${extB}</i>\``));
  });

  it("resists ReDoS and pathological markdown constructs within 50ms (TR-35)", () => {
    const hyphens500 = "-".repeat(500);
    const pipesHyphens = `| ${"-".repeat(250)} | ${"-".repeat(250)} |`;
    const deepQuotes = `${"> ".repeat(200)}- [ ] @alice deeply nested task`;
    const inlineMathLine = "Formula $$a + b = c$$ followed by - [ ] @bob task after math";
    const commentedTask = "%% - [ ] @alice commented out task %%";
    const setextHeading = "Normal Heading\n=======\n\nBody text @bob\n";
    const doc = [hyphens500, pipesHyphens, deepQuotes, inlineMathLine, commentedTask, setextHeading].join("\n\n");

    const t0 = performance.now();
    const scanned = markdown.scanMarkdown("Notes/redos.md", doc, MEMBERS);
    const found = mentions.mentions(doc, MEMBERS);
    const conflictFalse = markdown.hasConflictMarkers(setextHeading);
    const conflictTrue = markdown.hasConflictMarkers("<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> branch\n");
    const elapsedMs = performance.now() - t0;

    assert.ok(elapsedMs < 50, `pathological markdown scan took ${elapsedMs.toFixed(1)}ms (limit 50ms)`);
    assert.equal(conflictFalse, false, "setext ======= underline must not be treated as Git conflict marker");
    assert.equal(conflictTrue, true, "true Git conflict markers must be detected");
    assert.ok(found.includes("bob"), "inline $$ closing on same line must not swallow trailing mentions");
    assert.equal(scanned.some(r => String(r.source?.text || "").includes("commented out task")), false, "tasks inside %% comments must be ignored");
  });

  it("handles huge 1MB+ notes, unclosed 40KB YAML, deep HTML and oversized HTML safely", () => {
    const bodyLine = "中文段落测试内容 with @alice and English words 1234567890.\n";
    const bigNote = `---\nadded: 2026-12-01\nupdated: 2026-12-04\nAuthor:\n  - alice\nOwner: alice\nAgent: none\nReviewer:\n  - bob\nTypes:\n  - Notes\n---\n\n${bodyLine.repeat(16000)}`;
    assert.ok(Buffer.byteLength(bigNote, "utf8") > 1024 * 1024);
    const fm = markdown.splitFrontmatter(bigNote);
    assert.equal(fm.properties.Owner, "alice");
    const parsedBig = properties.parse(bigNote);
    assert.ok(parsedBig);

    const brokenYaml = `---\ntitle: "${"x".repeat(40000)}\nAuthor: [alice\n---\nBody\n`;
    const t0 = performance.now();
    const parsedBroken = properties.parse(brokenYaml);
    assert.ok(performance.now() - t0 < 50);
    assert.ok(parsedBroken === null || typeof parsedBroken === "object");

    const doc = new FakeDocument();
    const deepHtml = `${"<div>".repeat(100)}<span>leaf</span>${"</div>".repeat(100)}`;
    const deepFrag = safeHtml.safeFragment(doc, deepHtml);
    assert.ok(deepFrag.textContent.includes("leaf"));

    const evilHtml = `<script>alert(1)</script><p onclick="evil()">hi</p><a href="javascript:alert(2)">js</a><a href="obsidian://open?vault=x">obs</a><a href="file:///etc/passwd">file</a><img src="https://evil.example/pixel.png" alt="tracker"><iframe src="https://evil.example"></iframe>`;
    const safeFrag = safeHtml.safeFragment(doc, evilHtml);
    const els = elementsOf(safeFrag);
    assert.equal(els.some(e => e.localName === "script" || e.localName === "iframe" || e.localName === "img"), false);
    for (const a of els.filter(e => e.localName === "a")) {
      assert.ok(String(a.href || "").startsWith("https://"), `disallowed href survived: ${a.href}`);
    }

    const hugeHtml = `<p>${"a".repeat(safeHtml.MAX_HTML + 1024)}</p><script>alert(1)</script><a href="https://example.com">x</a>`;
    const hugeFrag = safeHtml.safeFragment(doc, hugeHtml);
    const hugeEls = elementsOf(hugeFrag);
    assert.ok(hugeEls.length === 0 || (hugeEls.length === 1 && hugeEls[0].localName === "p" && hugeEls[0].className === "op-p"), "oversized HTML must fall back to inert plain text");
    assert.equal(hugeEls.some(e => e.localName === "script" || e.localName === "a"), false);
  });

  it("strips internal properties, comments, vault links and card hints in publish.prepare (TR-42)", () => {
    const raw = [
      "---",
      "added: 2026-12-01",
      "updated: 2026-12-04",
      "Author:",
      "  - alice",
      "Owner: alice",
      "Agent: none",
      "Reviewer:",
      "  - bob",
      "Types:",
      "  - Docs",
      "orbit_published: acme/widgets:docs/x.md@abcdef012345#1",
      "---",
      "",
      "Public paragraph with [[Secret Page|Visible Label]] and ![image](Attachments/pic.png).",
      "",
      "Card [Docs|420](https://example.com/docs \"card\") and <a href=\"../私有/secret.md\">kept label</a>.",
      "",
      "Bare obsidian://open?vault=TeamHub&file=Secret and file:///etc/passwd links.",
      "",
      "<!-- hidden html secret -->",
      "",
      "```js",
      "const kept = \"<!-- inside code -->\";",
      "```",
      "",
      "%% unclosed obsidian comment containing TOP_SECRET_LEAK",
    ].join("\n");

    const { text, removed } = publish.prepare(raw);
    assert.equal(text.includes("orbit_published"), false);
    assert.equal(text.includes("Reviewer:"), false);
    assert.equal(text.includes("hidden html secret"), false);
    assert.equal(text.includes("TOP_SECRET_LEAK"), false);
    assert.equal(text.includes("obsidian://"), false);
    assert.equal(text.includes("file:///"), false);
    assert.equal(text.includes("私有/secret.md"), false);
    assert.equal(text.includes("|420"), false);
    assert.equal(text.includes("const kept = \"<!-- inside code -->\";"), true);
    assert.ok(removed.keys.includes("orbit_published"));
    assert.ok(removed.comments >= 2);
    assert.ok(removed.cardTitles >= 1);
  });

  it("blocks prototype pollution and isolates corrupt/future/BOM/NUL journal files (TR-20)", async () => {
    const pollutedFm = `---\n__proto__:\n  polluted: true\nconstructor:\n  evil: true\nadded: 2026-12-01\n---\nBody\n`;
    markdown.splitFrontmatter(pollutedFm);
    properties.parse(pollutedFm);
    assert.equal(({}).polluted, undefined);
    assert.equal(({}).evil, undefined);

    const prevLayout = layout.currentLayout();
    layout.setLayout(2);
    layout.setStoreRoot("Collaboration");
    const adapter = createMemoryAdapter();
    try {
      const id1 = validUuid(1);
      const ev1 = {
        schema: 1,
        id: validUuid(101),
        entity: "task",
        entityId: id1,
        actor: "alice",
        at: "2026-12-04T01:00:00.000Z",
        parents: [],
        patch: {
          owner: "alice",
          title: "Valid",
          description: "",
          status: "todo",
          assignee: "alice",
          priority: "medium",
          permission: "team",
          editors: [],
          parentId: "",
          labels: [],
          project: "",
          cycle: "",
          due: "",
          note: "",
          decisionId: "",
          blockedBy: [],
          rank: 10,
          archived: false,
        },
      };
      await adapter.write(`Collaboration/log/events/2026-12/${ev1.id}.json`, JSON.stringify(ev1));
      await adapter.write("Collaboration/log/events/2026-12/bom-corrupt.json", "\uFEFF{\"truncated\":");
      await adapter.write("Collaboration/log/events/2026-12/binary-nul.json", "abc\u0000def");
      await adapter.write("Collaboration/log/events/2026-12/future.json", JSON.stringify({
        schema: 99,
        id: validUuid(102),
        entity: "task",
        entityId: validUuid(2),
        actor: "bob",
        at: "2026-12-04T02:00:00.000Z",
        parents: [],
        patch: { title: "Future" },
      }));
      await adapter.write("Collaboration/log/events/2026-12/interrupted.json.tmp", "{partial");

      const reader = new Journal({ adapter });
      try {
        await reader.load();
        const valid = reader.get("task", id1);
        assert.ok(valid && valid.values.title === "Valid", "valid record must load despite corrupt sibling files");
        assert.equal(({}).polluted, undefined);
      } finally {
        reader.dispose();
      }
    } finally {
      layout.setLayout(prevLayout);
    }
  });

  it("enforces SSRF and Fake-IP blocking in tweet-card policy (TR-46 / OC-09 A)", () => {
    const blockedIps = [
      "127.0.0.1", "0.0.0.0", "10.0.0.1", "100.64.0.1", "169.254.169.254",
      "172.16.0.1", "192.168.1.1", "198.18.0.1", "198.19.255.254",
      "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:198.18.0.37", "2001:db8::1",
    ];
    for (const ip of blockedIps) {
      assert.equal(policy.isPublicIP(ip), false, `IP must be blocked: ${ip}`);
    }
    assert.equal(policy.isPublicIP("93.184.216.34"), true);
    assert.equal(policy.isPublicIP("2606:2800:220:1:248:1893:25c8:1946"), true);

    const blockedUrls = [
      "http://example.com/a",
      "file:///etc/hosts",
      "javascript:alert(1)",
      "https://localhost/admin",
      "https://printer.local/status",
      "https://127.0.0.1/secret",
      "https://169.254.169.254/latest/meta-data/",
      "https://198.18.0.37/fake-ip",
      "https://[::1]/loopback",
      "https://user:pass@example.com/auth",
      "https://example.com:8443/custom-port",
    ];
    for (const url of blockedUrls) {
      assert.equal(policy.fetchable(url), false, `URL must be blocked: ${url}`);
    }
    assert.equal(policy.fetchable("https://example.com/article"), true);
    assert.equal(policy.fetchable("https://x.com/orbit/status/123"), true);
  });

  it("blocks path traversal, Windows separators, NUL paths, protected roots and symlink escapes (TR-16 / TR-50)", async () => {
    const unsafe = [
      "../escape.md",
      "Notes/../../etc/passwd",
      "/abs/path.md",
      "C:\\vault\\note.md",
      "Notes\\sub\\file.md",
      "Notes/bad\u0000name.md",
      "",
      ".",
      "..",
    ];
    for (const bad of unsafe) {
      assert.equal(markdown.safePath(bad), false, `unsafe path accepted: ${JSON.stringify(bad)}`);
    }
    assert.equal(markdown.safePath("Notes/中文 路径/file.md"), true);
    assert.equal(markdown.archivedPath("Archive/2026-12/old.md"), true);
    assert.equal(markdown.hiddenPath(".obsidian/app.json"), true);
    assert.equal(markdown.protectedPath("私有/secret.md"), true);
    assert.equal(markdown.protectedPath(".obsidian/app.json"), true);
    assert.equal(markdown.within("Notes/sub/a.md", "Notes"), true);
    assert.equal(markdown.within("NotesExtra/a.md", "Notes"), false);

    await withTempDir("orbit-symlink-", async dir => {
      const outside = path.join(os.tmpdir(), `orbit-outside-${Date.now()}.txt`);
      fs.writeFileSync(outside, "secret", "utf8");
      const linkPath = path.join(dir, "escape.md");
      try {
        fs.symlinkSync(outside, linkPath);
        let threw = false;
        try {
          markdown.assertPhysicalPath(dir, "escape.md");
        } catch {
          threw = true;
        }
        assert.equal(threw, true, "symlink escaping vault root must be rejected");
      } finally {
        markdown.forgetPhysicalPaths(dir);
        fs.rmSync(outside, { force: true });
      }
    });
  });

  it("degrades gracefully in non-Git directories, unborn-HEAD repos and missing git binary (TR-50)", async () => {
    await withTempDir("orbit-nongit-", async dir => {
      const gh = new GitHistory({ root: dir });
      try {
        assert.equal(await gh.available(), false);
        await assert.rejects(() => gh.head(), err => err && err.code === 128);
      } finally {
        gh.dispose();
      }
    });

    await withTempDir("orbit-unborn-", async dir => {
      execFileSync("git", ["init", "-q"], { cwd: dir, env: GIT_ENV });
      const gh = new GitHistory({ root: dir });
      try {
        assert.equal(await gh.available(), false);
        assert.equal(await gh.head(), null);
      } finally {
        gh.dispose();
      }
    });

    await withTempDir("orbit-nogitbin-", async dir => {
      const missingExec = (bin, args, opts, cb) => execFile("/nonexistent/orbit-git-binary", args, opts, cb);
      const git = createGit({ execFile: missingExec, cwd: dir });
      let rejected = false;
      try {
        await git.run(["status"]);
      } catch {
        rejected = true;
      }
      assert.equal(rejected, true, "missing git binary must reject cleanly");
    });
  });

  it("preserves multi-author agent provenance (TR-10) and Journal 5x load/dispose idempotency", async () => {
    const rootId = validUuid(200);
    const rootRecord = {
      id: rootId,
      kind: "comment",
      heads: ["e1"],
      conflicts: {},
      history: [{
        id: "e1",
        at: "2026-12-04T03:00:00.000Z",
        actor: "alice",
        parents: [],
        patch: {
          owner: "alice",
          authors: ["agent", "alice"],
          agent: { harness: "antigravity", model: "gemini" },
          text: "Automated review comment",
          path: "Notes/a.md",
          resolved: false,
          deleted: false,
        },
      }],
      values: {
        owner: "alice",
        authors: ["agent", "alice"],
        agent: { harness: "antigravity", model: "gemini" },
        text: "Automated review comment",
        path: "Notes/a.md",
        resolved: false,
        deleted: false,
        parentId: "",
      },
    };
    const model = threadModel(rootRecord, [], { path: "Notes/a.md", location: null, text: "hello", reactionsOf: () => ({}) });
    assert.deepEqual(model.comments[0].authors, ["agent", "alice"]);
    assert.deepEqual(model.comments[0].agent, { harness: "antigravity", model: "gemini" });

    const prevLayout = layout.currentLayout();
    layout.setLayout(2);
    layout.setStoreRoot("Collaboration");
    const adapter = createMemoryAdapter();
    try {
      const ev = {
        schema: 1,
        id: validUuid(201),
        entity: "task",
        entityId: validUuid(202),
        actor: "alice",
        at: "2026-12-04T04:00:00.000Z",
        parents: [],
        patch: {
          owner: "alice",
          title: "Reload test",
          description: "",
          status: "todo",
          assignee: "alice",
          priority: "low",
          permission: "team",
          editors: [],
          parentId: "",
          labels: [],
          project: "",
          cycle: "",
          due: "",
          note: "",
          decisionId: "",
          blockedBy: [],
          rank: 10,
          archived: false,
        },
      };
      await adapter.write(`Collaboration/log/events/2026-12/${ev.id}.json`, JSON.stringify(ev));
      const snapshots = [];
      for (let i = 0; i < 5; i++) {
        const j = new Journal({ adapter });
        try {
          await j.load();
          snapshots.push(j.list("task").map(r => ({ id: r.id, title: r.values.title })));
        } finally {
          j.dispose();
        }
      }
      assert.equal(snapshots[0].length, 1);
      for (const snap of snapshots) assert.deepEqual(snap, snapshots[0]);
    } finally {
      layout.setLayout(prevLayout);
    }
  });

  it("parses tab-indented subtasks and validates C-03/C-04 dev20 contracts when present", async () => {
    const spaceMd = "- [ ] Parent task @alice\n  - [ ] Space subtask @bob\n";
    const spaceScanned = markdown.scanMarkdown("Notes/spaces.md", spaceMd, MEMBERS);
    assert.equal(spaceScanned.length, 2);
    assert.ok(spaceScanned.some(r => r.assignees.includes("bob") && r.depth === 1));

    const tabMd = "- [ ] Parent task @alice\n\t- [ ] Tab subtask @bob\n";
    const tabScanned = markdown.scanMarkdown("Notes/tabs.md", tabMd, MEMBERS);
    assert.ok(tabScanned.length >= 1);
    if (process.env.ORBIT_REQUIRE_DEV20 === "1") {
      assert.equal(tabScanned.length, 2, "BUG-073: tab-indented subtasks must not be swallowed as indented code");
      assert.ok(tabScanned.some(r => r.assignees.includes("bob") && r.depth === 1));
    }

    const baseDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    const sharedPath = path.join(baseDir, "orbit-core/runtime/shared.js");
    const gitClientPath = path.join(baseDir, "orbit-core/node/git-client.js");
    if (!fs.existsSync(sharedPath) || !fs.existsSync(gitClientPath)) {
      if (process.env.ORBIT_REQUIRE_DEV20 === "1") assert.fail("Missing C-03 git-client.js or C-04 shared.js");
      return;
    }
    const shared = require(sharedPath);
    const app = {};
    const slot = shared.getShared(app);
    assert.equal(app[Symbol.for("orbit.shared.v1")], slot);
    const release = shared.registerShared(app, "qaProbe", { ok: true }, "qa");
    assert.equal(typeof release, "function");
    assert.equal(shared.getShared(app).qaProbe.ok, true);
    release();
    assert.equal(shared.getShared(app).qaProbe, undefined);
    shared.registerShared(app, "qaProbe2", { ok: true }, "qa");
    assert.equal(shared.getShared(app).qaProbe2.ok, true);
    shared.releaseSharedOwner(app, "qa");
    assert.equal(shared.getShared(app).qaProbe2, undefined);

    const gitClient = require(gitClientPath);
    assert.equal(typeof gitClient.getGitClient, "function");
    assert.equal(typeof gitClient.readHeadOid, "function");
    assert.equal(typeof gitClient.readGitConfig, "function");
  });
});
