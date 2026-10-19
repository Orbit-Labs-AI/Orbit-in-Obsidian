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

const more = loadPlugin([
  "vaultRulesForMove", "hasConflict", "withoutConflict", "sourcedLines", "ruleMatch", "shareLines", "VAULT_RULES_HEADER",
]);

test("Git conflict markers are not rules, and the lines on both sides apply", () => {
  const text = "/Shared\n<<<<<<< HEAD\n/Mine\n=======\n!/Theirs\n>>>>>>> origin/collab\n";
  assert.equal(more.hasConflict(text), true);
  assert.equal(more.hasConflict("/Shared\n"), false);
  assert.deepEqual(ruleLinesOf(text), ["/Shared", "/Mine", "!/Theirs"]);
  assert.deepEqual(parseRules(text.split("\n")).map((rule) => rule.text), ["/Shared", "/Mine", "!/Theirs"]);
  assert.equal(more.withoutConflict(text), "/Shared\n/Mine\n!/Theirs\n");
  assert.equal(more.withoutConflict("a\r\n<<<<<<< ours\r\nb\r\n=======\r\n>>>>>>> theirs\r\n"), "a\r\nb\r\n", "line endings kept");
});

test("diff3 conflicts exclude ancestor rules while keeping original source line numbers", () => {
  const text = [
    "# team", "", "/Shared", "<<<<<<< HEAD", "/Mine", "||||||| base",
    "/Ancestor", "!/Shared", "=======", "!/Theirs", ">>>>>>> origin/collab", "/After", "",
  ].join("\r\n");
  assert.equal(more.hasConflict(text), true);
  assert.deepEqual(ruleLinesOf(text), ["# team", "/Shared", "/Mine", "!/Theirs", "/After"]);
  assert.deepEqual(parseRules(text.split(/\r?\n/)).map((rule) => rule.text), ["/Shared", "/Mine", "!/Theirs", "/After"]);
  assert.equal(more.withoutConflict(text), "# team\r\n\r\n/Shared\r\n/Mine\r\n!/Theirs\r\n/After\r\n");
  const rules = parseRules(more.sourcedLines(text, ["# device", "AGENTS.md"]));
  assert.deepEqual(rules.map(({ text, source, line }) => ({ text, source, line })), [
    { text: "/Shared", source: "vault", line: 3 },
    { text: "/Mine", source: "vault", line: 5 },
    { text: "!/Theirs", source: "vault", line: 10 },
    { text: "/After", source: "vault", line: 12 },
    { text: "AGENTS.md", source: "device", line: 2 },
  ]);
  assert.equal(ruleSection(rules, folder("Shared")), "agent", "the ancestor's negation cannot override a live rule");
  assert.equal(ruleSection(rules, folder("Ancestor")), null);
  assert.equal(ruleSection(rules, folder("Theirs")), "human");
});

test("a move saved in the vault writes .split-explorer, starting a new file with a comment", () => {
  const created = more.vaultRulesForMove(null, ["AGENTS.md"], folder("Specs"), "agent", "human");
  assert.equal(created.text, `${more.VAULT_RULES_HEADER}\n/Specs\n`);
  assert.deepEqual(created.device, ["AGENTS.md"]);
  const appended = more.vaultRulesForMove("# team\n/System\n", [], folder("Logs"), "agent", "human");
  assert.equal(appended.text, "# team\n/System\n/Logs\n");
  const back = more.vaultRulesForMove("# team\n/System\n/Logs\n", [], folder("Logs"), "human", "human");
  assert.equal(back.text, "# team\n/System\n", "moving back removes the line");
  const against = more.vaultRulesForMove("/System\n", [], folder("System/Templates"), "human", "agent");
  assert.equal(against.text, "/System\n!/System/Templates\n");
});

test("a vault move also drops this device's lines for the path, and adds one only when a device pattern still wins", () => {
  const moved = more.vaultRulesForMove("", ["AGENTS.md", "/Archive"], folder("Archive"), "human", "human");
  assert.equal(moved.text, "", "nothing to add: the folder is Human by default");
  assert.deepEqual(moved.device, ["AGENTS.md"]);
  const overridden = more.vaultRulesForMove("", ["*.png"], file("Board.png"), "human", "human");
  assert.equal(overridden.text, `${more.VAULT_RULES_HEADER}\n!/Board.png\n`);
  assert.deepEqual(overridden.device, ["*.png", "!/Board.png"], "the device's *.png comes after the vault's lines");
  const unchanged = "# team\r\n/System\r\n";
  assert.equal(more.vaultRulesForMove(unchanged, [], folder("System"), "agent", "human").text, unchanged, "the text is returned as it was");
});

test("parsed rules remember the file and line they come from", () => {
  const rules = parseRules(more.sourcedLines("# team\n\n/System\n", ["AGENTS.md", "!/System/Logs"]));
  const match = (item) => {
    const rule = more.ruleMatch(rules, item);
    return rule && `${rule.source}:${rule.line}:${rule.text}`;
  };
  assert.equal(match(folder("System")), "vault:3:/System");
  assert.equal(match(file("Docs/AGENTS.md")), "device:1:AGENTS.md");
  assert.equal(match(folder("System/Logs")), "device:2:!/System/Logs");
  assert.equal(match(folder("Other")), null);
});

test("sharing a device's rules appends them to the vault's and keeps the split the same", () => {
  const items = [folder("System"), folder("Archive"), file("AGENTS.md")];
  assert.equal(more.shareLines("# team\n/System\n", ["AGENTS.md", "/Archive"], items), "# team\n/System\nAGENTS.md\n/Archive\n");
  assert.equal(more.shareLines(null, ["AGENTS.md"], items), "AGENTS.md\n");
  assert.equal(more.shareLines("/System\n", ["/System", "/Archive"], items), "/System\n/Archive\n", "a line the vault has is not repeated");
  assert.equal(more.shareLines("/System\n!/System\n", ["/System"], items), "/System\n!/System\n/System\n", "unless it has to win again");
});
