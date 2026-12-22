import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseProtection, parseEditRules, protectionInForce } = require("../collab/team-rules.js");
const { protectedFor } = require("../collab/access.js");
const { readRules } = require("../storage/rule-file.js");

const json = (value, base = { schema: 1 }) => JSON.stringify({ ...base, ...value });
const refusal = (parse, text) => { try { parse(text); return null; } catch (error) { return error; } };
const NO_OBJECT = ["{ cut", "[]", "null", "7", '"text"'];

describe("orbit-core collab/team-rules: protection.json", () => {
  it("a key that is left out has its default, and the private folder may end with a slash", () => {
    const none = { schema: 1, paths: [], allow: [], topLevel: false, gitHook: false, privateFolder: "" };
    assert.deepEqual(parseProtection(json({})), none);
    assert.deepEqual(parseProtection(json({ privateFolder: "" })), none);
    const all = { paths: ["Guides/", "AGENTS.md"], allow: ["Memory/{login}.md"], topLevel: true, gitHook: true };
    assert.deepEqual(parseProtection(json({ ...all, privateFolder: "私有/", later: 1 })), { schema: 1, ...all, privateFolder: "私有" });
  });

  it("a file that this build does not understand in full is not used at all", () => {
    const entries = ["/Guides/", "Guides//a", "../a", "a\\b", "a\nb", "", 7, "x".repeat(201)];
    const wrong = [
      ...["Guides/", {}, null, Array.from({ length: 201 }, (_, index) => `${index}/`), ...entries.map(entry => ["Guides/", entry])].flatMap(list => [{ paths: list }, { allow: list }]),
      { topLevel: "yes" }, { gitHook: 1 }, ...["a/b", ".hidden", " a", 7, null].map(privateFolder => ({ privateFolder })),
    ];
    for (const text of [...NO_OBJECT, json({}, {}), json({ schema: "1" }), json({ schema: 0 }), ...wrong.map(part => json(part))]) {
      const error = refusal(parseProtection, text);
      assert.deepEqual([Boolean(error), error?.newer], [true, undefined], text.slice(0, 80));
    }
    assert.equal(refusal(parseProtection, json({ schema: 2, paths: ["Guides/"] }))?.newer, 2);
  });

  it("only a missing file protects nothing; without a version that can be used the built-in paths are protected", async () => {
    const read = text => readRules(async () => text, parseProtection), guards = (rules, path) => protectedFor(rules, "bob", path);
    assert.equal(protectionInForce(await read(null)), null);
    const known = protectionInForce(await read(json({ paths: ["Rules/"] })));
    assert.deepEqual([guards(known, "Rules/a.md"), guards(known, "Guides/a.md")], [true, false]);
    for (const text of ["", ...NO_OBJECT, json({ schema: 2 })]) {
      const builtIn = protectionInForce(await read(text));
      for (const path of ["AGENTS.md", ".gitignore", "Guides/a.md", "templates/a.md", "Tools/obsidian/protection.json", "Memory/a.md", "Memory/Members/alice.md"]) assert.ok(guards(builtIn, path), `${path}: ${text}`);
      for (const path of ["Memory/Members/bob.md", "Memory/Members/bob/a.md", "Notes/a.md"]) assert.ok(!guards(builtIn, path), path);
    }
    assert.equal(guards(protectionInForce({ ...await read("{"), value: known }), "Guides/a.md"), false, "a version that is known goes before the built-in paths");
  });
});

describe("orbit-core collab/team-rules: access.json", () => {
  it("a file that this build does not understand is not used, and the error says why", () => {
    for (const [text, reason] of [...NO_OBJECT.slice(0, 1).map(text => [text, "json"]), ...NO_OBJECT.slice(1).map(text => [text, "schema"]), [json({ schema: 2 }), "schema"], [json({ enforce: "yes" }), "enforce"], [json({ rules: [] }), "rules"], [`{"schema":1}${" ".repeat(65536)}`, "size"]]) {
      assert.deepEqual(refusal(parseEditRules, text)?.errors, [{ path: "", reason }], text.slice(0, 40));
    }
  });

  it("one invalid rule in a file that is fine is left out and named; the others count", () => {
    const rules = { "Finance/": { owners: ["alice"], editors: [] }, "Private/": { owners: ["alice"] }, "Legal/": { owners: "alice" } };
    const parsed = parseEditRules(json({ enforce: true, rules }), { privateFolder: "Private" });
    assert.deepEqual([parsed.enforce, Object.keys(parsed.rules), parsed.errors.map(error => error.path)], [true, ["Finance/"], ["Private/", "Legal/"]]);
  });
});
