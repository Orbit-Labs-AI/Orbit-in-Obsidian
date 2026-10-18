import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin } from "./load-plugin.mjs";

const { parseRules, ruleSection, linesForMove, renameInRules, renameInRuleText, ruleLinesOf } = loadPlugin([
  "parseRules", "ruleSection", "linesForMove", "renameInRules", "renameInRuleText", "ruleLinesOf",
]);

const file = (path) => ({ path, name: path.split("/").pop(), folder: false });
const folder = (path) => ({ path, name: path.split("/").pop(), folder: true });
const section = (lines, item) => ruleSection(parseRules(lines), item);

test("a pattern without a slash matches a name at any depth", () => {
  assert.equal(section(["AGENTS.md"], file("AGENTS.md")), "agent");
  assert.equal(section(["AGENTS.md"], file("Projects/Orbit/AGENTS.md")), "agent");
  assert.equal(section(["AGENTS.md"], file("Projects/AGENTS.md.bak")), null);
  assert.equal(section(["*.prompt.md"], file("A/b.prompt.md")), "agent");
});

test("a pattern with a slash matches the path from the vault root", () => {
  assert.equal(section(["/Specs"], folder("Specs")), "agent");
  assert.equal(section(["/Specs"], folder("Projects/Specs")), null);
  assert.equal(section(["Projects/Specs"], folder("Projects/Specs")), "agent");
  assert.equal(section(["Projects/*/Specs"], folder("Projects/Orbit/Specs")), "agent");
  assert.equal(section(["Projects/*/Specs"], folder("Projects/Orbit/Deep/Specs")), null);
});

test("** crosses folders, and **/ also matches no folder at all", () => {
  assert.equal(section(["Projects/**/Specs"], folder("Projects/Specs")), "agent");
  assert.equal(section(["Projects/**/Specs"], folder("Projects/a/b/Specs")), "agent");
  assert.equal(section(["**/logs"], folder("logs")), "agent");
  assert.equal(section(["Projects/**"], file("Projects/a/b.md")), "agent");
  assert.equal(section(["?.md"], file("a.md")), "agent");
  assert.equal(section(["?.md"], file("ab.md")), null);
});

test("a trailing slash limits a pattern to folders", () => {
  assert.equal(section(["Prompts/"], folder("Notes/Prompts")), "agent");
  assert.equal(section(["Prompts/"], file("Notes/Prompts")), null);
});

test("! sends matches to Human and the last matching line wins", () => {
  assert.equal(section(["/System", "!/System"], folder("System")), "human");
  assert.equal(section(["!/System", "/System"], folder("System")), "agent");
  assert.equal(section(["*.md", "!README.md"], file("README.md")), "human");
  assert.equal(section(["*.md", "!README.md"], file("Spec.md")), "agent");
});

test("comments, blank lines and bare slashes are ignored; matching ignores case", () => {
  assert.deepEqual(parseRules(["# a comment", "", "   ", "/", "!"]), []);
  assert.equal(section(["agents.md"], file("AGENTS.md")), "agent");
  assert.equal(section(["/specs"], folder("Specs")), "agent");
});

test("regular expression characters in names are literal", () => {
  assert.equal(section(["notes (old).md"], file("notes (old).md")), "agent");
  assert.equal(section(["a+b.md"], file("aab.md")), null);
  assert.equal(section(["[draft].md"], file("[draft].md")), "agent");
  assert.equal(section(["研究/运行记录"], folder("研究/运行记录")), "agent");
});

test("a literal rule for a path can be skipped", () => {
  const rules = parseRules(["/Specs", "Spec*"]);
  assert.equal(ruleSection(rules, folder("Specs"), "Specs"), "agent", "the glob still matches");
  assert.equal(ruleSection(parseRules(["/Specs"]), folder("Specs"), "specs"), null);
});

test("moving by rule adds a line only when needed and replaces earlier lines for the path", () => {
  assert.deepEqual(linesForMove(["AGENTS.md"], folder("Specs"), "agent", "human"), ["AGENTS.md", "/Specs"]);
  assert.deepEqual(linesForMove(["AGENTS.md", "/Specs"], folder("Specs"), "human", "human"), ["AGENTS.md"]);
  assert.deepEqual(linesForMove([], folder("System/Templates"), "human", "agent"), ["!/System/Templates"]);
  assert.deepEqual(linesForMove(["!/System/Templates"], folder("System/Templates"), "agent", "agent"), []);
  assert.deepEqual(linesForMove(["*.canvas"], file("Board.canvas"), "human", "human"), ["*.canvas", "!/Board.canvas"]);
  assert.deepEqual(linesForMove(["/specs/"], folder("Specs"), "agent", "human"), ["/Specs"], "an earlier spelling is replaced");
});

test("renames move literal paths and leave patterns alone", () => {
  const lines = ["AGENTS.md", "/Specs", "!/Specs/Public", "Projects/Specs", "/Specs*", "# /Specs", "/Specsheet"];
  assert.deepEqual(renameInRules(lines, "Specs", "Docs/Specs"),
    ["AGENTS.md", "/Docs/Specs", "!/Docs/Specs/Public", "Projects/Specs", "/Specs*", "# /Specs", "/Specsheet"]);
  assert.deepEqual(renameInRules(["Projects/Specs/"], "Projects/Specs", "Projects/Plans"), ["Projects/Plans/"]);
  assert.deepEqual(renameInRules(["/specs"], "Specs", "Plans"), ["/Plans"], "matching ignores case");
  assert.equal(renameInRules(lines, "Other", "Else"), null);
});

test("a move against the vault's rules writes a device line, and moving back removes it", () => {
  const vault = ["/System", "AGENTS.md"];
  assert.deepEqual(linesForMove([], folder("System"), "human", "human", vault), ["!/System"]);
  assert.deepEqual(linesForMove(["!/System"], folder("System"), "agent", "human", vault), []);
  assert.deepEqual(linesForMove([], folder("System"), "agent", "human", vault), [], "already Agent through the vault");
  assert.deepEqual(linesForMove([], file("Docs/AGENTS.md"), "human", "human", vault), ["!/Docs/AGENTS.md"]);
});

test("device lines come after the vault's, so they win at the same level", () => {
  const rules = parseRules(["/System", "!/System"]);
  assert.equal(ruleSection(rules, folder("System")), "human");
});

test("renaming inside a rules file keeps comments, blank lines, spaces and line endings", () => {
  const text = "# team rules\n\n  /Specs  \n!/Specs/Public\nAGENTS.md\n";
  assert.equal(renameInRuleText(text, "Specs", "Docs/Specs"),
    "# team rules\n\n  /Docs/Specs  \n!/Docs/Specs/Public\nAGENTS.md\n");
  assert.equal(renameInRuleText("/Specs\r\n/Other\r\n", "Specs", "Plans"), "/Plans\r\n/Other\r\n");
  assert.equal(renameInRuleText("# /Specs\nAGENTS.md\n", "Specs", "Plans"), null);
});

test("a rules file's lines are trimmed, blank lines dropped and comments kept for the parser", () => {
  assert.deepEqual(ruleLinesOf("  /System \r\n\n# note\nAGENTS.md\n"), ["/System", "# note", "AGENTS.md"]);
  assert.deepEqual(ruleLinesOf(null), []);
  assert.deepEqual(ruleLinesOf(""), []);
});
