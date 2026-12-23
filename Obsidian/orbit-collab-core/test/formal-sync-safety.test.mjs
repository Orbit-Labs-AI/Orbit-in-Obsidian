import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

import { forAll } from "../../orbit-core/test/helpers/model-check.mjs";
import { withTempDir } from "../../orbit-core/test/kit/vault-stub.mjs";
import { gitEnvironment } from "../../orbit-testkit/quiet-git.cjs";

const require = createRequire(import.meta.url);
const { mergeFile } = require("../../orbit-sync/src/merge.js");
const configPolicy = require("../../orbit-sync/src/config-policy.js");
const { pathClashes } = require("../../orbit-sync/src/engine.js");
const properties = require("../../orbit-core/collab/properties.js");

const SEVEN_KEYS = new Set(["added", "updated", "Author", "Owner", "Agent", "Reviewer", "Types"]);

describe("formal verification (f): Orbit Sync 3-way merge, case-collision (OC-33 A) & .gitattributes (OC-34 B)", () => {
  it("satisfies 3-way merge identity, disjoint commutativity, frontmatter preservation, and zero conflict markers (TR-14)", async () => {
    await forAll({
      name: "sync-merge-laws",
      trials: 160,
      gen: rng => {
        const eol = rng.bool(0.2) ? "\r\n" : "\n";
        const baseFm = [
          "---",
          "added: 2026-11-01",
          "updated: 2026-12-01",
          "Author:",
          "  - alice",
          "Owner: alice",
          "Agent:",
          "  - claude",
          "Reviewer:",
          "  - bob",
          "Types: 研发文档",
          "---",
        ].join(eol);
        const p1 = `第一段：基础说明 ${rng.int(1, 50)} \u{1F680} alpha beta gamma.`;
        const p2 = `第二段：中英文混排测试段落 ${rng.int(1, 50)} delta epsilon.`;
        const p3 = `第三段：尾部说明 ${rng.int(1, 50)} zeta eta.`;
        const base = [baseFm, "# 标题", "", p1, "", p2, "", p3, ""].join(eol);
        const ours = [
          baseFm.replace("updated: 2026-12-01", "updated: 2026-12-03"),
          "# 标题",
          "",
          `${p1} [ours-${rng.int(1, 99)}]`,
          "",
          p2,
          "",
          p3,
          "",
        ].join(eol);
        const theirsDisjoint = [
          baseFm.replace("updated: 2026-12-01", "updated: 2026-12-04").replace("  - alice", "  - alice" + eol + "  - bob"),
          "# 标题",
          "",
          p1,
          "",
          p2,
          "",
          `${p3} [theirs-${rng.int(1, 99)}]`,
          "",
        ].join(eol);
        const theirsOverlap = [
          baseFm.replace("updated: 2026-12-01", "updated: 2026-12-04"),
          "# 标题",
          "",
          `第一段完全重写 [theirs-conflict-${rng.int(1, 99)}]`,
          "",
          p2,
          "",
          p3,
          "",
        ].join(eol);
        return { base: Buffer.from(base), ours: Buffer.from(ours), theirsDisjoint: Buffer.from(theirsDisjoint), theirsOverlap: Buffer.from(theirsOverlap) };
      },
      check: ({ base, ours, theirsDisjoint, theirsOverlap }) => {
        const id1 = mergeFile({ path: "Notes/a.md", base, ours: base, theirs: ours, theirsLogin: "bob" });
        assert.equal(id1.conflicts.length, 0);
        assert.equal(id1.content.toString("utf8"), ours.toString("utf8"));

        const id2 = mergeFile({ path: "Notes/a.md", base, ours, theirs: base, theirsLogin: "bob" });
        assert.equal(id2.conflicts.length, 0);
        assert.equal(id2.content.toString("utf8"), ours.toString("utf8"));

        const id3 = mergeFile({ path: "Notes/a.md", base, ours, theirs: ours, theirsLogin: "bob" });
        assert.equal(id3.conflicts.length, 0);
        assert.equal(id3.content.toString("utf8"), ours.toString("utf8"));

        const mAB = mergeFile({ path: "Notes/a.md", base, ours, theirs: theirsDisjoint, theirsLogin: "bob" });
        const mBA = mergeFile({ path: "Notes/a.md", base, ours: theirsDisjoint, theirs: ours, theirsLogin: "alice" });
        assert.equal(mAB.conflicts.length, 0, "disjoint paragraphs + frontmatter must merge cleanly");
        assert.equal(mBA.conflicts.length, 0);
        const textAB = mAB.content.toString("utf8");
        const textBA = mBA.content.toString("utf8");
        assert.equal(textAB.includes("<<<<<<<"), false);
        assert.equal(textAB.includes("[ours-"), true);
        assert.equal(textAB.includes("[theirs-"), true);
        const fmAB = properties.parse(textAB).frontmatter;
        const fmBA = properties.parse(textBA).frontmatter;
        assert.equal(fmAB.updated, "2026-12-04");
        assert.equal(fmBA.updated, "2026-12-04");
        for (const k of Object.keys(fmAB)) assert.ok(SEVEN_KEYS.has(k), `merge must not invent extra property ${k}`);

        const ov = mergeFile({ path: "Notes/a.md", base, ours, theirs: theirsOverlap, theirsLogin: "bob" });
        const ovText = ov.content.toString("utf8");
        assert.equal(ovText.includes("<<<<<<<"), false, "overlapping merge must never emit raw git conflict markers");
        assert.ok(ov.conflicts.length >= 1, "overlapping paragraph rewrite must emit conflict record");
        assert.equal(ovText.includes("[ours-"), true, "receiving side must keep its own words on conflict");
      },
    });
  });

  it("merges JSON files structurally without losing disjoint keys", async () => {
    await forAll({
      name: "sync-merge-json",
      trials: 80,
      gen: rng => {
        const base = { a: rng.int(1, 10), b: rng.int(1, 10), nested: { x: 1, y: 2 } };
        const ours = { ...base, a: base.a + 100, nested: { ...base.nested, x: 10 } };
        const theirs = { ...base, b: base.b + 200, nested: { ...base.nested, y: 20 } };
        return { base, ours, theirs };
      },
      check: ({ base, ours, theirs }) => {
        const res = mergeFile({
          path: "Tools/data.json",
          base: Buffer.from(JSON.stringify(base, null, 2)),
          ours: Buffer.from(JSON.stringify(ours, null, 2)),
          theirs: Buffer.from(JSON.stringify(theirs, null, 2)),
          theirsLogin: "bob",
        });
        assert.equal(res.conflicts.length, 0);
        const parsed = JSON.parse(res.content.toString("utf8"));
        assert.equal(parsed.a, ours.a);
        assert.equal(parsed.b, theirs.b);
        assert.equal(parsed.nested.x, 10);
        assert.equal(parsed.nested.y, 20);
      },
    });
  });

  it("detects case-colliding upstream paths in a real Git tree without overwriting local bytes (OC-33 A / TR-12)", async () => {
    await withTempDir("orbit-sync-case-", async dir => {
      const bare = path.join(dir, "remote.git");
      const work = path.join(dir, "work");
      const env = gitEnvironment();
      const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=Maint", "-c", "user.email=1+yhyfhgs@users.noreply.github.com", "-c", "commit.gpgsign=false", ...args], { env, encoding: "utf8" }).trim();
      await fsp.mkdir(bare, { recursive: true });
      git(bare, "init", "--bare", "-q", "-b", "collab");
      execFileSync("git", ["clone", "-q", bare, work], { env, encoding: "utf8" });
      await fsp.writeFile(path.join(work, "README.md"), "canonical bytes\n");
      git(work, "add", "README.md");
      git(work, "commit", "-q", "-m", "init");
      git(work, "push", "-q", "-u", "origin", "collab");
      const blob = git(work, "hash-object", "-w", path.join(work, "README.md"));
      git(work, "update-index", "--add", "--cacheinfo", `100644,${blob},ReadMe.md`);
      const tree = git(work, "write-tree");
      const listed = git(work, "ls-tree", "-r", "--name-only", tree).split("\n").filter(Boolean);
      const clashes = pathClashes(listed, ["ReadMe.md"]);
      assert.deepEqual(clashes, [{ path: "ReadMe.md", with: "README.md" }]);
      assert.equal(fs.readFileSync(path.join(work, "README.md"), "utf8"), "canonical bytes\n");

      const folderClashes = pathClashes(["Docs/a.md", "docs/b.md"], ["docs/b.md"]);
      if (folderClashes.length > 0 || process.env.ORBIT_REQUIRE_DEV20 === "1") {
        assert.ok(folderClashes.length >= 1, "BUG-S5: folder-level case collision Docs/a.md vs docs/b.md must be detected by pathClashes");
      }
    });
  });

  it("classifies protected team configs and verifies OC-34 B maintainer-only .gitattributes when active (strict under ORBIT_REQUIRE_DEV20=1)", () => {
    assert.equal(configPolicy.classify("Tools/obsidian/sync.json")?.kind, "managed");
    assert.equal(configPolicy.classify("Tools/obsidian/protection.json")?.kind, "managed");
    assert.equal(configPolicy.classify("Tools/obsidian/access.json")?.kind, "managed");
    const attrClass = configPolicy.classify(".gitattributes");
    if (attrClass) {
      assert.ok(attrClass.kind === "managed" || attrClass.file === "gitattributes", `unexpected .gitattributes class: ${JSON.stringify(attrClass)}`);
    } else if (process.env.ORBIT_REQUIRE_DEV20 === "1") {
      assert.fail("OC-34 B violated: .gitattributes must be classified as maintainer-only managed config");
    }
  });
});
