"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture } = require("./helpers/board-test-env.cjs");

const countOf = (f, tab) => f.view.tabs.get(tab)?.querySelector(".orbit-ui-count")?.textContent || "";
const sections = (todo = {}, activity = {}) => ({ actor: "alice", todo: { tasks: 0, decisions: 0, reviews: 0, system: 0, ...todo }, activity: { mentions: 0, discussions: 0, progress: 0, edits: 0, notices: 0, ...activity } });

async function tasksFixture(t) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.bumpRevision(state => {
    state.tasks = [
      f.makeRecord("task", "t1", { title: "Write the plan", status: "todo", owner: "alice", assignee: "alice" }),
      f.makeRecord("task", "t2", { title: "Review the plan", status: "todo", owner: "bob", assignee: "alice" }),
      f.makeRecord("task", "t3", { title: "Own idea", status: "todo", owner: "alice" }),
    ];
  });
  return f;
}

test("on Related to me, a tab's number is the number Orbit Notify shows in its matching section, and it follows Notify's changes", async t => {
  const f = await tasksFixture(t);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "3", "without Orbit Notify the tab counts the open tasks it lists");
  let shown = sections({ tasks: 2 }, { mentions: 4, discussions: 1 });
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => shown } };
  f.app.workspace.trigger("orbit-notify:counts", shown);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "2");
  assert.equal(countOf(f, "mentions"), "4");
  assert.equal(countOf(f, "posts"), "1");
  assert.match(f.view.tabs.get("tasks").title, /2/);
  shown = sections({ tasks: 1 }, { mentions: 0, discussions: 1 });
  f.app.workspace.trigger("orbit-notify:counts", shown);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "1");
  assert.equal(countOf(f, "mentions"), "");
});

test("a page mention that Orbit Notify still holds while its page is being written waits on the Board too and lists when the hold ends; a vote's own @ line never lists, and an Orbit block never shows in a mention's text", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const mention = (id, path, text) => ({ ...f.makeRecord("task", id, { title: text.split("\n")[0], assignee: f.plugin.snapshot().actor }, { nativeKind: "mention", source: { path, text, line: 3 } }), ownMentions: [f.plugin.snapshot().actor], assignees: [f.plugin.snapshot().actor] });
  const me = f.plugin.snapshot().actor;
  f.bumpRevision(state => {
    state.tasks = [mention("m1", "Notes/plan.md", `@${me} look at this`), mention("m2", "Notes/vote.md", `@${me}\n\`\`\`orbit-decision\n{"id":"d1"}\n\`\`\``),
      mention("m3", "Notes/other.md", `@${me} the chart below\n\`\`\`orbit-chart\n{"kind":"bar"}\n\`\`\``)];
  });
  let held = ["Notes/plan.md"];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => null, heldPaths: () => held } };
  const listed = () => f.view.visibleTasks(f.plugin.snapshot(), "mentions", "@me").map(task => task.id).sort();
  assert.deepEqual(listed(), ["m3"]);
  held = [];
  assert.deepEqual(listed(), ["m1", "m3"]);
  for (const path of ["Notes/plan.md", "Notes/other.md"]) f.view.setFolded(`mentions:${path}`, false, "mentions");
  f.view.selectTab("mentions", "@me");
  f.bumpRevision(state => { state.tasks = state.tasks.map(task => ({ ...task, heads: [`${task.heads[0]}+`] })); });
  const titles = [...f.view.board.querySelectorAll(".orbit-board-mention .orbit-board-title")].map(node => `${node.textContent}|${node.title}`);
  assert.equal(titles.length, 2, JSON.stringify(titles));
  assert.ok(titles.every(text => !/orbit-|"kind"|"id"/.test(text)), JSON.stringify(titles));
});

test("Mentions lists the @all mentions that Notify counts, so its number and its listing agree; turning Include @all off is a filter and shows the listing's own count", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const me = f.plugin.snapshot().actor;
  const mention = (id, text, extra) => ({ ...f.makeRecord("task", id, { title: text, assignee: extra.assignee || "" }, { nativeKind: "mention", source: { path: `Notes/${id}.md`, text, line: 1 } }), ...extra });
  f.bumpRevision(state => { state.tasks = [mention("m1", `@${me} one`, { ownMentions: [me], assignees: [me] }), mention("m2", "@all two", { ownMentions: [], broadcast: true, assignees: [] })]; });
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => sections({}, { mentions: 2 }) } };
  assert.equal(f.view.includeBroadcast, true, "Include @all is on by default");
  assert.deepEqual(f.view.visibleTasks(f.plugin.snapshot(), "mentions", "@me").map(task => task.id).sort(), ["m1", "m2"]);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "mentions"), "2");
  f.view.includeBroadcast = false;
  f.view.drawStaleCounts();
  assert.deepEqual(f.view.visibleTasks(f.plugin.snapshot(), "mentions", "@me").map(task => task.id), ["m1"]);
  assert.equal(countOf(f, "mentions"), "1");
});

test("Reviews lists the pull requests that Orbit Notify counts in its Reviews section, and a click opens one through Notify", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.identityApi.reviews = { version: 1, list: () => [], get: () => null };
  const opened = [];
  const requests = [{ id: "a".repeat(64), title: "acme/widgets #12 Fix the parser", reason: "@carol asks for your review.", sender: "carol" }];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => sections({ reviews: 1 }), reviewRequests: () => requests, openReviewRequest: async id => { opened.push(id); } } };
  f.view.selectTab("reviews", "@me");
  f.flushRaf();
  const rows = [...f.view.board.querySelectorAll(".orbit-board-review.is-request")];
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /Fix the parser/);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "reviews"), "1");
  rows[0].click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened, [requests[0].id]);
  f.view.selectTab("reviews", "");
  f.flushRaf();
  assert.equal(f.view.board.querySelectorAll(".orbit-board-review.is-request").length, 0, "another scope lists only page reviews");
});

test("Board's Reviews number is its waiting pages plus the pull requests waiting for you, and reviewPages gives the pages alone, as Split View's 待审阅 counts pages", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const me = f.plugin.snapshot().actor;
  const page = (path, extra = {}) => ({ path, title: path.split("/").pop().replace(/\.md$/, ""), state: "pending", round: 1, updated: "2026-12-03T10:00:00.000Z", next: [], reviewers: [me], authors: ["carol"], ...extra });
  f.identityApi.reviews = { version: 1, get: () => null, list: () => [page("Notes/One.md"), page("Notes/Two.md"), page("Agent/Doc.md"), page("Notes/Done.md", { state: "approved" })] };
  const requests = [{ id: "b".repeat(64), title: "acme/widgets #13 Bump", reason: "@carol asks for your review.", sender: "carol" }];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => null, reviewRequests: () => requests, openReviewRequest: async () => {} } };
  const snapshot = f.plugin.snapshot();
  assert.equal(f.view.reviewPages(snapshot), 3, "the pages that wait for me, the Agent area's included");
  assert.equal(f.view.reviewCount(snapshot), 4, "the tab's number adds the pull request it lists");
});

test("another member, All, a search or a filter shows the tab's own listing count, never Notify's", async t => {
  const f = await tasksFixture(t);
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => sections({ tasks: 1 }) } };
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "1");
  f.view.selectTab("tasks", "");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "3");
  assert.equal(f.view.tabs.get("tasks").hasAttribute("title"), false);
  f.view.selectTab("tasks", "@me");
  f.view.setSearch("plan");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "2");
});

test("Notify's counts of another account are never shown", async t => {
  const f = await tasksFixture(t);
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => ({ ...sections({ tasks: 9 }), actor: "bob" }) } };
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "3");
});

test("the Discussions count counts the discussions the tab shows: resolved ones only when its state filter shows them", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const task = f.makeRecord("task", "t1", { title: "Write the plan", status: "todo", owner: "alice", assignee: "alice" });
  const comment = (id, resolved) => ({ id, heads: [`h${id}`], conflicts: {}, values: { owner: "alice", text: "Note", taskId: "t1", resolved }, history: [{ at: "2026-11-20T10:00:00.000Z", actor: "alice" }] });
  f.identityApi.comments.topics = () => [
    { topicKind: "task", kind: "task", id: "t1", title: "Open topic", record: task, comments: [comment("c1", false)], roots: [{ id: "c1", owner: "alice", resolved: false }], resolved: false },
    { topicKind: "task", kind: "task", id: "t2", title: "Closed topic", record: task, comments: [comment("c2", true)], roots: [{ id: "c2", owner: "alice", resolved: true }], resolved: true },
  ];
  f.bumpRevision(state => { state.tasks = [task]; });
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "posts"), "1");
  f.view.setOpt("state", "all", "posts");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "posts"), "2");
});

function noticeBoardFixture(f, { withdrawn = [], marked = [] } = {}) {
  const at = "2026-12-03T10:00:00.000Z", expires = "2027-01-02T10:00:00.000Z";
  const record = (id, extra = {}) => ({ schema: 1, id, at, by: "bob", authors: ["bob"], to: ["*"], body: `Body of ${id}`, expires, ...extra });
  const items = [
    { id: "n1", row: "r1", path: "p1", record: record("n1", { title: "Release lunch" }), mine: false, everyone: true, agent: false, read: false },
    { id: "n2", row: "r2", path: "p2", record: record("n2", { by: "carol", authors: ["agent", "carol"], agent: { harness: "Claude Code", model: "Opus 5.5" }, to: ["alice"] }), mine: false, everyone: false, agent: true, read: true },
    { id: "n3", row: "", path: "p3", record: record("n3", { by: "alice", authors: ["alice"], to: ["bob"] }), mine: true, everyone: false, agent: false, read: true },
  ];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, notices: () => ({ actor: "alice", items }), postNotice: async () => ({}), sections: () => null,
    markRead: async (ids, read) => { marked.push([ids, read]); return { updated: ids.length }; }, withdrawNotice: async id => { withdrawn.push(id); return { withdrawn: id }; } } };
  return items;
}

test("the message board lists announcements, messages to me and what I or my agents sent, an agent's notice under its three tags", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const withdrawn = [], marked = [];
  noticeBoardFixture(f, { withdrawn, marked });
  f.view.selectTab("notices", "@me");
  const groups = [...f.view.board.querySelectorAll(".orbit-ui-group")].map(group => group.dataset.group);
  assert.deepEqual(groups, ["everyone", "direct", "sent"]);
  const row = id => [...f.view.board.querySelectorAll(".orbit-board-notice")].find(node => node.dataset.notice === id);
  assert.deepEqual([...row("n2").querySelectorAll(".orbit-ui-agent-tags .orbit-ui-chip")].map(chip => chip.textContent), ["@Claude Code/Opus 5.5", "@Agent", "@carol"]);
  assert.equal(row("n1").classList.contains("is-unread"), true);
  assert.equal(row("n3").querySelector('[data-action="withdraw"]') !== null, true, "the sender can withdraw");
  assert.equal(row("n1").querySelector('[data-action="withdraw"]'), null, "nobody else can");
  row("n3").querySelector('[data-action="withdraw"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(withdrawn, ["n3"]);
  row("n1").querySelector('[data-action="read"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(marked, [[["r1"], true]]);
});

test("the message board's number on Related to me counts its unread notices, and without Orbit Notify the tab says what to enable", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  f.view.selectTab("notices", "@me");
  assert.match(f.view.board.textContent, /Enable Orbit Notify/);
  noticeBoardFixture(f);
  f.app.workspace.trigger("orbit-notify:changed");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "notices"), "1");
  f.view.selectTab("notices", "");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "notices"), "3");
});

test("a task that a lifecycle operation archived lists under Archived with its page's state chip; a task deleted with its page leaves the Board; a kept task stays open (qa-20)", async t => {
  const f = await tasksFixture(t);
  const facts = { t1: { state: "archived", ops: ["op-1"], at: "2026-12-03T10:00:00.000Z", actor: "maint" }, t2: { state: "deleted", ops: ["op-2"], at: "2026-12-03T10:00:00.000Z", actor: "maint" },
    t3: { state: "kept", ops: [], at: "2026-12-03T10:00:00.000Z", actor: "maint" } };
  f.identityApi.references = { version: 1, recordState: (kind, id) => (kind === "task" ? facts[id] || null : null), linkState: () => "live" };
  f.app.workspace.trigger("orbit-references:changed", {});
  const tasks = f.plugin.snapshot().tasks;
  assert.deepEqual(tasks.map(task => [task.id, Boolean(task.values.archived)]).sort(), [["t1", true], ["t3", false]]);
  assert.equal(tasks.find(task => task.id === "t1").lifecycle.state, "archived");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "1", "the number counts the open task only");
  facts.t1 = null;
  f.app.workspace.trigger("orbit-references:changed", {});
  const back = f.plugin.snapshot().tasks.find(task => task.id === "t1");
  assert.ok(!back.values.archived && !back.lifecycle, "a restore brings the task back to its open list");
});

test("a decision with a ballot this device cannot read says that its result waits for it, and Board shows how many tasks and decisions it cannot read (lifecycle-1, lifecycle-2)", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const decision = f.makeRecord("decision", "d1", { title: "Pick a name", status: "open", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], owner: "alice", mode: "single", quorum: 1, eligible: [], allowOther: false });
  const ballots = [f.makeRecord("ballot", "d1--alice", { decisionId: "d1", choices: ["a"], owner: "alice" })];
  const held = { records: [{ key: "ballot:d1--bob", kind: "ballot", id: "d1--bob", hold: "newer", reason: "" }, { key: "task:t9", kind: "task", id: "t9", hold: "held", reason: "" }] };
  const plain = f.decisionsModule.decisionState(decision, ballots, {});
  assert.ok(!/cannot be read|无法读取/.test(plain.note?.text || ""), "without held ballots there is no such note");
  const waiting = f.decisionsModule.decisionState(decision, ballots, { heldBallots: id => (id === "d1" ? 1 : 0) });
  assert.match(waiting.note?.text || "", /cannot be read|无法读取/);
  assert.ok(waiting.vote?.tally?.held > 0 || waiting.vote?.result?.incomplete === true, "the tally knows a ballot is held");
  f.identityApi.held = () => held;
  assert.equal(f.decisionsModule.heldBallotsFor(f.app).of("d1"), 1);
  f.view.selectTab("tasks", "");
  f.flushRaf();
  f.bumpRevision(() => {});
  assert.ok(f.view.heldLine?.isConnected, "the Tasks tab says that a task cannot be read on this device");
  assert.match(f.view.heldLine.textContent, /1/);
  f.identityApi.held = () => ({ records: [] });
  f.bumpRevision(() => {});
  assert.equal(f.view.heldLine, null, "the line leaves once everything can be read");
});

test("a review whose verdict this device cannot read says that the review waits for it", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const me = f.plugin.snapshot().actor;
  f.identityApi.reviews = { version: 1, get: () => null, list: () => [{ path: "Notes/Plan.md", title: "Plan", state: "pending", round: 1, updated: "2026-12-03T10:00:00.000Z", next: [], reviewers: [me], authors: ["bob"], incomplete: true, held: ["bob"] }] };
  f.view.selectTab("reviews", "");
  f.flushRaf();
  const row = f.view.board.querySelector(".orbit-board-review");
  assert.ok(row, "the review is listed");
  assert.match(row.textContent, /cannot be read|无法读取/);
});

test("qa-26: on Related to me the message board's number counts the unread notices it lists under Announcements and Messages to me, never one under Sent, and is Notify's Notices number when Notify gives one", async t => {
  const f = await tasksFixture(t);
  const agent = { harness: "Claude Code", model: "Opus 5.5" };
  const notice = (id, by, to, { read = false, row = `row-${id}`, byAgent = false } = {}) => ({ id, row, path: `Collaboration/notices/2026-12/${id}.json`, mine: by === "alice", everyone: to[0] === "*", agent: byAgent, read, expires: Date.now() + 86400000,
    record: { schema: 1, id, at: new Date(Date.now() - 60000).toISOString(), by, authors: byAgent ? ["agent", by] : [by], agent: byAgent ? agent : null, to, title: `Notice ${id}`, body: `About ${id}.`, paths: [], tasks: [], decisions: [] } });
  const items = [notice("n1", "bob", ["*"]), notice("n2", "bob", ["alice"], { read: true }), notice("n3", "alice", ["alice"], { byAgent: true }),
    notice("n4", "alice", ["*"], { row: "" }), notice("n5", "alice", ["*"], { row: "", read: true, byAgent: true })];
  let shown = null;
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => shown, notices: () => ({ actor: "alice", items }), postNotice: async () => ({}), markRead: async () => ({ updated: 0 }) } };
  f.view.selectTab("notices", "@me");
  f.view.drawStaleCounts();
  const unreadListed = [...f.view.board.querySelectorAll(".orbit-board-notice.is-unread")].filter(row => row.closest(".orbit-ui-group")?.dataset.group !== "sent").map(row => row.dataset.notice).sort();
  assert.deepEqual(unreadListed, ["n1", "n3"]);
  assert.equal(countOf(f, "notices"), "2", "a notice without a Notify row is the member's own, listed under Sent, and never counted");
  shown = sections({}, { notices: 2 });
  f.app.workspace.trigger("orbit-notify:counts", shown);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "notices"), "2");
  assert.match(f.view.tabs.get("notices").title, /2/);
});

test("qa-26: the message board lists Notify's other Notices rows, a release under Announcements, Orbit's own notice under From Orbit and an earlier agent report under Messages to me, opens them through Notify and counts them as it counts notices", async t => {
  const f = await tasksFixture(t);
  const opened = [], at = Date.now();
  const item = (kind, row, fields) => ({ id: `${kind}:${row}`, kind, row, path: "", record: null, body: "", by: "", paths: [], mine: false, everyone: false, agent: false, read: false, open: kind !== "orbit", expires: 0, ...fields });
  const items = [item("release", "r1", { title: "Orbit 0.1.0", body: "The message board and Notices agree.", by: "bob", at: at - 60000, everyone: true }),
    item("orbit", "r2", { title: "Orbit could not read the team's history.", at: at - 120000 }),
    item("report", "r3", { title: "Finished the plan; please review.", by: "alice", at: at - 180000, paths: ["Notes/Plan.md"], mine: true, agent: true, read: true })];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => null, notices: () => ({ actor: "alice", items }), postNotice: async () => ({}), markRead: async () => ({ updated: 0 }),
    openActivity: async id => { opened.push(id); return null; } } };
  f.view.selectTab("notices", "@me");
  f.view.drawStaleCounts();
  const rows = [...f.view.board.querySelectorAll(".orbit-board-notice")].map(row => [row.closest(".orbit-ui-group")?.dataset.group || "", row.dataset.notice, row.classList.contains("is-unread")]);
  assert.deepEqual(rows.sort(), [["direct", "report:r3", false], ["everyone", "release:r1", true], ["orbit", "orbit:r2", true]]);
  assert.equal(countOf(f, "notices"), "2", "the number counts the unread rows it lists");
  f.view.board.querySelector('.orbit-board-notice[data-notice="release:r1"] [data-action="open"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened, ["r1"], "Open runs the Notify row's own open");
  assert.equal(f.view.board.querySelector('.orbit-board-notice[data-notice="orbit:r2"] [data-action="open"]'), null, "Orbit's own notice has no Open, as in Notify");
});
