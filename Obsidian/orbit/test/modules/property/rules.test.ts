import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { readYaml } from "../../../src/shared/markdown/yaml.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { ownerNames } from "../../../src/modules/property/owner.ts";
import { readVisibleFile } from "../../../src/modules/property/look.ts";
import { emptyChoice, rules } from "../../../src/modules/property/rules.ts";
import { bring, sideOf, stepOf } from "../../../src/modules/property/steps.ts";
import type { Choice, NoteAt, Plan, Scheme } from "../../../src/modules/property/parts.ts";
import { tidyNote } from "../../../src/contracts/property.ts";
import { PropertyDesk } from "./desk.ts";

const note = (...lines: string[]) => `---\n${lines.join("\n")}\n---\n# Title\n\nText.\n`;
const choice = (tags: readonly string[] = [], properties: readonly string[] = []): Choice => ({ tags: new Set(tags), properties: new Set(properties) });
const apply = (text: string, plan: Plan): string => plan.after + text.slice(plan.before.length);
const headLines = (plan: Plan): string[] => plan.after ? plan.after.split(/\r\n?|\n/).slice(1, -2) : [];
const tidy = (text: string, scheme: Scheme = "four", c: Choice = emptyChoice, path = "Notes/Delta.md") => rules.tidy({ path, text, scheme }, c);

test("a file that becomes private during a read yields no snapshot and cannot be read again", { tags: ["property.normalize-all"] }, async () => {
  let allowed = true, reads = 0;
  const source = { async read() { reads++; allowed = false; return "secret"; } };
  const mayRead = () => allowed;
  assert.equal(await readVisibleFile(source, "Sea.md", mayRead), null);
  assert.equal(await readVisibleFile(source, "Sea.base", mayRead), null);
  assert.equal(reads, 1);
});

test("schemes govern what is read and written: none writes nothing, dates keeps only dates, four keeps no people, seven keeps all seven", { tags: ["property.model"] }, () => {
  const sample = {
    added: "2026/10/01",
    updated: "2026-11-10T08:15:00+08:00",
    Author: ["@Ada", "agent"],
    Owner: "Ada",
    Reviewer: ["Ben"],
    Agent: ["claude-code:claude-opus-5-6"],
    Types: ["plan", "research"],
  };
  assert.deepEqual(rules.read({ path: "a.md", scheme: "none" }, sample), {
    path: "a.md", added: null, updated: null, agents: null, types: null, people: null, unclear: [],
  });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "dates" }, sample), {
    path: "a.md", added: "2026-10-01", updated: "2026-11-10", agents: null, types: null, people: null, unclear: [],
  });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "four" }, sample), {
    path: "a.md", added: "2026-10-01", updated: "2026-11-10", agents: ["Claude Code · Opus 5.6"], types: ["Plan", "Research"], people: null, unclear: [],
  });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, sample), {
    path: "a.md", added: "2026-10-01", updated: "2026-11-10", agents: ["Claude Code · Opus 5.6"], types: ["Plan", "Research"],
    people: { authors: ["ada", "agent"], owner: "ada", reviewers: ["ben"] }, unclear: [],
  });

  const src = note("created: 2026-10-01", "Author:", "  - ada");
  const noneTidy = tidy(src, "none");
  assert.equal(noneTidy.after, noneTidy.before);
  assert.deepEqual(noneTidy.changes, []);
  const noneSet = rules.set({ path: "a.md", text: src, scheme: "none" }, { added: "2026-12-29" });
  assert.equal(noneSet.after, noneSet.before);
  const fourSet = rules.set({ path: "a.md", text: note("added: 2026-10-01"), scheme: "four" }, { Author: ["ada"], Owner: "ada", Reviewer: ["ben"], Types: ["Plan"] });
  assert.deepEqual(headLines(fourSet), ["added: 2026-10-01", "Types:", "  - Plan"]);
  const datesSet = rules.set({ path: "a.md", text: note("added: 2026-10-01"), scheme: "dates" }, { updated: "2026-10-02", Agent: ["Codex"], Author: ["ada"] });
  assert.deepEqual(headLines(datesSet), ["added: 2026-10-01", "updated: 2026-10-02"]);
});

test("read resolves legacy ownerNames, distinguishes missing from empty and unclear, and ignores prototype keys", { tags: ["property.model"] }, () => {
  assert.deepEqual(ownerNames, ["Owner", "orbit_owner", "orbit_author"]);
  assert.equal(rules.read({ path: "a.md", scheme: "seven" }, { orbit_owner: "@Ada" }).people?.owner, "ada");
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { orbit_author: "Ada" }).people, { authors: ["ada"], owner: "ada", reviewers: null });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { orbit_author: "agent" }), {
    path: "a.md", added: null, updated: null, agents: null, types: null,
    people: { authors: ["agent"], owner: null, reviewers: null }, unclear: [],
  });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { Author: ["bo"], orbit_author: "ada" }).people, { authors: ["bo"], owner: null, reviewers: null });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { Owner: null, orbit_owner: "ada" }).people, { authors: null, owner: null, reviewers: null });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { Reviewer: [], Author: [], Agent: [], Types: [] }), {
    path: "a.md", added: null, updated: null, agents: [], types: [],
    people: { authors: [], owner: null, reviewers: [] }, unclear: [],
  });
  const bad = rules.read({ path: "a.md", scheme: "seven" }, {
    added: "11/10/2026", updated: "yesterday", Owner: "agent", Author: ["ada", "Alice Chen"], Reviewer: ["ben", "agent"], Agent: [123], Types: ["Poem"],
  });
  assert.deepEqual(bad, {
    path: "a.md", added: null, updated: null, agents: null, types: null,
    people: { authors: null, owner: null, reviewers: null },
    unclear: ["added", "updated", "Agent", "Types", "Author", "Owner", "Reviewer"],
  });
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { orbit_owner: "?" }).unclear, ["orbit_owner"]);
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { orbit_author: "Alice Chen" }).unclear, ["orbit_author"]);
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, { orbit_reviewers: ["ada", "agent"] }).unclear, ["orbit_reviewers"]);
  assert.deepEqual(rules.read({ path: "a.md", scheme: "four" }, { Owner: "?", Author: "?", Reviewer: "?" }).unclear, []);
  assert.deepEqual(rules.read({ path: "a.md", scheme: "seven" }, {}), {
    path: "a.md", added: null, updated: null, agents: null, types: null,
    people: { authors: null, owner: null, reviewers: null }, unclear: [],
  });
});

test("Personal property tidying: aliases, Chinese names, updated fill, keeping own properties and uncertain values, quotes, templates and tags", { tags: ["property.model", "property.tidy-choices"] }, () => {
  const first = tidy(note("version: 2.1", "captured: 2026/12/13"));
  assert.deepEqual(headLines(first), ["added: 2026-12-13", "updated: 2026-12-13", "version: 2.1"]);
  assert.deepEqual(first.changes, [{ what: "renamed", name: "captured", to: "added" }, { what: "filled", name: "updated" }]);
  assert.equal(tidy(apply(note("version: 2.1", "captured: 2026/12/13"), first)).after, first.after);

  const i18n = tidy(note("Tag: Idea", "alias: Short", "创建时间: 2026-01-02 08:30", "更新时间: 2026-02-03T10:00:00Z"));
  assert.deepEqual(headLines(i18n), ["added: 2026-01-02", "updated: 2026-02-03", "aliases:", "  - Short", "tags:", "  - Idea"]);

  const clean = note("added: 2026-12-13", "updated: 2026-12-14", "Agent:", "  - Pi · Opus 5.6", "Types:", "  - Research", "orbit_review: approved", "orbit_reviewed: 2026-12-23");
  assert.equal(tidy(clean).after, tidy(clean).before);
  assert.equal(tidy("# Only text\n").after, "");
  assert.equal(tidy("---\nno properties, a rule\n").after, tidy("---\nno properties, a rule\n").before);

  const own = ["rating: 5 # my own scale", "quote: |", "  two lines", "", "  with a gap", "nested:", "  a: 1"];
  const keptOwn = tidy(note(...own, "updated: 2026-12-14", "added: 2026-12-13"));
  assert.deepEqual(headLines(keptOwn), ["added: 2026-12-13", "updated: 2026-12-14", ...own]);
  assert.deepEqual(keptOwn.own.map(item => item.name), ["rating", "quote", "nested"]);

  const uncertain = tidy(note("added: 11/10/2026", "updated: yesterday", "created: 2026-01-01"));
  assert.equal(uncertain.after, uncertain.before);
  assert.deepEqual(uncertain.kept, ["added", "updated"]);

  const twoDates = tidy(note("created: 2026-01-01", "captured: 2026-02-02"));
  assert.deepEqual(headLines(twoDates), ["added: 2026-01-01", "updated: 2026-01-01", "captured: 2026-02-02"]);

  const notTypeOrAgent = note("type: adr", "agent: Claude Code");
  assert.equal(tidy(notTypeOrAgent).after, tidy(notTypeOrAgent).before);
  assert.deepEqual(tidy(notTypeOrAgent).own.map(item => item.name), ["type", "agent"]);
  assert.deepEqual(headLines(tidy(note("type: meeting", "agent: Pi · Opus 5.6"))), ["Agent:", '  - "Pi · Opus 5.6"', "Types:", "  - Meeting"]);
  assert.deepEqual(headLines(tidy(note("agent: claude:opus-5.5"))), ["Agent:", '  - "claude · opus-5.5"']);

  const quotedOwn = ["added: 2026-12-13", "updated: 2026-12-13", "status: 'review'", "aliases:", "- 'A: b'", "tags:", '    - "one"', "editor-width: 50"];
  assert.equal(tidy(note(...quotedOwn)).after, tidy(note(...quotedOwn)).before);
  assert.deepEqual(headLines(tidy(note("editor-width: 50", "tags: [one]", "aliases: []"))), ["tags:", "  - one", "editor-width: 50"]);

  const emptyModel = note("added: 2026-12-13", "updated: 2026-12-13", "Agent:", "Types: []");
  assert.equal(tidy(emptyModel).after, tidy(emptyModel).before);

  const emptyRename = tidy(note("created:", "tag:", "rating: 5"));
  assert.deepEqual(headLines(emptyRename), ["added:", "rating: 5"]);
  assert.deepEqual(emptyRename.changes, [{ what: "renamed", name: "created", to: "added" }, { what: "removed", name: "tag" }]);

  const removeCustom = tidy(note("version: 1", "endpoint: POST /v1", "status: review"), "four", choice([], ["version", "status"]));
  assert.deepEqual(headLines(removeCustom), ["status: review", "endpoint: POST /v1"]);

  const dateTail = note("created: 2026-12-13 to 2026-12-20", "captured: 2026-12-14 (on the train)");
  assert.equal(tidy(dateTail).after, tidy(dateTail).before);
  const badModified = tidy(note("created: 2026-12-13 9:05 PM", "date modified: Thursday, December 17th 2026"));
  assert.deepEqual(headLines(badModified), ["added: 2026-12-13", "date modified: Thursday, December 17th 2026"]);

  const template = note("tags: <% tp.system.prompt() %>", "created: <% tp.file.creation_date() %>");
  assert.equal(tidy(template).after, tidy(template).before);
  const keepChomp = ["quote: |+", "  one", "", "", "rating: 5"];
  assert.deepEqual(headLines(tidy(note(...keepChomp, "created: 2026-01-01"))), ["added: 2026-01-01", "updated: 2026-01-01", ...keepChomp]);
  assert.deepEqual(headLines(tidy(note("tags: [one, two, '#One', three]", "cssclasses: wide, dark", "sources: [one, one, two]"))), ["tags:", "  - one", "  - two", "  - three", "cssclasses:", "  - wide", "  - dark", "sources:", "  - one", "  - two"]);
});

test("Personal tag tidying: dedupe, narrower tags win, kind tags become Types, removing last tag removes head safely", { tags: ["property.model", "property.tidy-choices"] }, () => {
  assert.deepEqual(headLines(tidy(note("tags: [Idea, '#idea', work, work/orbit]"))), ["tags:", "  - Idea", "  - work/orbit"]);
  assert.deepEqual(headLines(tidy(note("tags: [orbit/log, trip]"))), ["Types:", "  - Log", "tags:", "  - trip"]);
  assert.deepEqual(headLines(tidy(note("Types: [Changelog]", "tags: [orbit/log/2026, orbit/agent]"))), ["Types:", "  - Changelog", "  - Research"]);
  assert.deepEqual(tidy(note("tags: [orbit/log]")).changes, [{ what: "renamed", name: "#orbit/log", to: "Types" }]);
  assert.equal(tidy(note("Types: Poem", "tags:", "  - orbit/log")).after, tidy(note("Types: Poem", "tags:", "  - orbit/log")).before);

  const tagged = note("tags:", "  - harness", "  - codex");
  assert.deepEqual(headLines(tidy(tagged, "four", choice(["codex"]))), ["tags:", "  - harness"]);
  const cleared = tidy(tagged, "four", choice(["codex", "harness"]));
  assert.equal(apply(tagged, cleared), "# Title\n\nText.\n");

  const ruleBody = "---\ntags: [x]\n---\n---\nnot: a property\n---\n";
  assert.equal(apply(ruleBody, tidy(ruleBody, "four", choice(["x"]))), "---\n---\n---\nnot: a property\n---\n");
});

test("Team golden cases match, with every intentional unified difference named", { tags: ["property.model"] }, () => {
  const goldenPath = resolve(import.meta.dirname, "../../../../orbit-identity/test/properties-golden.json");
  const { cases } = JSON.parse(readFileSync(goldenPath, "utf8")) as {
    cases: readonly {
      name: string;
      options: { section?: string; location?: string };
      input: string;
      output: string;
      report: { changed: boolean; kind: string | null; missing: string[]; kept: string[]; refused: string };
    }[];
  };
  assert.ok(cases.length >= 20);

  const expectedDifferences = new Map<string, (plan: Plan, result: string) => void>([
    ["Obsidian's writer: a canonical Human page stays as it is", (plan, out) => {
      assert.equal(out, "---\nadded: 2026-11-01\nupdated: 2026-11-10\nAuthor:\n  - alice\n  - bob\nOwner: alice\nTypes:\n  - Log\n---\n\nBody text.\n");
      assert.deepEqual(plan.missing, ["Agent", "Reviewer"]);
    }],
    ["Flow lists, quoted logins and quoted dates become the canonical block form", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-10-01\nupdated: 2026-11-09\nAuthor:\n  - octocat03\n  - hubot\nOwner: hubot\n---\n\nBody\n");
    }],
    ["status approved goes; people tags go", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-10-01\nupdated: 2026-10-02\nAuthor: []\nTypes:\n  - Log\n---\n");
    }],
    ["A workspace value equal to the location's section goes; another one stays", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-10-01\nupdated: 2026-10-02\nAuthor: []\nworkspace: human\n---\n");
    }],
    ["tags as a text split on commas and spaces and lose a leading #", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-11-01\nupdated: 2026-11-10\nAuthor: []\nTypes:\n  - Log\naliases:\n  - Plan B\ntags:\n  - research\n  - draft\n---\n");
    }],
    ["Empty or null optional keys go; a null Author is the empty list", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-11-01\nupdated: 2026-11-10\nAuthor:\n---\n");
    }],
    ["An agent page: Agent from a text, numbers from texts", (_plan, out) => {
      assert.equal(out, '---\nadded: 2026-11-10\nupdated: 2026-11-10\nAuthor: []\nAgent:\n  - "claude · opus-5.5"\nReviewer:\n  - alice\n  - bob\norigin: agent\nstatus: review\norbit_review: pending\norbit_review_round: 2\n---\n> [!danger] Agent 撰写 · 待 alice、bob 审阅\n');
    }],
    ["A member board page never carries origin", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor: []\nOwner: alice\norbit_kind: personal-board\norbit_member: alice\norbit_folder_token: 5f0c2a1e-8b7d-4c3a-9e21-0d4f6b8a7c55\n---\n");
    }],
    ["A byte order mark goes", (_plan, out) => {
      assert.equal(out, "\ufeff---\nadded: 2026-11-10\nupdated: 2026-11-10\n---\nBody");
    }],
    ["Blank lines between keys go; blank lines inside a value stay", (plan, out) => {
      assert.equal(plan.after, plan.before);
      assert.equal(out, "---\nadded: 2026-11-01\n\nupdated: 2026-11-10\nAuthor: []\nsummary: |\n  first\n\n  second\n\n---\nBody");
    }],
    ["A comment on a standard key: refused", (plan, out) => {
      assert.equal(plan.refused, null);
      assert.equal(out, "---\nadded: 2026-11-01 # first draft\nupdated: 2026-11-10\n---\n");
    }],
    ["A comment line: refused", (plan, out) => {
      assert.equal(plan.refused, null);
      assert.equal(out, "---\n# properties\nadded: 2026-11-01\nupdated: 2026-11-01\n---\n");
    }],
    ["A value that starts with a double quote and holds no single quote is single-quoted", (_plan, out) => {
      assert.equal(out, "---\nadded: 2026-11-01\nupdated: 2026-11-10\nAuthor: []\norbit_decision: \"\\\"Go\\\" now\"\n---\n");
    }],
    ["A one-line flow mapping as the whole block: refused", (plan, out) => {
      assert.equal(out, "---\n{\"a\": 1}\n---\nBody\n");
      assert.equal(plan.after, plan.before);
      assert.equal(rules.set({ path: "Notes/Page.md", text: out, scheme: "seven" }, { updated: "2026-11-10" }).refused, "unclear");
    }],
    ["An anchor before a key: refused", (plan, out) => {
      assert.equal(out, "---\n&base added: 2026-11-01\nupdated: 2026-11-10\n---\n");
      assert.equal(plan.after, plan.before);
      assert.equal(rules.set({ path: "Notes/Page.md", text: out, scheme: "seven" }, { added: "2026-11-02" }).refused, "unclear");
    }],
    ["orbit_related and orbit_published rank last among the standard keys, after editor-width; a scalar orbit_related becomes one item", (_plan, out) => {
      assert.equal(out, '---\nadded: 2026-11-01\nupdated: 2026-11-10\nAuthor: []\norbit_kind: document-task\neditor-width: 40\norbit_related:\n  - "3f2a9c1e-0b7d-4e5a-9c21-7d4f6b8a7c55"\norbit_published: https://github.com/example/docs/pull/1\nsource: interview\n---\nBody\n');
    }],
    ["orbit_related is a block list; an empty orbit_published goes", (_plan, out) => {
      assert.equal(out, '---\nadded: 2026-11-01\nupdated: 2026-11-10\nAuthor: []\norbit_related:\n  - "3f2a9c1e-0b7d-4e5a-9c21-7d4f6b8a7c55"\n  - "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d"\n---\n');
    }],
  ]);

  for (const item of cases) {
    const scheme: Scheme = item.options.section === "agent" ? "dates" : "seven";
    const plan = rules.tidy({ path: "Notes/Page.md", text: item.input, scheme }, emptyChoice);
    const out = apply(item.input, plan);
    assert.ok(tidyNote.output.check({ path: "Notes/Page.md", changes: plan.changes, kept: plan.kept, missing: plan.missing, refused: plan.refused === "drawing" ? null : plan.refused }).ok, item.name);
    const special = expectedDifferences.get(item.name);
    if (special) {
      special(plan, out);
    } else if (item.report.refused) {
      assert.equal(out, item.input, item.name);
      if (item.report.refused === "duplicate") assert.equal(plan.refused, "duplicate", item.name);
      else if (item.report.refused === "drawing") assert.equal(plan.refused, "drawing", item.name);
      else assert.ok(plan.refused === "unreadable" || plan.refused === "unclear", `${item.name}: got ${plan.refused}`);
    } else {
      assert.equal(out, item.output, item.name);
      assert.deepEqual(plan.kept, item.report.kept, item.name);
      assert.deepEqual(plan.missing, item.report.missing, item.name);
    }
    if (!plan.refused) {
      const again = rules.tidy({ path: "Notes/Page.md", text: out, scheme }, emptyChoice);
      assert.equal(again.after, again.before, `${item.name}: idempotent`);
      assert.deepEqual(again.changes, [], `${item.name}: no changes second time`);
    }
  }

  const media = "---\naliases: Plan B\ncssclasses: wide, dark\ntags: [One, '#one', Two]\nsources: [A, A, B]\n---\nBody\n";
  assert.equal(apply(media, rules.tidy({ path: "Notes/Page.md", text: media, scheme: "seven" }, emptyChoice)), "---\naliases:\n  - Plan B\ntags:\n  - One\n  - Two\ncssclasses:\n  - wide\n  - dark\nsources:\n  - A\n  - B\n---\nBody\n");
});

test("Team legacy people migration: orbit_author migrates to Author and Owner, invalid legacy people keys stay in kept, never guesses missing people", { tags: ["property.model"] }, () => {
  const legacyAuthor = tidy(note("added: 2026-10-01", "updated: 2026-10-01", 'orbit_author: "@Ada"'), "seven");
  assert.deepEqual(headLines(legacyAuthor), ["added: 2026-10-01", "updated: 2026-10-01", "Author:", "  - ada", "Owner: ada"]);
  assert.deepEqual(legacyAuthor.missing, ["Agent", "Reviewer", "Types"]);

  const agentOrigin = tidy(note("added: 2026-10-01", "updated: 2026-10-01", "orbit_author: agent"), "seven");
  assert.deepEqual(headLines(agentOrigin), ["added: 2026-10-01", "updated: 2026-10-01", "Author:", "  - agent"]);
  assert.deepEqual(agentOrigin.missing, ["Owner", "Agent", "Reviewer", "Types"]);

  const noGuess = tidy(note("added: 2026-10-01", "updated: 2026-10-01", "Author:", "  - ada"), "seven");
  assert.equal(noGuess.after, noGuess.before);
  assert.deepEqual(noGuess.missing, ["Owner", "Agent", "Reviewer", "Types"]);

  const badLegacy = tidy(note("added: 2026-10-01", "updated: 2026-10-01", "orbit_reviewers: [ada, agent]", "orbit_owner: agent"), "seven");
  assert.equal(badLegacy.after, badLegacy.before);
  assert.deepEqual(badLegacy.kept, ["orbit_owner", "orbit_reviewers"]);

  const boardByPath = tidy(note("added: 2026-10-01", "updated: 2026-10-01", "origin: agent"), "seven", emptyChoice, "Team/Ada (@ada)/个人看板.md");
  assert.deepEqual(headLines(boardByPath), ["added: 2026-10-01", "updated: 2026-10-01"]);

  const drawingByPath = tidy(note("created: 2026-10-01"), "four", emptyChoice, "Drawings/Arch.excalidraw.md");
  assert.equal(drawingByPath.refused, "drawing");
  assert.equal(drawingByPath.after, drawingByPath.before);
});

test("safe-edit set changes only the named properties, keeps comments, quotes, BOM, CRLF and body byte-for-byte, and refuses broken YAML", { tags: ["property.safe-edit"] }, () => {
  const src = "\uFEFF---\r\n# header\r\nadded: '2026-10-01' # keep\r\nrating: 5 # stars\r\nnested:\r\n  a: 1\r\n---  \r\n\r\n  Body\tand\r\nmore\n";
  const edited = rules.set({ path: "Notes/Delta.md", text: src, scheme: "seven" }, { updated: "2026-12-29", Author: ["Ada", "agent"] });
  assert.equal(edited.refused, null);
  const out = apply(src, edited);
  assert.equal(out, "\uFEFF---\r\n# header\r\nadded: '2026-10-01' # keep\r\nupdated: 2026-12-29\r\nAuthor:\r\n  - ada\r\n  - agent\r\nrating: 5 # stars\r\nnested:\r\n  a: 1\r\n---  \r\n\r\n  Body\tand\r\nmore\n");
  assert.deepEqual(edited.changes, [{ what: "set", name: "updated" }, { what: "set", name: "Author" }]);

  const fresh = "\uFEFF# New note\r\nBody\r\n";
  const created = rules.set({ path: "Notes/New.md", text: fresh, scheme: "four" }, { added: "2026-12-29", updated: "2026-12-29" });
  assert.equal(created.before, "\uFEFF");
  assert.equal(apply(fresh, created), "\uFEFF---\r\nadded: 2026-12-29\r\nupdated: 2026-12-29\r\n---\r\n# New note\r\nBody\r\n");

  const dup = rules.set({ path: "a.md", text: "---\nadded: 2026-10-01\nadded: 2026-10-02\n---\nBody\n", scheme: "four" }, { updated: "2026-12-29" });
  assert.equal(dup.refused, "duplicate");
  assert.equal(dup.after, dup.before);

  const badYaml = rules.set({ path: "a.md", text: "---\ntitle: Plan: 2\n---\nBody\n", scheme: "four" }, { updated: "2026-12-29" });
  assert.equal(badYaml.refused, "unreadable");
  assert.equal(badYaml.after, badYaml.before);

  const badDrawing = rules.set({ path: "a.excalidraw.md", text: "Body\n", scheme: "four" }, { updated: "2026-12-29" });
  assert.equal(badDrawing.refused, "drawing");
  assert.equal(badDrawing.after, badDrawing.before);

  const badOwner = rules.set({ path: "a.md", text: note("added: 2026-10-01"), scheme: "seven" }, { Owner: "agent" });
  assert.equal(badOwner.refused, "unclear");
  assert.equal(badOwner.after, badOwner.before);

  assert.equal(rules.isSaid("首包", { path: "Learning/pi 首包解剖.md", types: [], agents: [] }), true);
  assert.equal(rules.isSaid("书", { path: "图书馆.md", types: [], agents: [] }), false);
});

test("CRLF, BOM and body bytes stay exact, and steps.ts round-trips tidy and undo through real docmodel", { tags: ["property.model", "property.safe-edit"] }, async () => {
  const crlf = "\uFEFF---\r\ncreated: 2026-01-01\r\n---  \r\n\r\n  Text\tand\r\nmore\n";
  const plan = tidy(crlf, "four");
  const out = apply(crlf, plan);
  assert.equal(out, "\uFEFF---\r\nadded: 2026-01-01\r\nupdated: 2026-01-01\r\n---  \r\n\r\n  Text\tand\r\nmore\n");
  const step = stepOf("Notes/Crlf.md", crlf, plan);
  assert.equal(sideOf(step, crlf), "before");
  assert.equal(sideOf(step, out), "after");

  const desk = new PropertyDesk((context, notes) => ({
    tidyNote: {
      async run(input, turn) {
        const door = await notes;
        const { text } = await door.read({ file: input.path }, turn);
        const planned = rules.tidy({ path: input.path, text, scheme: "four" }, emptyChoice);
        const s = stepOf(input.path, text, planned);
        await bring(context, door, s, "after", { operation: tidyNote, input, turn });
        return { path: input.path, changes: [...planned.changes], kept: [...planned.kept], missing: [...planned.missing], refused: null };
      },
    },
  }));
  const src = "---\ncreated: 2026-12-28\ntags: [orbit/log, work, work/orbit]\n---\n# Body\n";
  await desk.start({ "Notes/Live.md": src });
  const { out: answer } = await desk.world.finish(desk.orbit.me.call(tidyNote, { path: "Notes/Live.md" }));
  assert.equal(desk.text("Notes/Live.md"), "---\nadded: 2026-12-28\nupdated: 2026-12-28\nTypes:\n  - Log\ntags:\n  - work/orbit\n---\n# Body\n");
  assert.ok(answer.changes.some(c => c.what === "renamed" && c.to === "added"));
  assert.ok(answer.changes.some(c => c.what === "filled" && c.name === "updated"));
  assert.ok(answer.changes.some(c => c.what === "renamed" && c.to === "Types"));
  await desk.close();
});

test("randomized notes preserve body bytes, valid YAML, idempotence and step round-trips across schemes", { tags: ["property.model", "property.safe-edit"] }, () => {
  let seed = 0x5eed1234;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000; };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const keys = ["added", "updated", "created", "captured", "创建时间", "更新时间", "Author", "Owner", "orbit_owner", "orbit_author", "Reviewer", "orbit_reviewers", "Agent", "agent", "Types", "type", "tags", "tag", "aliases", "alias", "cssclasses", "status", "rating", "title", "orbit_review"];
  const vals = ["", "2026-12-13", "2026/12/13", "'2026-12-13'", "2026-12-13 9:05 PM", "11/10/2026", "ada", "@Bo", "agent", "Alice Chen", "[ada, bo]", "[Idea, '#idea', work, work/orbit]", "[orbit/log, trip]", "Pi · Opus 5.6", "Claude Code", "meeting", "adr", "wide, dark", '"a, b"', "5", "<% tp.date.now() %>", "null"];
  const schemes: readonly Scheme[] = ["dates", "four", "seven"];
  let changedCount = 0;

  for (let trial = 0; trial < 400; trial++) {
    const eol = pick(["\n", "\n", "\r\n"]);
    const bom = pick(["", "", "\uFEFF"]);
    const used = new Set<string>();
    const lines: string[] = [];
    const n = Math.floor(next() * 7);
    for (let i = 0; i < n; i++) {
      const k = pick(keys);
      if (used.has(k)) continue;
      used.add(k);
      lines.push(`${k}: ${pick(vals)}`);
    }
    const body = pick(["", `# Heading${eol}Body${eol}`, `---${eol}not: prop${eol}---${eol}`]);
    const text = `${bom}---${eol}${lines.map(l => l + eol).join("")}---${eol}${body}`;
    const scheme = pick(schemes);
    const noteAt: NoteAt = { path: "Notes/Rand.md", text, scheme };
    const plan = rules.tidy(noteAt, emptyChoice);
    assert.ok(text.startsWith(plan.before), "before is exact prefix");
    const afterText = apply(text, plan);
    assert.equal(afterText.slice(plan.after.length), text.slice(plan.before.length), "body byte-for-byte identical");
    if (plan.refused) {
      assert.equal(afterText, text);
      continue;
    }
    if (plan.after !== plan.before) {
      changedCount++;
      assert.ok(plan.changes.length > 0, "changed note reports changes");
      const again = rules.tidy({ ...noteAt, text: afterText }, emptyChoice);
      assert.equal(again.refused, null, "output is readable");
      assert.equal(again.after, again.before, "second pass changes nothing");
      const step = stepOf(noteAt.path, text, plan);
      assert.equal(sideOf(step, text), "before");
      assert.equal(sideOf(step, afterText), "after");
      const span = parse(afterText).properties;
      if (span) {
        const raw = afterText.slice(span.body.from, span.body.to);
        const yaml = raw.endsWith(eol) ? raw.slice(0, -eol.length) : raw;
        assert.equal(readYaml(yaml).ok, true, "resulting head parses cleanly");
      }
    }
  }
  assert.ok(changedCount > 100, `expected >100 changed random trials, got ${changedCount}`);
});
