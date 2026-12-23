import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createRegistry, builtInProviders, graphOf, validProvider, plan, scan } = require("../reference-providers.js");

const UUID = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const TASKS = "Team/alice/Tasks.md";

function context({ files = [], native = [], journal = {}, reviews = [], links = [], moved = {}, statuses = {}, homes = {}, editable = () => true } = {}) {
  const exists = new Set(files.map(file => file.path || file));
  return {
    actor: "alice", admin: false,
    files: files.map(file => typeof file === "string" ? { path: file } : file),
    native, journal, reviews, links, boards: [], anchors: [],
    exists: path => exists.has(path), archived: path => path.startsWith("Archive/"),
    resolve: path => moved[path] || path,
    status: path => statuses[path] || (exists.has(path) ? { state: "live" } : { state: "unknown" }),
    tombstone: () => null, canEdit: editable,
    personalTaskPath: path => path === TASKS, taskNotePath: () => false,
    decisionHomes: id => homes[id] || [],
  };
}
const nativeTask = (id, extra = {}) => ({ id, kind: "task", nativeKind: "task", assignees: ["alice"], parentId: "", values: { title: id, status: "todo", owner: "alice", note: TASKS, links: [], ...extra }, source: { path: TASKS } });

describe("reference providers", () => {
  it("declare how every built-in kind follows a rename, an archive, a restore and a delete", () => {
    const registry = createRegistry(builtInProviders());
    assert.deepEqual(registry.kinds(), ["task", "mention", "decision", "review", "comment", "ballot", "reaction", "position", "anchor", "todo", "reminder", "packed"]);
    for (const declaration of registry.declarations()) for (const key of ["rename", "archive", "restore", "delete"]) assert.ok(declaration.follows[key], declaration.kind + " " + key);
    assert.throws(() => registry.register({ ...builtInProviders()[0] }), /exists already/);
    assert.throws(() => validProvider({ kind: "x", category: "tasks", written: "person", follows: {}, list: () => [] }), /follows a rename/);
  });

  it("let a task in a member task document point to its linked notes, following moves", () => {
    const ctx = context({ files: [TASKS, "Notes/B.md", "Notes/C.md"], native: [nativeTask(UUID(1), { links: ["Notes/A.md", "Notes/C.md"] })], moved: { "Notes/A.md": "Notes/B.md" } });
    const graph = graphOf(ctx, createRegistry(builtInProviders()));
    const node = graph.nodes.get("task:" + UUID(1));
    assert.deepEqual(node.refs, ["Notes/B.md", "Notes/C.md"]);
    assert.deepEqual([node.home.path, node.home.subject], [TASKS, false]);
    const result = plan(graph, { paths: ["Notes/B.md"] });
    assert.equal(result.shared[0].after, 1);
  });

  it("ask where a task's page went only for the paths that the workspace could not follow", () => {
    const [A, B, C, D, E, TWIN] = ["A", "B", "C", "D", "E", "Twin"].map(name => "Notes/" + name + ".md"), asked = [];
    const task = { ...nativeTask(UUID(1), { links: [B, C, D], note: E }), movedLinks: { [B]: [A], [C]: [C, A] }, movedNote: A };
    const ctx = { ...context({ files: [TASKS, A, B, C, D, E, TWIN], native: [task] }), places: path => { asked.push(path); return [path, TWIN]; } };
    const refsOf = native => graphOf({ ...ctx, native: [native] }, createRegistry(builtInProviders())).nodes.get("task:" + UUID(1)).refs;
    assert.deepEqual([refsOf(task), asked.splice(0)], [[B, C, TWIN, D, E], [C, D]]);
    assert.deepEqual([refsOf({ ...task, movedLinks: undefined, movedNote: undefined, values: { ...task.values, links: [B] } }), asked], [[B, TWIN, E], [B, E]], "unclear paths stay unclear");
  });

  it("never let an old Board copy replace a journal task or add a stale link to an archive plan", () => {
    const old = "Notes/Old.md", current = "Notes/Current.md", id = UUID(1);
    const ctx = context({ files: [old, current], journal: { task: [{ id, values: { title: "Current", links: [current] } }] } });
    ctx.tasksDb = [{ id, title: "Copy", links: [old] }, { id: UUID(2), title: "Gone", links: [old] }];
    const graph = graphOf(ctx, createRegistry(builtInProviders()));
    assert.deepEqual(graph.nodes.get("task:" + id).refs, [current]);
    assert.equal(graph.nodes.has("task:" + UUID(2)), false);
  });

  it("chain a parent to its subtasks and a task to its decision", () => {
    const parent = nativeTask(UUID(1)), child = { ...nativeTask(UUID(2), { links: ["Notes/A.md"], decisionId: UUID(9) }), parentId: UUID(1) };
    const ctx = context({ files: [TASKS, "Notes/A.md"], native: [parent, child], journal: { decision: [{ id: UUID(9), values: { title: "D", options: [], owner: "bob", taskId: UUID(2), links: [] }, heads: [] }] } });
    const graph = graphOf(ctx, createRegistry(builtInProviders()));
    assert.deepEqual(graph.nodes.get("task:" + UUID(1)).chain, ["task:" + UUID(2)]);
    const result = plan(graph, { paths: ["Notes/A.md"] });
    assert.deepEqual(result.items.filter(item => !item.of).map(item => item.key).sort(), ["decision:" + UUID(9), "task:" + UUID(1), "task:" + UUID(2)].sort());
    const decision = result.items.find(item => item.kind === "decision");
    assert.deepEqual([decision.locked, decision.incharge, decision.choice], [true, "bob", "keep"], "alice may not archive bob's decision");
  });

  it("bind a review decision to its page and a document thread to its anchor, with replies and to-dos following", () => {
    const page = "Docs/Spec.md";
    const ctx = context({
      files: [page],
      journal: {
        decision: [{ id: UUID(3), values: { title: "审阅：Spec", options: [{ id: "approve" }, { id: "revise" }], rationale: "审阅 [[Docs/Spec|Spec]] · @alice", owner: "alice", status: "open", eligible: ["bob"] }, heads: [] }],
        comment: [
          { id: UUID(4), values: { documentId: UUID(4), anchor: { path: page }, owner: "bob", resolved: false } },
          { id: UUID(5), values: { documentId: UUID(4), parentId: UUID(4), owner: "alice" } },
        ],
      },
      reviews: [{ path: page, title: "Spec", reviewers: ["bob"], state: "pending", decisionId: UUID(3) }],
    });
    const graph = graphOf(ctx, createRegistry(builtInProviders()));
    const result = plan(graph, { paths: [page] });
    const keys = result.items.map(item => [item.key, item.reason]);
    assert.ok(keys.some(([key, reason]) => key === "decision:" + UUID(3) && reason === "documents"));
    assert.ok(keys.some(([key, reason]) => key === "comment:" + UUID(4) && reason === "home"));
    assert.ok(keys.some(([key, reason]) => key === "comment:" + UUID(5) && reason === "owner"));
    assert.ok(keys.some(([key]) => key === "todo:decision:" + UUID(3) + ">bob"));
    assert.ok(keys.some(([key]) => key === "todo:review:" + page + ">bob"));
  });

  it("report a link to a note that is gone without a trace as dangling", () => {
    const ctx = context({ files: [TASKS], native: [nativeTask(UUID(1), { links: ["Notes/Gone.md"] })] });
    const findings = scan(graphOf(ctx, createRegistry(builtInProviders())));
    assert.deepEqual(findings.map(item => [item.type, item.path]), [["dangling", "Notes/Gone.md"]]);
  });

  it("collect an attachment that only the archived note uses, from Obsidian's resolved links", () => {
    const ctx = context({ files: ["A.md", "B.md", { path: "img/a.png", attachment: true }, { path: "img/b.png", attachment: true }],
      links: [{ from: "A.md", to: "img/a.png", attachment: true }, { from: "A.md", to: "img/b.png", attachment: true }, { from: "B.md", to: "img/b.png", attachment: true }, { from: "B.md", to: "A.md" }] });
    const result = plan(graphOf(ctx, createRegistry(builtInProviders())), { paths: ["A.md"] });
    assert.deepEqual(result.attachments.collected.map(item => item.path), ["img/a.png"]);
    assert.deepEqual(result.attachments.shared.map(item => item.path), ["img/b.png"]);
    assert.deepEqual(result.links, [{ from: "B.md", to: "A.md" }]);
  });

  it("let the scan see a packed thread: its page gone is a dangling pointer, a moved page is followed and an archived page takes it along", () => {
    const cold = [{ kind: "thread", id: UUID(40), path: "Notes/Gone.md", records: [] }, { kind: "thread", id: UUID(41), path: "Notes/Old.md", records: [] }, { kind: "thread", id: UUID(42), path: "Notes/Kept.md", records: [] }, { kind: "decision", id: UUID(43), status: "closed", records: [] }];
    const ctx = { ...context({ files: ["Notes/New.md"], moved: { "Notes/Old.md": "Notes/New.md" }, statuses: { "Notes/Kept.md": { state: "archived" } } }), cold };
    const graph = graphOf(ctx, createRegistry(builtInProviders()));
    const packed = [...graph.nodes.values()].filter(node => node.detail?.packed);
    assert.deepEqual(packed.map(node => node.id).sort(), [UUID(40), UUID(41), UUID(42)]);
    const findings = scan(graph).filter(finding => finding.type === "dangling");
    assert.deepEqual(findings.map(finding => [finding.id, finding.path]), [[UUID(40), "Notes/Gone.md"]]);
    const impact = plan(graph, { action: "archive", paths: ["Notes/New.md"] });
    assert.deepEqual(impact.items.map(item => [item.id, item.category]), [[UUID(41), "background"]]);
  });

  it("names a mention by its excerpt with the people it mentions, and a comment by its text and the passage it is anchored to", () => {
    const mention = { id: UUID(60), kind: "task", nativeKind: "mention", assignees: ["bob"], values: { title: "第一段， 请看。", owner: "alice", status: "todo" }, source: { path: "Notes/A.md" } };
    const comment = { id: UUID(61), values: { text: "@bob **影响**评论", documentId: UUID(61), anchor: { path: "Notes/A.md", quote: "评论锚点段落。" }, owner: "alice", parentId: "", taskId: "", decisionId: "", resolved: false }, heads: [] };
    const graph = graphOf(context({ files: ["Notes/A.md"], native: [mention], journal: { comment: [comment] } }), createRegistry(builtInProviders()));
    assert.equal(graph.nodes.get("mention:" + UUID(60)).title, "@bob 第一段， 请看。");
    assert.equal(graph.nodes.get("comment:" + UUID(61)).title, "@bob 影响评论 · 「评论锚点段落。」");
  });
});
