import assert from "node:assert/strict";
import test from "node:test";
import { loadPlugin, vault } from "./load-plugin.mjs";

const { Classifier, propertyValue, toSection } = loadPlugin(["Classifier", "propertyValue", "toSection"]);

// A classifier over a stub vault: `properties` maps note paths to their property value,
// and only files with these extensions are displayable unless `all` is set.
function setup(paths, { rules = [], properties = {}, all = false } = {}) {
  const v = vault(paths);
  const classifier = new Classifier({
    readProperty: (file) => properties[file.path],
    isDisplayable: (file) => all || ["md", "canvas", "base", "png"].includes(file.extension),
  });
  classifier.setRules(rules);
  // What a section lists, without the files Files hides anyway.
  const shown = (section) => {
    const out = [];
    const walk = (folder) => {
      for (const child of folder.children) {
        if (!classifier.shows(child, section) || (!child.children && !classifier.isDisplayable(child))) continue;
        out.push(child.children ? `${child.path}/` : child.path);
        if (child.children) walk(child);
      }
    };
    walk(v.root);
    return out.sort();
  };
  return { v, classifier, shown };
}

const PATHS = [
  "AGENTS.md",
  "Inbox/idea.md",
  "Projects/Orbit/AGENTS.md",
  "Projects/Orbit/Plan.md",
  "Projects/Orbit/Specs/kernel.md",
  "Projects/Orbit/Specs/notes.md",
  "System/run.log",
  "System/Templates/daily.md",
  "Empty/",
];

test("everything is Human by default", () => {
  const { v, classifier } = setup(PATHS);
  assert.equal(classifier.sectionOf(v.get("Inbox/idea.md")), "human");
  assert.equal(classifier.sectionOf(v.get("Empty")), "human");
  assert.equal(classifier.sectionOf(v.root), "human");
});

test("rules, folders and properties decide, the nearest level first", () => {
  const { v, classifier } = setup(PATHS, {
    rules: ["AGENTS.md", "/Projects/Orbit/Specs", "/System", "!/System/Templates"],
    properties: { "Projects/Orbit/Specs/notes.md": "human", "Inbox/idea.md": "Agent" },
  });
  const of = (path) => classifier.sectionOf(v.get(path));
  assert.equal(of("AGENTS.md"), "agent");
  assert.equal(of("Projects/Orbit/AGENTS.md"), "agent");
  assert.equal(of("Projects/Orbit/Plan.md"), "human");
  assert.equal(of("Projects/Orbit/Specs/kernel.md"), "agent", "follows its folder");
  assert.equal(of("Projects/Orbit/Specs/notes.md"), "human", "its own property wins over its folder");
  assert.equal(of("Inbox/idea.md"), "agent", "property values ignore case");
  assert.equal(of("System/run.log"), "agent");
  assert.equal(of("System/Templates/daily.md"), "human", "a deeper rule wins");
});

test("a note's property beats a rule that matches the same note", () => {
  const { v, classifier } = setup(PATHS, { rules: ["AGENTS.md"], properties: { "AGENTS.md": "human" } });
  assert.equal(classifier.sectionOf(v.get("AGENTS.md")), "human");
  assert.equal(classifier.inheritedSection(v.get("AGENTS.md")), "agent", "without the property, the rule applies");
});

test("only notes read the property", () => {
  const { v, classifier } = setup(["board.canvas"], { properties: { "board.canvas": "agent" } });
  assert.equal(classifier.sectionOf(v.get("board.canvas")), "human");
});

test("each section shows its files and the folders that lead to them", () => {
  const { shown } = setup(PATHS, { rules: ["AGENTS.md", "/Projects/Orbit/Specs"] });
  assert.deepEqual(shown("agent"), [
    "AGENTS.md",
    "Projects/",
    "Projects/Orbit/",
    "Projects/Orbit/AGENTS.md",
    "Projects/Orbit/Specs/",
    "Projects/Orbit/Specs/kernel.md",
    "Projects/Orbit/Specs/notes.md",
  ]);
  assert.deepEqual(shown("human"), [
    "Empty/",
    "Inbox/",
    "Inbox/idea.md",
    "Projects/",
    "Projects/Orbit/",
    "Projects/Orbit/Plan.md",
    "System/",
    "System/Templates/",
    "System/Templates/daily.md",
  ]);
});

test("empty folders stay in their own section", () => {
  const { shown } = setup(["Specs/", "Specs/Drafts/", "Notes/a.md"], { rules: ["/Specs"] });
  assert.deepEqual(shown("agent"), ["Specs/", "Specs/Drafts/"]);
  assert.deepEqual(shown("human"), ["Notes/", "Notes/a.md"]);
});

test("a folder that holds only files no list shows is not listed", () => {
  const { shown } = setup(["Logs/run.log"], { rules: ["/Logs"] });
  assert.deepEqual(shown("agent"), []);
  assert.deepEqual(shown("human"), []);
  const all = setup(["Logs/run.log"], { rules: ["/Logs"], all: true });
  assert.deepEqual(all.shown("agent"), ["Logs/", "Logs/run.log"]);
});

test("pending moves win until they are cleared, and caches follow invalidation", () => {
  const properties = {};
  const { v, classifier } = setup(PATHS, { properties });
  const note = v.get("Inbox/idea.md");
  assert.equal(classifier.sectionOf(note), "human");
  classifier.pending.set(note, { section: "agent", expect: "agent" });
  assert.equal(classifier.sectionOf(note), "human", "still cached");
  classifier.invalidate();
  assert.equal(classifier.sectionOf(note), "agent");
  assert.ok(classifier.shows(v.get("Inbox"), "agent"));
  classifier.pending.delete(note);
  properties["Inbox/idea.md"] = "agent";
  classifier.invalidate();
  assert.equal(classifier.sectionOf(note), "agent");
  assert.equal(classifier.properties.get(note), "agent");
});

test("reveals go to Human for folders that show there, otherwise Agent", () => {
  const { v, classifier } = setup(PATHS, { rules: ["/Projects/Orbit/Specs"] });
  assert.equal(classifier.revealSection(v.get("Projects")), "human");
  assert.equal(classifier.revealSection(v.get("Projects/Orbit/Specs")), "agent");
  assert.equal(classifier.revealSection(v.get("Projects/Orbit/Specs/kernel.md")), "agent");
});

test("property values are read without regard to key case and normalised", () => {
  assert.equal(propertyValue({ Workspace: "agent" }, "workspace"), "agent");
  assert.equal(propertyValue({ other: 1 }, "workspace"), undefined);
  assert.equal(propertyValue(undefined, "workspace"), undefined);
  assert.equal(toSection(" HUMAN "), "human");
  assert.equal(toSection(["agent"]), "agent");
  assert.equal(toSection(["agent", "human"]), null);
  assert.equal(toSection("Personal"), null);
  assert.equal(toSection(42), null);
});

test("explanations name what decides an item's section", () => {
  const { v, classifier } = setup(PATHS, {
    rules: [
      { text: "AGENTS.md", source: "device", line: 1 },
      { text: "/System", source: "vault", line: 2 },
      { text: "!/System/Templates", source: "vault", line: 3 },
    ],
    properties: { "Inbox/idea.md": "agent" },
  });
  const explain = (path) => {
    const reason = classifier.explain(v.get(path));
    return [reason.section, reason.by, reason.folder ?? null, reason.rule ? `${reason.rule.source}:${reason.rule.line}` : null, reason.value ?? null];
  };
  assert.deepEqual(explain("Inbox/idea.md"), ["agent", "property", null, null, "agent"]);
  assert.deepEqual(explain("AGENTS.md"), ["agent", "rule", null, "device:1", null]);
  assert.deepEqual(explain("System/run.log"), ["agent", "folder", "System", "vault:2", null]);
  assert.deepEqual(explain("System/Templates/daily.md"), ["human", "folder", "System/Templates", "vault:3", null]);
  assert.deepEqual(explain("Projects/Orbit/Plan.md"), ["human", "default", null, null, null]);
  classifier.pending.set(v.get("Projects/Orbit/Plan.md"), { section: "agent", expect: "agent" });
  classifier.invalidate();
  assert.deepEqual(explain("Projects/Orbit/Plan.md"), ["agent", "pending", null, null, null]);
});

// 待审阅: Identity's review rows (api.reviews.get) and Orbit Board's rule of whom a review waits for.
const { waitingFor, reviewWait, namesReviewers, reviewKey, treeOrder } = loadPlugin(["waitingFor", "reviewWait", "namesReviewers", "reviewKey", "treeOrder"]);

test("a review waits for its reviewers while pending or revised and for its authors while changes are requested", () => {
  const row = (state, extra = {}) => ({ state, reviewers: ["bob", "maint"], authors: ["alice"], round: 1, ...extra });
  assert.equal(waitingFor(row("pending"), "bob"), true);
  assert.equal(waitingFor(row("pending"), "maint"), true, "every reviewer");
  assert.equal(waitingFor(row("pending"), "alice"), false, "not the author");
  assert.equal(waitingFor(row("revised", { round: 2 }), "bob"), true, "a revised page waits for a second round");
  assert.equal(waitingFor(row("changes-requested"), "alice"), true, "requested changes wait for the author");
  assert.equal(waitingFor(row("changes-requested"), "bob"), false, "and not for the reviewer");
  assert.equal(waitingFor(row("changes-requested", { authors: [] }), "bob"), false, "an agent page without authors");
  assert.equal(waitingFor(row("approved"), "bob"), false);
  assert.equal(waitingFor(row("pending"), null), false, "nobody without a login");
  assert.equal(waitingFor(null, "bob"), false);
  assert.equal(waitingFor(row("approved", { waiting: true }), "bob"), true, "a row that says it is taken at its word");
  assert.equal(waitingFor(row("pending", { waiting: false }), "bob"), false);
});

test("a page waits as Identity's review row says, and a path Identity does not review waits for nobody", () => {
  const rows = {
    "A/pending.md": { state: "pending", reviewers: ["bob"], authors: [], round: 1 },
    "A/second.md": { state: "revised", reviewers: ["bob"], authors: [], round: 2 },
    "A/revise.md": { state: "changes-requested", reviewers: ["maint"], authors: ["bob"], round: 3 },
    "A/plain.md": null,
  };
  const reviews = { get: (path) => { if (!(path in rows)) throw new Error("This page is not available for review."); return rows[path]; } };
  assert.deepEqual(reviewWait(reviews, "A/pending.md", "bob"), { state: "pending", round: 1 });
  assert.deepEqual(reviewWait(reviews, "A/second.md", "bob"), { state: "revised", round: 2 });
  assert.deepEqual(reviewWait(reviews, "A/revise.md", "bob"), { state: "changes-requested", round: 3 });
  assert.equal(reviewWait(reviews, "A/revise.md", "maint"), null);
  assert.equal(reviewWait(reviews, "A/plain.md", "bob"), null, "not under review");
  assert.equal(reviewWait(reviews, "Archive/A/pending.md", "bob"), null, "archived or excluded");
});

test("only notes that name reviewers are watched, and only their review fields ask Identity again", () => {
  assert.equal(namesReviewers({ origin: "agent", orbit_reviewers: [] }), true);
  assert.equal(namesReviewers({ origin: "agent", Orbit_Reviewers: ["bob"] }), false, "reviewState reads the exact key");
  assert.equal(namesReviewers(null), false);
  const page = { origin: "agent", status: "review", orbit_reviewers: ["bob"], Author: ["maint"], tags: ["orbit/log"], updated: "2026-11-01" };
  assert.equal(reviewKey({ ...page, tags: [], updated: "2026-11-11" }), reviewKey(page), "tags and dates do not decide a review");
  for (const [key, value] of [["status", undefined], ["orbit_review", "changes-requested"], ["orbit_review_round", 2], ["orbit_reviewers", ["bob", "maint"]], ["Author", ["bob"]], ["orbit_author", "bob"], ["origin", "human"]]) {
    assert.notEqual(reviewKey({ ...page, [key]: value }), reviewKey(page), key);
  }
});

test("a pane's waiting pages are listed in its tree's order", () => {
  const paths = ["产品/b.md", "产品/2026-11-01 记录.md", "产品/子/页面.md", "根.md", "产品/2026-11-02 记录.md", "产品/a 10.md", "产品/a 9.md"];
  assert.deepEqual([...paths].sort((a, b) => treeOrder(a, b, true)),
    ["产品/子/页面.md", "产品/2026-11-02 记录.md", "产品/2026-11-01 记录.md", "产品/a 9.md", "产品/a 10.md", "产品/b.md", "根.md"]);
  assert.deepEqual([...paths].sort((a, b) => treeOrder(a, b, false)).slice(1, 3), ["产品/2026-11-01 记录.md", "产品/2026-11-02 记录.md"]);
});
