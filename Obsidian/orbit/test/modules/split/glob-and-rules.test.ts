import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { Classifier } from "../../../src/modules/split/classifier.ts";
import { compileGlob, isRegexPattern, matchGlob } from "../../../src/modules/split/glob.ts";
import { hasHiddenExtension, hiddenVisibility, normalizeExtensions, parseShowList, protectedPath } from "../../../src/modules/split/hidden.ts";
import { takeoverLegacyRules } from "../../../src/modules/split/legacy.ts";
import { dateKey, lineToGlobRule, newestFirst, parseRules, ruleSection, validateGlobRules } from "../../../src/modules/split/rules.ts";

test("non-backtracking glob matcher handles pathological star patterns within budget", { tags: ["split.section-rules"] }, () => {
  const paths = [
    `Projects/${"a".repeat(60)}.md`,
    "Projects/2026/meeting notes/a long title about the plan and the draft of a paper.md",
  ];
  const patterns = [
    "*draft*final*",
    "*a*a*a*a*!",
    "*a*a*a*a*a*!",
    "*a*a*a*a*a*a*!",
    "**/a*/**/b*/**/c*/**/d*.md",
    "/**/*a*/**/*e*/**/*n*/**/*t*x",
  ];
  for (const pat of patterns) {
    const anchored = pat.includes("/");
    const clean = pat.replace(/^\/+/, "");
    const compiled = compileGlob(clean, anchored);
    for (const p of paths) {
      const target = anchored ? p : p.slice(p.lastIndexOf("/") + 1);
      const t0 = performance.now();
      const matched = matchGlob(compiled, target);
      const ms = performance.now() - t0;
      assert.equal(matched, false, `${pat} should not match ${p}`);
      assert.ok(ms < 10, `${pat} on len ${p.length} took ${ms.toFixed(2)} ms (budget < 10 ms)`);
    }
  }
  assert.equal(matchGlob(compileGlob("*draft*final*.md", false), "my-draft-v2-final-copy.md"), true);
  assert.equal(matchGlob(compileGlob("docs/**/plan-*.md", true), "docs/a/b/c/plan-2026.md"), true);
  assert.equal(matchGlob(compileGlob("docs/**/plan-*.md", true), "docs/plan-2026.md"), true);
  assert.equal(matchGlob(compileGlob("项目/*/设计?.md", true), "项目/分栏/设计A.md"), true);
});

test("regex patterns are explicitly rejected everywhere in rules", { tags: ["split.section-rules"] }, () => {
  assert.equal(isRegexPattern("re:/(a+)+$/"), true);
  assert.equal(isRegexPattern("RE: /foo.*/i"), true);
  assert.equal(isRegexPattern("*.md"), false);
  assert.deepEqual(lineToGlobRule("re:/^foo/"), { ok: false, reason: "regex-unsupported" });
  assert.equal(validateGlobRules([{ pattern: "re:/foo/", target: "agent", negated: false, foldersOnly: false }]).ok, false);
  const taken = takeoverLegacyRules("/Agents\nre:/(a+)+$/\n*.log\n");
  assert.deepEqual(taken.skippedRegex, ["re:/(a+)+$/"]);
  assert.deepEqual(taken.patterns.map(r => r.pattern), ["/Agents", "*.log"]);
});

test("differential parity with dev.23 including overruled exact line at takeover", { tags: ["split.section-rules", "split.sections"] }, () => {
  const req = createRequire(import.meta.url);
  const legacyRules = req("../../../../orbit-core/split-explorer/rules.js") as {
    parseRules(lines: string[]): unknown[];
    ruleSection(rules: unknown[], item: { path: string; name: string; folder: boolean }): string | null;
  };

  const ruleText = [
    "# Legacy .split-explorer",
    "/Drafts",
    "!Dra*",
    "/Specs",
    "AGENTS.md",
    "!Guides/AGENTS.md",
    "logs/",
    "**/generated/**",
    "!/Orbit",
  ].join("\n");

  const legacyParsed = legacyRules.parseRules(ruleText.split("\n"));
  const taken = takeoverLegacyRules(ruleText);
  assert.deepEqual(taken.patterns.slice(0, 2).map(r => r.pattern), ["/Drafts", "Dra*"]);

  const classifier = new Classifier({
    sectionProperty: "workspace",
    isStoreRoot: p => {
      const top = p.split("/")[0]?.toLowerCase();
      return top === "orbit" || top === "collaboration";
    },
  });
  classifier.setState({
    vaultPlaces: {},
    devicePlaces: {},
    vaultPatterns: taken.patterns,
    devicePatterns: [],
  });

  const cases: readonly { path: string; folder: boolean }[] = [
    { path: "Drafts", folder: true },
    { path: "Drafts/note.md", folder: false },
    { path: "Specs", folder: true },
    { path: "Specs/spec.md", folder: false },
    { path: "AGENTS.md", folder: false },
    { path: "Guides/AGENTS.md", folder: false },
    { path: "logs", folder: true },
    { path: "logs/run.md", folder: false },
    { path: "a/b/generated/out.md", folder: false },
    { path: "Notes/plain.md", folder: false },
  ];

  for (const item of cases) {
    const legacySection = (() => {
      const parts = item.path.split("/");
      for (let i = parts.length; i >= 1; i -= 1) {
        const sub = parts.slice(0, i).join("/");
        const name = parts[i - 1]!;
        const hit = legacyRules.ruleSection(legacyParsed, { path: sub, name, folder: i < parts.length || item.folder });
        if (hit) return hit;
      }
      return "human";
    })();
    assert.equal(classifier.sectionOf(item.path, item.folder), legacySection, `parity failed for ${item.path}`);
  }

  assert.equal(classifier.sectionOf("Orbit/tasks.jsonl", false), "agent", "store root stays agent even with !/Orbit");
  assert.equal(classifier.sectionOf("Collaboration/log.jsonl", false), "agent", "legacy store root stays agent");
});

test("hidden dot-items, protected paths, extension filtering, and newest-first date sorting", () => {
  assert.equal(protectedPath(".git/config", ".obsidian"), true);
  assert.equal(protectedPath(".obsidian/app.json", ".obsidian"), true);
  assert.equal(protectedPath(".trash/old.md", ".obsidian"), true);
  assert.equal(protectedPath(".split-explorer-history/2026-12.jsonl", ".obsidian"), true);
  assert.equal(protectedPath(".claude/rules.md", ".obsidian"), false);

  const showRules = parseShowList(["/.claude", "!.env"]);
  assert.equal(hiddenVisibility(".claude/CLAUDE.md", showRules, ".obsidian", false).shown, true);
  assert.equal(hiddenVisibility(".env", showRules, ".obsidian", true).shown, false);
  assert.equal(hiddenVisibility(".secret/a.md", showRules, ".obsidian", false).shown, false);
  assert.equal(hiddenVisibility(".secret/a.md", showRules, ".obsidian", true).shown, true);

  const records = { isRoot: (path: string) => ["orbit-ob", "collaboration"].includes(path.split("/")[0]!.toLowerCase()), show: false };
  assert.equal(hiddenVisibility("Orbit-Ob/log/a.jsonl", showRules, ".obsidian", true, records).shown, false);
  assert.equal(hiddenVisibility("Collaboration/log/a.jsonl", showRules, ".obsidian", true, records).shown, false);
  assert.equal(hiddenVisibility("Notes/plan.md", showRules, ".obsidian", true, records).shown, true);
  assert.equal(hiddenVisibility("Orbit-Ob/log/a.jsonl", showRules, ".obsidian", false, { ...records, show: true }).shown, true);
  assert.equal(hiddenVisibility("Orbit-Ob/.env", showRules, ".obsidian", false, { ...records, show: true }).shown, false);

  const exts = new Set(normalizeExtensions([".canvas", "JSON", ".excalidraw.md"]));
  assert.equal(hasHiddenExtension("Board.canvas", exts), true);
  assert.equal(hasHiddenExtension("data.json", exts), true);
  assert.equal(hasHiddenExtension("sketch.excalidraw.md", exts), true);
  assert.equal(hasHiddenExtension("notes.md", exts), false);

  assert.equal(dateKey("2026-12-29 Daily.md"), "20261229");
  assert.equal(dateKey("20261228_log.md"), "20261228");
  assert.equal(dateKey("2026-11 Summary.md"), "20261100");
  assert.equal(dateKey("Notes.md"), null);

  const sorted = newestFirst(
    [
      { name: "2026-12-01.md", folder: false },
      { name: "2026-12-29.md", folder: false },
      { name: "2026-12-15.md", folder: false },
      { name: "README.md", folder: false },
    ],
    x => x.folder,
    x => x.name,
  );
  assert.deepEqual(sorted.map(x => x.name), ["2026-12-29.md", "2026-12-15.md", "2026-12-01.md", "README.md"]);
});

test("Agent log and Agent note kind classification follows Types, tags, kind rules, and parent inheritance", { tags: ["split.logs-and-agent-notes"] }, () => {
  const metas = new Map<string, { frontmatter: Record<string, unknown> | null; tags: string[] }>([
    ["Notes/daily-log.md", { frontmatter: { Types: ["Log"] }, tags: [] }],
    ["Notes/research.md", { frontmatter: { Types: "Research" }, tags: [] }],
    ["Notes/plain-state.md", { frontmatter: { Types: ["State"] }, tags: ["#orbit/log"] }],
    ["Notes/tagged-audit.md", { frontmatter: null, tags: ["#orbit/agent/summary"] }],
  ]);
  const classifier = new Classifier({
    sectionProperty: "workspace",
    isStoreRoot: () => false,
    readNoteMeta: p => metas.get(p) ?? null,
  });
  classifier.setState({
    vaultPlaces: { "LogsFolder": { kind: "record" } },
    devicePlaces: {},
    vaultPatterns: [],
    devicePatterns: [],
  });

  assert.equal(classifier.kindOf("Notes/daily-log.md", false), "record");
  assert.equal(classifier.kindOf("Notes/research.md", false), "audit");
  assert.equal(classifier.kindOf("Notes/plain-state.md", false), null, "Types: State overrides #orbit/log tag");
  assert.equal(classifier.kindOf("Notes/tagged-audit.md", false), "audit");
  assert.equal(classifier.kindOf("LogsFolder/entry.md", false), "record", "inherits kind from parent folder");
  assert.equal(ruleSection(parseRules(["/A", "!/A"]), { path: "A", name: "A", folder: true }), "human");
});

test("6,000 ordered dev.23 rule sets preserve both sections and kinds through inheritance", { tags: ["split.section-rules"] }, () => {
  type Item = { path: string; name: string; folder: boolean };
  const old = createRequire(import.meta.url)("../../../../orbit-core/split-explorer/rules.js");
  let seed = 1153907965;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = (items: string[]) => items[Math.floor(random() * items.length)]!;
  const atoms = ["/Notes", "/Notes/", "Notes", "Notes/", "/Notes/x", "/Notes/x/a.md", "/Notes/*",
    "*.md", "AGENTS.md", "x/", "/Research", "/Research/**", "Logs", "/Notes/x/"];
  const cases = ["Notes", "Notes/a.md", "Notes/x", "Notes/x/a.md", "Notes/x/AGENTS.md",
    "Research", "Research/Logs", "Research/Logs/a.md", "x", "b.pdf"];
  const chain = (path: string, hit: (item: Item) => string | null | undefined, fallback: string | null) => {
    const names = path.split("/");
    for (let n = names.length; n; n--) {
      const value = hit({ path: names.slice(0, n).join("/"), name: names[n - 1]!, folder: n < names.length || !path.includes(".") });
      if (value !== undefined) return value;
    }
    return fallback;
  };
  const c = new Classifier({ sectionProperty: "", isStoreRoot: () => false });
  for (let i = 0; i < 6000; i++) {
    const lines = Array.from({ length: 1 + Math.floor(random() * 4) }, () =>
      (random() < .35 ? pick(["record: ", "audit: "]) : "") + (random() < .4 ? "!" : "") + pick(atoms));
    const taken = takeoverLegacyRules(lines.join("\n"));
    c.setState({ vaultPlaces: {}, devicePlaces: {}, vaultPatterns: taken.patterns, devicePatterns: [] });
    const sections = old.parseRules(lines), kinds = old.parseKindRules(lines);
    for (const path of cases) {
      const why = lines.join(" | ") + " at " + path, folder = !path.includes(".");
      assert.equal(c.sectionOf(path, folder), chain(path, it => old.ruleSection(sections, it) ?? undefined, "human"), why);
      assert.equal(c.kindOf(path, folder), chain(path, it => old.ruleKind(kinds, it), null), why);
    }
  }
});

test("in a team only the winning exact path rule can override an old workspace property", { tags: ["split.section-rules"] }, () => {
  const c = new Classifier({
    sectionProperty: "workspace", isTeam: true, isStoreRoot: () => false,
    readNoteMeta: () => ({ frontmatter: { workspace: "human" }, tags: [] }),
  });
  for (const [text, expected] of [["/Notes/plan.md", "agent"], ["/Notes/plan.md\n*.md", "human"]] as const) {
    c.setState({ vaultPlaces: {}, devicePlaces: {}, vaultPatterns: takeoverLegacyRules(text).patterns, devicePatterns: [] });
    assert.equal(c.sectionOf("Notes/plan.md"), expected);
  }
});

test("a note's Types and tags outrank device kind patterns while a hand-set exception stays first", { tags: ["split.logs-and-agent-notes"] }, () => {
  const c = new Classifier({
    sectionProperty: "", isStoreRoot: () => false,
    readNoteMeta: path => path.endsWith("/a.md") ? { frontmatter: { Types: ["Guide"] }, tags: [] } : { frontmatter: null, tags: ["#orbit/agent"] },
  });
  c.setState({
    vaultPlaces: { "Notes/c.md": { kind: "ordinary" } }, devicePlaces: {}, vaultPatterns: [],
    devicePatterns: takeoverLegacyRules("record: N*s/*.md").patterns,
  });
  assert.equal(c.kindOf("Notes/a.md"), null);
  assert.equal(c.kindOf("Notes/b.md"), "audit");
  assert.equal(c.kindOf("Notes/c.md"), null);
});
