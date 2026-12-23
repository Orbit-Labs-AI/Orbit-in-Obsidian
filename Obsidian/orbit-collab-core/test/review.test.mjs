import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const testDir = path.dirname(fileURLToPath(import.meta.url));
const { loadLocal } = require("./load.cjs");
const props = require("../properties");

class TFile {
  constructor(filePath) { this.path = filePath; this.name = filePath.split("/").at(-1); this.extension = this.name.split(".").at(-1); this.stat = { mtime: 1 }; }
}
const { ReviewService } = loadLocal(path.join(testDir, "../review.js"), { TFile, parseYaml: () => ({}) });

const AGENT_PAGE = "---\norigin: agent\nstatus: review\nAuthor: [alice]\norbit_review: changes-requested\norbit_reviewers: [bob]\norbit_review_round: 1\n---\n\nBody\n";
const PLAIN_NOTE = "---\nstatus: draft\n---\n\nText\n";

function vaultFixture(files, { notes = 0 } = {}) {
  const texts = new Map(Object.entries(files)), objects = new Map(), cached = new Map(), handlers = { changed: [], delete: [] }, reviewsChanged = [];
  for (let index = 0; index < notes; index++) texts.set(`Notes/note-${index}.md`, PLAIN_NOTE);
  for (const [filePath, text] of texts) { objects.set(filePath, new TFile(filePath)); cached.set(filePath, props.parse(text).frontmatter); }
  const counts = { fileCache: 0, markdownFiles: 0 };
  let service = null, complete = false;
  const app = {
    vault: {
      getAbstractFileByPath: filePath => objects.get(filePath) || null,
      getMarkdownFiles: () => { counts.markdownFiles++; return [...objects.values()]; },
      read: async file => texts.get(file.path),
      process: async (file, change) => { const next = change(texts.get(file.path)); texts.set(file.path, next); return next; },
      on: (name, handler) => { handlers[name]?.push(handler); return { name, handler }; },
      adapter: {},
    },
    metadataCache: {
      isCacheClean: () => complete,
      getFileCache: file => { counts.fileCache++; return cached.has(file.path) ? { frontmatter: cached.get(file.path) } : null; },
      on: (name, handler) => { handlers[name]?.push(handler); return { name, handler }; },
    },
    workspace: { getLeavesOfType: () => [], trigger: name => { if (name === "orbit-reviews:changed" && objects.has("Agent/p.md")) reviewsChanged.push(service.get("Agent/p.md")); } },
  };
  let actor = "alice";
  const plugin = {
    app, getActor: () => actor, validateNotePath: filePath => filePath, extension: {}, registerEvent() {},
    api: { get: () => null, mutate: async (kind, id, patch) => ({ id, kind, heads: ["h"], values: { owner: actor, ...patch }, history: [], conflicts: {} }) },
  };
  service = new ReviewService(plugin);
  const reindex = (filePath, data = texts.get(filePath)) => {
    cached.set(filePath, props.parse(data).frontmatter);
    for (const handler of handlers.changed) handler(objects.get(filePath), data, { frontmatter: cached.get(filePath) });
  };
  const create = (filePath, text) => { texts.set(filePath, text); objects.set(filePath, new TFile(filePath)); reindex(filePath, text); };
  const remove = filePath => { const file = objects.get(filePath); objects.delete(filePath); texts.delete(filePath); cached.delete(filePath); for (const handler of handlers.delete) handler(file); };
  return { app, plugin, service, texts, counts, reviewsChanged, reindex, create, remove, indexed: isComplete => { complete = isComplete; }, as: login => { actor = login; } };
}

test("right after a review step every reader sees its new state, round and waiting, while Obsidian's index still holds the old front matter", async () => {
  const f = vaultFixture({ "Agent/p.md": AGENT_PAGE });
  const before = f.service.get("Agent/p.md");
  assert.deepEqual([before.state, before.round, before.waiting], ["changes-requested", 1, true]);
  const reply = await f.service.transition("Agent/p.md", "revised", { expected: "changes-requested" });
  assert.deepEqual([reply.state, reply.round, reply.waiting], ["revised", 2, false]);
  assert.deepEqual(f.reviewsChanged.map(row => [row.state, row.round, row.waiting]), [["revised", 2, false]]);
  const row = f.service.get("Agent/p.md");
  assert.deepEqual([row.state, row.round, row.waiting], ["revised", 2, false]);
  const listed = f.service.list().find(item => item.path === "Agent/p.md");
  assert.deepEqual([listed.state, listed.round, listed.waiting], ["revised", 2, false]);
});

test("the service reads Obsidian's index again once it holds the written text, and keeps the written state while the index still reports the text before the step", async () => {
  const f = vaultFixture({ "Agent/p.md": AGENT_PAGE });
  await f.service.transition("Agent/p.md", "revised", { expected: "changes-requested" });
  f.reindex("Agent/p.md", AGENT_PAGE);
  assert.equal(f.service.get("Agent/p.md").state, "revised");
  f.reindex("Agent/p.md");
  assert.equal(f.service.get("Agent/p.md").state, "revised");
  const approvedByHand = f.texts.get("Agent/p.md").replace("orbit_review: revised", "orbit_review: approved").replace("status: review\n", "");
  f.texts.set("Agent/p.md", approvedByHand);
  f.reindex("Agent/p.md");
  assert.equal(f.service.get("Agent/p.md").state, "approved");
});

test("once Obsidian's index is complete, listing the pages under review reads every note once, then only the pages under review, and follows pages that become or stop being reviews", () => {
  const f = vaultFixture({ "Agent/p.md": AGENT_PAGE, "Agent/q.md": AGENT_PAGE }, { notes: 200 });
  assert.deepEqual(f.service.list().map(row => row.path), ["Agent/p.md", "Agent/q.md"]);
  assert.equal(f.service.list().length, 2);
  assert.equal(f.counts.markdownFiles, 2);
  f.indexed(true);
  assert.equal(f.service.list().length, 2);
  const first = { ...f.counts };
  assert.equal(first.markdownFiles, 3);
  assert.equal(f.service.list().length, 2);
  f.indexed(false);
  assert.equal(f.service.list().length, 2);
  assert.equal(f.counts.markdownFiles, 3);
  assert.ok(f.counts.fileCache - first.fileCache <= 4, `${f.counts.fileCache - first.fileCache} index reads`);
  f.create("Agent/r.md", AGENT_PAGE);
  f.remove("Agent/q.md");
  f.texts.set("Agent/p.md", PLAIN_NOTE);
  f.reindex("Agent/p.md");
  assert.deepEqual(f.service.list().map(row => row.path), ["Agent/r.md"]);
  assert.equal(f.counts.markdownFiles, 3);
});

test("without Obsidian's events the service keeps reading the index on every call and holds no written state", async () => {
  const f = vaultFixture({ "Agent/p.md": AGENT_PAGE });
  delete f.plugin.registerEvent;
  await f.service.transition("Agent/p.md", "revised", { expected: "changes-requested" });
  f.service.list(); f.service.list();
  assert.equal(f.counts.markdownFiles, 2);
  assert.equal(f.service.get("Agent/p.md").state, "changes-requested");
});

test("review steps on one page run one after another, and a settled page leaves nothing queued", async () => {
  const f = vaultFixture({ "Agent/p.md": AGENT_PAGE });
  const first = f.service.transition("Agent/p.md", "revised", { expected: "changes-requested" });
  const second = f.service.transition("Agent/p.md", "revised", { expected: "changes-requested" });
  assert.equal((await first).state, "revised");
  await assert.rejects(second, /review changed/);
  assert.equal(f.service.queues.size, 0);
  await f.service.ensureDecision("Agent/p.md");
  assert.equal(f.service.queues.size, 0);
});

test("legacy review pages outside Agent/ update legacy front matter and banner through changes-requested, revised, and approved", async () => {
  const notePath = "市场与增长/审阅测试/两轮审阅.md";
  const initial = [
    "---", "added: 2026-11-11", "updated: 2026-11-11", "Author: [alice]", "Agent:",
    "  - e2e:synthetic", "origin: agent", "status: review", "orbit_reviewers: [bob]",
    "---", "", "> [!danger] Agent 撰写 · 合成的审阅页面", "", "Body", "",
  ].join("\n");
  const f = vaultFixture({ [notePath]: initial });
  f.as("bob");
  const reqChanges = await f.service.transition(notePath, "changes-requested", { expected: "pending" });
  assert.equal(reqChanges.state, "changes-requested");
  assert.ok(reqChanges.decisionId);
  assert.match(f.texts.get(notePath), /^orbit_review: changes-requested$/m);
  f.as("alice");
  const revised = await f.service.transition(notePath, "revised", { expected: "changes-requested" });
  assert.equal(revised.state, "revised");
  assert.equal(revised.round, 2);
  f.as("bob");
  const approved = await f.service.transition(notePath, "approved", { expected: "revised" });
  assert.equal(approved.state, "approved");
  assert.match(f.texts.get(notePath), /^orbit_review: approved$/m);
  assert.doesNotMatch(f.texts.get(notePath), /^status: review$/m);
  assert.ok(f.texts.get(notePath).includes("> [!danger] Agent 撰写 · bob 已审阅通过"));
});
