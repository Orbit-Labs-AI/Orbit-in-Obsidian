import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";

import { lowerNumbers } from "./helpers/budgets.mjs";
import {
  lowerJsonFile,
  lowerTextFile,
  lowersRatchets,
  raisedParts,
  withFileLock,
  withLowerNumber,
  withoutStringEntries,
  RATCHET_LOWER_MODE,
  RATCHET_MODE_VARIABLE,
} from "./helpers/ratchet.mjs";
import { canonicalAllowlist, removeAllowedSites, withoutSites } from "./helpers/source-walk.mjs";

const execFileAsync = promisify(execFile);
const RATCHET_HELPER_URL = pathToFileURL(path.resolve(import.meta.dirname, "helpers/ratchet.mjs")).href;
const CONCURRENT_WRITERS = 8;

function scratchFolder(t) {
  const folder = mkdtempSync(path.join(os.tmpdir(), "orbit-ratchet-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

describe("ratchet files only ever fall", () => {
  it("names every part of a change that rises, and none of a change that only falls", () => {
    const before = { bytes: 10, list: ["a", "b", "b"], nested: { reads: 3 }, label: "x" };
    assert.deepEqual(raisedParts(before, { bytes: 9, list: ["b"], nested: {} }), []);
    assert.deepEqual(raisedParts(before, { bytes: 11, list: ["a", "c"], nested: { reads: 3, writes: 1 }, label: "y" }), [
      "bytes rose from 10 to 11",
      "list gained \"c\"",
      "nested.writes is new",
      "label changed from \"x\" to \"y\"",
    ]);
    assert.deepEqual(raisedParts(before, { list: ["b", "b", "b"] }), ["list gained \"b\""]);
    assert.deepEqual(raisedParts({ bytes: 1 }, { bytes: "1" }), ["bytes changed from 1 to \"1\""]);
    assert.deepEqual(raisedParts({ list: [1] }, { list: { 0: 1 } }), ["list changed its type"]);
  });

  it("writes a lowered JSON file in its own format and refuses one that rises, leaving the file as it was", t => {
    const folder = scratchFolder(t);
    const file = path.join(folder, "budget.json");
    writeFileSync(file, `${JSON.stringify({ a: 5, b: 7 }, null, 2)}\n`);
    assert.equal(lowerJsonFile(file, value => ({ ...value, a: 4 }), { format: value => `${JSON.stringify(value)}\n` }), true);
    assert.equal(readFileSync(file, "utf8"), "{\"a\":4,\"b\":7}\n");
    assert.equal(lowerJsonFile(file, value => value, { format: value => `${JSON.stringify(value)}\n` }), false);
    assert.throws(() => lowerJsonFile(file, value => ({ ...value, b: 8 })), /A ratchet only falls[\s\S]*b rose from 7 to 8/);
    assert.equal(readFileSync(file, "utf8"), "{\"a\":4,\"b\":7}\n");
    assert.equal(lowerJsonFile(file, () => null), true);
    assert.equal(existsSync(file), false);
    assert.deepEqual(readdirSync(folder), []);
  });

  it("serializes writers of one file across processes, so no lowering is lost", async t => {
    const folder = scratchFolder(t);
    const file = path.join(folder, "shared.json");
    const initial = Object.fromEntries(Array.from({ length: CONCURRENT_WRITERS }, (_, index) => [`entry${index}`, 10]));
    writeFileSync(file, `${JSON.stringify(initial, null, 2)}\n`);
    const script = `const { lowerJsonFile } = await import(${JSON.stringify(RATCHET_HELPER_URL)}); lowerJsonFile(process.argv[1], value => ({ ...value, [process.argv[2]]: 0 }));`;
    await Promise.all(Object.keys(initial).map(key => execFileAsync(process.execPath, ["--input-type=module", "-e", script, file, key])));
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), Object.fromEntries(Object.keys(initial).map(key => [key, 0])));
    assert.deepEqual(readdirSync(folder), ["shared.json"]);
  });

  it("waits for a held lock and gives up with the name of the lock when it is never released", t => {
    const folder = scratchFolder(t);
    const file = path.join(folder, "held.json");
    mkdirSync(`${file}.lock`);
    let tick = 0;
    assert.throws(() => withFileLock(file, () => assert.fail("must not run while locked"), { timeoutMs: 3, now: () => tick++ }), /held\.json stayed locked; remove .*held\.json\.lock/);
    assert.ok(tick > 3);
  });

  it("only the lower mode lowers", () => {
    assert.equal(lowersRatchets({}), false);
    assert.equal(lowersRatchets({ [RATCHET_MODE_VARIABLE]: "report" }), false);
    assert.equal(lowersRatchets({ [RATCHET_MODE_VARIABLE]: RATCHET_LOWER_MODE }), true);
  });
});

describe("rewriting a ratchet that lives in a test's source", () => {
  const SOURCE = [
    "const BEFORE = 1;",
    "const PENDING = Object.freeze([",
    "  \"a/one.js\",",
    "  \"a/two \\\"quoted\\\".js\",",
    "  \"b/three.js\",",
    "]);",
    "const EMPTY = Object.freeze([]);",
    "const BUDGET_BYTES = 9_200_000;",
    "",
  ].join("\n");

  it("drops the named entries of a string list and nothing else", () => {
    assert.equal(withoutStringEntries(SOURCE, "PENDING", ["a/two \"quoted\".js", "not/listed.js"]), SOURCE.replace("  \"a/two \\\"quoted\\\".js\",\n", ""));
    assert.equal(withoutStringEntries(SOURCE, "EMPTY", ["a/one.js"]), SOURCE);
  });

  it("closes an emptied list on one line", () => {
    const emptied = withoutStringEntries(SOURCE, "PENDING", ["a/one.js", "a/two \"quoted\".js", "b/three.js"]);
    assert.ok(emptied.includes("const PENDING = Object.freeze([]);\nconst EMPTY"));
  });

  it("lowers a numeric constant and never raises it", () => {
    assert.ok(withLowerNumber(SOURCE, "BUDGET_BYTES", 8_910_855).includes("const BUDGET_BYTES = 8_910_855;"));
    assert.equal(withLowerNumber(SOURCE, "BUDGET_BYTES", 9_300_000), SOURCE);
    assert.throws(() => withLowerNumber(SOURCE, "MISSING_BYTES", 1), /No numeric constant MISSING_BYTES/);
  });

  it("rewrites a source file under its lock", t => {
    const folder = scratchFolder(t);
    const file = path.join(folder, "pending.test.mjs");
    writeFileSync(file, SOURCE);
    assert.equal(lowerTextFile(file, text => withoutStringEntries(text, "PENDING", ["b/three.js"])), true);
    assert.equal(readFileSync(file, "utf8").includes("b/three.js"), false);
    assert.deepEqual(readdirSync(folder), ["pending.test.mjs"]);
  });
});

describe("lowering the allow-lists and budgets", () => {
  it("removes one entry per gone site, then empty files, sections and checks", t => {
    const folder = scratchFolder(t);
    const sections = {
      "busy-markup": { "orbit-board/src/a.js": ["is-loading", "is-loading"], "orbit-board/src/b.js": ["aria-busy"] },
      "frame-timing": { "orbit-board/src/c.js": ["requestAnimationFrame"] },
    };
    assert.deepEqual(withoutSites(sections, "busy-markup", [{ file: "orbit-board/src/a.js", key: "is-loading" }, { file: "orbit-board/src/b.js", key: "aria-busy" }]), {
      "busy-markup": { "orbit-board/src/a.js": ["is-loading"] },
      "frame-timing": { "orbit-board/src/c.js": ["requestAnimationFrame"] },
    });
    writeFileSync(path.join(folder, "orbit-board.json"), canonicalAllowlist(sections));
    removeAllowedSites("busy-markup", [
      { file: "orbit-board/src/a.js", key: "is-loading" },
      { file: "orbit-board/src/a.js", key: "is-loading" },
      { file: "orbit-board/src/b.js", key: "aria-busy" },
    ], { folder });
    assert.equal(readFileSync(path.join(folder, "orbit-board.json"), "utf8"), canonicalAllowlist({ "frame-timing": sections["frame-timing"] }));
    removeAllowedSites("frame-timing", [{ file: "orbit-board/src/c.js", key: "requestAnimationFrame" }], { folder });
    assert.deepEqual(readdirSync(folder), []);
  });

  it("lowers each budget number to what was measured and never raises one", () => {
    const budget = { startup: { bytes: { main: 100, styles: 50 }, evaluation: { ratio: 2, nodeMajor: 26 } }, targets: { startup: { bytes: { styles: 10 } } } };
    assert.deepEqual(lowerNumbers(budget, { startup: { bytes: { main: 90, styles: 60 } } }), {
      startup: { bytes: { main: 90, styles: 50 }, evaluation: { ratio: 2, nodeMajor: 26 } }, targets: { startup: { bytes: { styles: 10 } } },
    });
  });
});
