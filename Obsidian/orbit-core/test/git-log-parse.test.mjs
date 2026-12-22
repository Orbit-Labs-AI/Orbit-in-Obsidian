import { describe, it } from "node:test";
import assert from "node:assert/strict";
import loader from "../../orbit-testkit/loader.cjs";

const { parseLog, parseRaw, parseRawLog, parseFileLog, diffGitPath, unquote, windowArgs, createCatFileParser } =
  loader.createSandbox({}).source("orbit-core/node/git-log-parse.js");

describe("recorded Git output", () => {
  const first = "5e3054bfa6df6043620be4287c7eadffd1a03170";
  const sha = "ef100ba644f277c92c7c46e7c32bb7a3ba384947";
  const blob = "60ae5598b6e6fca7073e13ed6b3a0319e2eb8686";
  const email = "1+alice@users.noreply.github.com";
  const header = ["", "ORBIT//COMMIT", sha, email, "1700000123", ""].join("\0");
  const rename = "Plan old.md\0新\tplan.md\0";
  const raw = `:100644 100644 ${blob} ${blob} R100\0${rename}`;
  const moved = { status: "R", oldPath: "Plan old.md", path: "新\tplan.md" };

  it("reads additions and renames from raw log and diff records without splitting a path on tabs", () => {
    const added = ["", "ORBIT//COMMIT", first, email, "1700000000", `\n:000000 100644 ${"0".repeat(40)} ${blob} A`, "Plan old.md", ""].join("\0");
    const change = { ...moved, oldBlob: blob, newBlob: blob };
    assert.deepEqual(parseRawLog(added + header + "\n" + raw), [
      { sha: first, email, login: "alice", at: 1700000000000, changes: [{ status: "A", oldPath: "", path: "Plan old.md", oldBlob: "", newBlob: blob }] },
      { sha, email, login: "alice", at: 1700000123000, changes: [change] },
    ]);
    assert.deepEqual(parseRaw(raw), [{ ...change, oldMode: "100644", newMode: "100644" }]);
    assert.throws(() => parseRawLog(header + raw.split("\0", 2).join("\0")), /Unexpected git log output/);
  });

  it("keeps the parent, message, attribution and numstat of a followed rename", () => {
    const paths = `\nR100\0${rename}`;
    const [commit] = parseLog(header + first + "\0Move\n\nAssisted-by: Bot\n\0" + paths, true);
    assert.deepEqual(commit.parents, [first]);
    assert.equal(commit.message, "Move\n\nAssisted-by: Bot\n");
    assert.deepEqual(commit.paths, [moved]);
    const stats = `\n3\t4\tElsewhere.md\0\n0\t0\t\0${rename}`;
    const [file] = parseFileLog(header + "Move\0Assisted-by: Bot\n\0" + stats, new Map([[sha, moved]]));
    assert.equal(file.subject, "Move");
    assert.equal(file.assisted, true);
    assert.equal(file.oldPath, moved.oldPath);
    assert.equal(file.path, moved.path);
    assert.deepEqual([file.added, file.removed], [0, 0]);
  });

  it("decodes quoted UTF-8 paths with either setting of core.quotepath", () => {
    assert.equal(diffGitPath('"a/新\\tplan.md" "b/新\\tplan.md"'), moved.path);
    assert.equal(unquote('"\\346\\226\\260\\tplan.md"'), moved.path);
  });

  it("rounds the log window outwards to whole seconds", () => {
    assert.deepEqual(windowArgs(1700000000999, 1700000123001), ["--since=1700000000", "--until=1700000124"]);
  });

  it("reads the next cat-file header after a split UTF-8 blob and its terminating newline", () => {
    const headers = [], bodies = [];
    const parser = createCatFileParser({
      onHeader(header) {
        headers.push(header);
        if (header.endsWith(" missing")) return null;
        const size = Number(header.split(" ")[2]);
        return { size, remaining: size + 1, keep: true, cap: null, kept: 0, parts: [] };
      },
      onBody: body => bodies.push(Buffer.concat(body.parts).subarray(0, body.size).toString("utf8")),
    });
    const output = Buffer.from(`${blob} blob 8\none\n二\n\nHEAD:absent.md missing\n`);
    for (let i = 0; i < output.length; i++) parser.push(output.subarray(i, i + 1));
    assert.equal(parser.hasBody(), false);
    assert.deepEqual(headers, [`${blob} blob 8`, "HEAD:absent.md missing"]);
    assert.deepEqual(bodies, ["one\n二\n"]);
  });
});
