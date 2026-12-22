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
  assert.equal(groups.length, 3);
  assert.match(groups[0], /^day:/, "the unread announcement stands first, under its day");
  assert.deepEqual(groups.slice(1), ["sent", "archive"], "what I sent, then what I read");
  for (const node of f.view.board.querySelectorAll('.orbit-ui-group-toggle[aria-expanded="false"]')) node.click();
  const row = id => [...f.view.board.querySelectorAll(".orbit-board-notice")].find(node => node.dataset.notice === id);
  assert.deepEqual(["n1", "n2", "n3"].map(id => [row(id).dataset.audience, row(id).dataset.place]), [["everyone", "fresh"], ["direct", "archive"], ["sent", "sent"]]);
  assert.deepEqual([...row("n2").querySelectorAll(".orbit-ui-agent-tags .orbit-ui-chip")].map(chip => chip.textContent), ["@Claude Code/Opus 5.5", "@Agent", "@carol"]);
  assert.equal(row("n1").classList.contains("is-unread"), true);
  assert.equal(row("n3").querySelector('[data-action="withdraw"]') !== null, true, "the sender can withdraw");
  assert.equal(row("n1").querySelector('[data-action="withdraw"]'), null, "nobody else can");
  row("n3").querySelector('[data-action="withdraw"]').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(withdrawn, ["n3"]);
  row("n1").querySelector('[data-action="archive"]').click();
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
  assert.equal(plain.held, null, "without held ballots there is no such note");
  const waiting = f.decisionsModule.decisionState(decision, ballots, { heldBallots: id => (id === "d1" ? 1 : 0) });
  assert.match(waiting.held?.text || "", /cannot be read|无法读取/);
  assert.ok(waiting.vote?.tally?.held > 0 || waiting.vote?.result?.incomplete === true, "the tally knows a ballot is held");
  f.identityApi.held = () => held;
  const heldBallots = f.decisionsModule.heldBallotsFor(f.app).of;
  assert.equal(heldBallots("d1"), 1);
  const state = f.decisionsModule.decisionState(decision, ballots, { heldBallots });
  assert.equal(f.decisionsModule.decisionWaits(decision, "bob", state, { ballots }), false);
  assert.equal(f.decisionsModule.decisionWaits(decision, "carol", state, { ballots }), true);
  f.view.selectTab("tasks", "");
  f.flushRaf();
  f.bumpRevision(() => {});
  assert.ok(f.view.heldLine?.isConnected, "the Tasks tab says that a task cannot be read on this device");
  assert.match(f.view.heldLine.textContent, /1/);
  f.identityApi.held = () => ({ records: [] });
  f.bumpRevision(() => {});
  assert.equal(f.view.heldLine, null, "the line leaves once everything can be read");
});

test("a running vote with a ballot this device cannot read still says when voting closes, and an ended one what its result waits for", async t => {
  const f = await createBoardFixture({ language: "en" });
  t.after(() => f.cleanup());
  const vote = (id, values) => f.makeRecord("decision", id, { title: id, status: "open", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], owner: "alice", mode: "single", quorum: 1, eligible: [], allowOther: false, outcome: "", ...values });
  const day = 86400000, at = days => new Date(Date.now() + days * day).toISOString();
  f.state.team = { decisionFormat: 1, tieBreaker: "" };
  f.state.decisions = [vote("running", { closesAt: at(2) }), vote("ended", { closesAt: at(-2) }), vote("concluded", { status: "closed", outcome: "a" })];
  f.state.ballots = f.state.decisions.map(({ id }) => f.makeRecord("ballot", `${id}--alice`, { decisionId: id, choices: ["a"], owner: "alice", otherText: "", withdrawn: false }));
  f.identityApi.held = () => ({ records: f.state.decisions.map(({ id }) => ({ key: `ballot:${id}--bob`, kind: "ballot", id: `${id}--bob` })) });
  f.bumpRevision();
  f.view.selectTab("decisions", "");
  f.flushRaf();
  const ctx = f.view.decisionContext(f.plugin.snapshot()), text = id => {
    const record = f.state.decisions.find(decision => decision.id === id), state = ctx.states.get(id);
    return f.view.decisionText(record, state, state.vote?.tally, {});
  };
  assert.match(text("running"), /^Closes /);
  assert.match(ctx.states.get("running").held.text, /cannot be read/);
  assert.match(text("ended"), /cannot be read/);
  assert.equal(text("concluded"), "Outcome: A");
  assert.equal(ctx.states.get("concluded").held, null);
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
  for (const node of f.view.board.querySelectorAll('.orbit-ui-group-toggle[aria-expanded="false"]')) node.click();
  const rows = [...f.view.board.querySelectorAll(".orbit-board-notice")].map(row => [row.dataset.audience, row.dataset.notice, row.classList.contains("is-unread")]);
  assert.deepEqual(rows.sort(), [["direct", "report:r3", false], ["everyone", "release:r1", true], ["orbit", "orbit:r2", true]]);
  assert.equal(f.view.board.querySelector('.orbit-board-notice[data-notice="report:r3"]').closest(".orbit-ui-group").dataset.group, "archive", "the report I read waits under Archived");
  assert.equal(countOf(f, "notices"), "2", "the number counts the unread rows it lists");
  f.view.board.querySelector('.orbit-board-notice[data-notice="release:r1"] [data-action="open"]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened, ["r1"], "Open runs the Notify row's own open");
  assert.equal(f.view.board.querySelector('.orbit-board-notice[data-notice="orbit:r2"] [data-action="open"]'), null, "Orbit's own notice has no Open, as in Notify");
});


async function realHistory(t, keys, { entries = null, todo = {}, activity = {} } = {}) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const me = f.plugin.snapshot().actor;
  const task = (id, values) => f.makeRecord("task", id, { title: id, status: "todo", priority: "none", ...values });
  const mention = (id, path, line) => ({ ...f.makeRecord("task", id, { title: `@${me} ${id}`, assignee: me }, { nativeKind: "mention", source: { path, text: `@${me} ${id}`, line } }), ownMentions: [me], assignees: [me] });
  f.bumpRevision(state => {
    state.tasks = [task("t-open", { owner: "bob", assignee: me, status: "in-progress" }), task("t-archived-todo", { owner: "bob", assignee: me }), task("t-acceptance", { owner: me, assignee: "bob", status: "in-review" }),
      task("t-in-review", { owner: "bob", assignee: me, status: "in-review" }), task("t-done-1", { owner: me, assignee: me, status: "done" }), task("t-done-2", { owner: me, assignee: me, status: "done" }),
      mention("m-old", "Notes/Old.md", 3), mention("m-reminder", "Notes/Plan.md", 7), mention("m-feed", "Notes/Feed.md", 4)];
  });
  const page = (path, extra = {}) => ({ path, title: path, state: "pending", round: 1, updated: "2026-12-03T10:00:00.000Z", next: [], reviewers: [me], authors: ["bob"], ...extra });
  f.identityApi.reviews = { version: 1, get: () => null, list: () => [page("Notes/One.md", { round: 2, requester: me }), page("Notes/Two.md"), page("Agent/Three.md")] };
  const comment = (id, taskId, resolved) => ({ id, heads: [`h${id}`], conflicts: {}, values: { owner: me, text: "Note", taskId, resolved }, history: [{ at: "2026-11-20T10:00:00.000Z", actor: me }] });
  f.identityApi.comments.topics = () => [
    { topicKind: "task", kind: "task", id: "t-open", title: "Read thread", record: task("t-open", {}), comments: [comment("c1", "t-open", false)], roots: [{ id: "c1", owner: me, resolved: false }], resolved: false },
    { topicKind: "task", kind: "task", id: "t-acceptance", title: "Resolved thread with a new reply", record: task("t-acceptance", {}), comments: [comment("c2", "t-acceptance", true)], roots: [{ id: "c2", owner: me, resolved: true }], resolved: true },
  ];
  const requests = [{ id: "r".repeat(64), title: "acme/widgets #3 Add the protocol page", reason: "@maint asks for your review.", sender: "maint" }];
  const counts = { ...sections({ tasks: keys.tasks.length, decisions: keys.decisions.length, reviews: keys.reviews.length, ...todo }, { mentions: 2, discussions: 1, ...activity }), keys, ...(entries ? { entries } : {}),
    rows: { mentions: { "line:Notes/Feed.md:5": ["feed-row"], "task:m-reminder": ["reminder-row"] }, discussions: { "topic:task:t-acceptance": ["c-row-1", "c-row-2"] } } };
  const marked = [];
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => counts, reviewRequests: () => requests, heldPaths: () => [], openReviewRequest: async () => {}, markRead: async (ids, read) => { marked.push([ids, read]); return { updated: ids.length }; } } };
  for (const tab of ["tasks", "decisions", "reviews", "mentions", "posts"]) f.view.memberByTab.set(tab, "@me");
  return { f, me, requests, marked };
}
const REAL_KEYS = { tasks: ["task:t-acceptance", "task:t-open"], decisions: [], reviews: ["page:Agent/Three.md", "page:Notes/One.md", `request:${"r".repeat(64)}`],
  mentions: ["line:Notes/Feed.md:5", "task:m-reminder"], discussions: ["topic:task:t-acceptance"] };
function groupsOn(f, tab, idOf) {
  f.view.selectTab(tab, "@me");
  for (const node of f.view.board.querySelectorAll('.orbit-ui-group-toggle[aria-expanded="false"]')) node.click();
  f.bumpRevision(state => { state.tasks = state.tasks.map(item => ({ ...item, heads: [`${item.heads[0]}+`] })); });
  f.flushRaf();
  const out = {};
  for (const group of f.view.board.querySelectorAll(".orbit-ui-group")) {
    const key = group.dataset.group || "";
    out[key] = { count: group.querySelector(".orbit-ui-count")?.textContent || "", rows: [...group.querySelectorAll(idOf.selector)].map(idOf.id).sort(), note: group.querySelector(".orbit-board-group-note")?.textContent || "" };
  }
  return out;
}

test("Tasks on Related to me: a waiting group at the top that is exactly Notify's Tasks set, the rest in progress or waiting for others, done folded below (real history)", async t => {
  const { f } = await realHistory(t, REAL_KEYS);
  f.view.setOpt("showDone", true, "tasks");
  const groups = groupsOn(f, "tasks", { selector: ".orbit-board-task-row", id: row => row.orbitItem?.record?.id || "" });
  assert.deepEqual(groups["@waiting"].rows, ["t-acceptance", "t-open"], "the to-do waiting for acceptance and the assignment Notify counts");
  assert.deepEqual(groups["@others"].rows, ["t-archived-todo", "t-in-review"], "an archived to-do and a task waiting for someone else's acceptance never look as if they waited");
  assert.equal(groups["@done"].count, "2");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), "2", "the tab's number is the size of the waiting group");
});

test("Reviews on Related to me: the waiting group holds the pages and the pull-request review requests that Notify counts; a page Notify does not count is folded under Other reviews (real history)", async t => {
  const { f } = await realHistory(t, REAL_KEYS);
  const groups = groupsOn(f, "reviews", { selector: ".orbit-board-review", id: row => row.dataset.path || `request:${row.dataset.request}` });
  assert.deepEqual(groups["@waiting"].rows, ["Agent/Three.md", "Notes/One.md", `request:${"r".repeat(64)}`]);
  assert.deepEqual(groups["@others"].rows, ["Notes/Two.md"]);
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "reviews"), "3");
});

test("Decisions on Related to me: an empty waiting group says so in one line, and the member's answered votes are listed as Open and answered (real history)", async t => {
  const { f, me } = await realHistory(t, REAL_KEYS);
  f.bumpRevision(state => { state.decisions = [f.makeRecord("decision", "d-answered", { title: "Answered vote", status: "open", owner: me, eligible: [me, "bob"], options: [{ id: "a", label: "A" }] })]; });
  const groups = groupsOn(f, "decisions", { selector: ".orbit-board-decision", id: row => String(row.dataset.focusKey || "").replace(/-card$/, "") });
  assert.deepEqual(groups["@waiting"].rows, []);
  assert.match(groups["@waiting"].note, /Nothing waits for you here/);
  assert.ok(Object.values(groups).some(group => group.rows.includes("d-answered")), JSON.stringify(groups));
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "decisions"), "");
});

test("Mentions on Related to me: the waiting group holds the mentions Notify counts unread, with the Board's actions; older candidates are folded under Mentions not yet turned into tasks (real history)", async t => {
  const { f, me, marked } = await realHistory(t, REAL_KEYS);
  const groups = groupsOn(f, "mentions", { selector: ".orbit-board-mention", id: row => String(row.dataset.focusKey || "").replace(/-row$/, "") });
  assert.deepEqual(groups["@waiting"].rows, ["m-feed", "m-reminder"]);
  assert.deepEqual(groups["@history"].rows, ["m-old"]);
  assert.equal(f.view.board.querySelectorAll('[data-group="@history"] .orbit-board-mention.is-unread').length, 0, "drawn as handled");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "mentions"), "2");
  f.view.markMentionRead("m-feed");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marked, [[["feed-row"], true]], "handling a waiting mention on the Board marks Notify's row read");
  assert.ok(me);
});

test("Discussions on Related to me: a resolved thread with unread comments that Notify counts is in the waiting group, and opening it marks Notify's rows read (real history)", async t => {
  const { f, marked } = await realHistory(t, REAL_KEYS);
  const groups = groupsOn(f, "posts", { selector: ".orbit-board-post", id: row => String(row.dataset.focusKey || "").replace(/-open$/, "") });
  assert.deepEqual(groups["@waiting"].rows, ["task:t-acceptance"]);
  assert.ok(!Object.entries(groups).some(([key, group]) => key !== "@waiting" && group.rows.includes("task:t-acceptance")));
  assert.ok(Object.entries(groups).some(([key, group]) => key !== "@waiting" && group.rows.includes("task:t-open")), "a read thread is listed below for browsing");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "posts"), "1");
  f.view.board.querySelector('[data-group="@waiting"] .orbit-board-post').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marked, [[["c-row-1", "c-row-2"], true]]);
});

const entryOf = (id, keys, title, kind = "task") => ({ id, keys, kind, title, text: `${title}: a sentence from Orbit Notify`, sender: "bob", at: 1764700000000 + Number(id.slice(1)) });
test("on Related to me every waiting group draws one card for each row of Notify's set, from Notify's own row when the Board has no item for it, and the tab's number is the number of cards drawn (RC4: Mentions 3, group empty)", async t => {
  const keys = { tasks: [...REAL_KEYS.tasks, "task:t-elsewhere"], decisions: ["decision:d-packed"], reviews: [...REAL_KEYS.reviews, "page:Notes/Gone.md"],
    mentions: [...REAL_KEYS.mentions, "topic:document:c-9"], discussions: [...REAL_KEYS.discussions, "topic:document:d-gone"] };
  const entries = {
    tasks: [entryOf("e1", ["task:t-acceptance"], "t-acceptance"), entryOf("e2", ["task:t-open"], "t-open"), entryOf("e3", ["task:t-elsewhere"], "A task the Board does not list")],
    decisions: [entryOf("e4", ["decision:d-packed"], "A packed decision", "decision")],
    reviews: [entryOf("e5", ["page:Agent/Three.md"], "Three", "page"), entryOf("e6", ["page:Notes/One.md"], "One", "page"), entryOf("e7", [`request:${"r".repeat(64)}`], "PR", "provided"), entryOf("e8", ["page:Notes/Gone.md"], "A page the Board does not list", "page")],
    mentions: [entryOf("e9", ["line:Notes/Feed.md:5"], "Feed", "mention"), entryOf("e10", ["task:m-reminder"], "Plan", "mention"), entryOf("e11", ["topic:document:c-9"], "A mention in a comment", "comment")],
    discussions: [entryOf("e12", ["topic:task:t-acceptance"], "Resolved thread", "comment"), entryOf("e13", ["topic:document:d-gone"], "A thread the Board cannot list", "comment")],
  };
  const { f } = await realHistory(t, keys, { entries, todo: { tasks: 3, decisions: 1, reviews: 4 }, activity: { mentions: 3, discussions: 2 } });
  for (const [tab, section, own] of [["tasks", "tasks", 2], ["decisions", "decisions", 0], ["reviews", "reviews", 3], ["mentions", "mentions", 2], ["posts", "discussions", 1]]) {
    f.view.selectTab(tab, "@me");
    f.bumpRevision(state => { state.tasks = state.tasks.map(item => ({ ...item, heads: [`${item.heads[0]}+`] })); });
    f.flushRaf();
    const group = f.view.board.querySelector('.orbit-ui-group[data-group="@waiting"]');
    const cards = group ? group.querySelectorAll(".orbit-board-row").length : -1, extra = group ? [...group.querySelectorAll(".orbit-board-entry .orbit-board-title")].map(node => node.textContent) : [];
    f.view.drawStaleCounts();
    assert.equal(cards, entries[section].length, `${tab}: one card for every row of Notify's set`);
    assert.equal(group.querySelector(".orbit-ui-count")?.textContent, String(entries[section].length), `${tab}: the group's number is its cards`);
    assert.equal(countOf(f, tab), String(entries[section].length), `${tab}: the tab's number is the group's`);
    assert.equal(extra.length, entries[section].length - own, `${tab}: the rows the Board has no item for are drawn from Notify's own row`);
    assert.equal(group.querySelector(".orbit-board-group-note"), null, `${tab}: no empty-group line above cards`);
  }
  const opened = [];
  f.app.plugins.plugins["orbit-notify"].api.openItem = async id => { opened.push(id); };
  f.view.selectTab("mentions", "@me"); f.flushRaf();
  f.view.board.querySelector('.orbit-ui-group[data-group="@waiting"] .orbit-board-entry').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(opened, ["e11"], "a card drawn from Notify's row opens that row through Notify");
});

test("on Related to me the Board layout keeps the chosen grouping, so the To do column is there and draws its cards in pages of 30; the list opens with Waiting for me (RC4 board scenario)", async t => {
  const many = Array.from({ length: 40 }, (_, index) => `task:p-${index}`);
  const { f, me } = await realHistory(t, { ...REAL_KEYS, tasks: [...REAL_KEYS.tasks, ...many] });
  f.bumpRevision(state => { state.tasks = [...state.tasks, ...Array.from({ length: 40 }, (_, index) => f.makeRecord("task", `p-${index}`, { title: `Paged ${index}`, status: "todo", priority: "none", owner: "bob", assignee: me }))]; });
  f.view.selectTab("tasks", "@me");
  f.view.setGroup("status");
  f.view.setLayout("board");
  const settle = async () => { for (let round = 0; round < 30; round++) { f.flushRaf(); await new Promise(resolve => setTimeout(resolve, 0)); } };
  await settle();
  const lanes = [...f.view.board.querySelectorAll(".orbit-board-lane")].map(lane => lane.dataset.group);
  assert.ok(lanes.includes("todo") && !lanes.some(key => key.startsWith("@")), JSON.stringify(lanes));
  assert.equal(f.view.board.querySelectorAll('.orbit-board-lane[data-group="todo"] .orbit-board-lane-body .orbit-board-card').length, 30, "the To do column draws its first page");
  f.view.setLayout("list");
  await settle();
  const groups = [...f.view.board.querySelectorAll(".orbit-ui-group")].map(group => group.dataset.group);
  assert.equal(groups[0], "@waiting", JSON.stringify(groups));
  assert.equal(f.view.board.querySelectorAll('.orbit-ui-group[data-group="@waiting"] .orbit-board-task-row').length, 30, "the waiting group draws its first page of 30");
});

test("Orbit Notify's changes redraw a Board tab only when what that tab draws from Notify changed, also after a change that turns back before the Board is idle (RC4 workspace: a redraw in an idle minute)", async t => {
  const { f } = await realHistory(t, REAL_KEYS, { entries: { tasks: [{ id: "e1", keys: ["task:t-acceptance"], kind: "task", title: "t-acceptance", text: "", sender: "", at: 1 }, { id: "e2", keys: ["task:t-open"], kind: "task", title: "t-open", text: "", sender: "", at: 2 }] } });
  f.view.selectTab("tasks", "@me");
  f.flushRaf();
  const win = f.view.contentEl.ownerDocument.defaultView;
  if (win && typeof win.setTimeout !== "function") Object.assign(win, { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) });
  const api = f.app.plugins.plugins["orbit-notify"].api, first = api.sections();
  let current = first;
  api.sections = () => current;
  const publish = keys => { current = { ...current, keys: { ...current.keys, ...keys } }; f.view.notifyCountsChanged(); };
  f.view.notifyCountsChanged();
  let draws = 0;
  const body = f.view.renderBody.bind(f.view);
  f.view.renderBody = (...args) => { draws++; return body(...args); };
  const idle = () => new Promise(resolve => setTimeout(resolve, 2300));
  api.heldPaths = () => ["Notes/Held.md"];
  publish({ mentions: [...first.keys.mentions, "line:Notes/Other.md:3"] });
  await idle();
  assert.equal(draws, 0, "a change of another tab's set or of the held pages does not redraw the Tasks tab");
  publish({ tasks: [...first.keys.tasks, "task:t-in-review"] });
  publish({ tasks: first.keys.tasks });
  await idle();
  assert.equal(draws, 0, "a change that turns back before the Board is idle draws nothing");
  publish({ tasks: [...first.keys.tasks, "task:t-in-review"] });
  await idle();
  assert.equal(draws, 1, "a real change of the Tasks set redraws once");
});

test("on Related to me the Board layout marks the cards of Notify's Tasks set in every grouping, and one line above the columns counts the rows that have no card and opens the list; marked cards + that line = the tab's number", async t => {
  const tasksEntries = [{ id: "e1", keys: ["task:t-acceptance"], kind: "task", title: "t-acceptance", text: "", sender: "", at: 1 }, { id: "e2", keys: ["task:t-open"], kind: "task", title: "t-open", text: "", sender: "", at: 2 },
    { id: "e3", keys: ["task:t-elsewhere"], kind: "task", title: "A task the Board does not list", text: "", sender: "", at: 3 }];
  const { f } = await realHistory(t, { ...REAL_KEYS, tasks: [...REAL_KEYS.tasks, "task:t-elsewhere"] }, { entries: { tasks: tasksEntries }, todo: { tasks: 3 } });
  const settle = async () => { for (let round = 0; round < 20; round++) { f.flushRaf(); await new Promise(resolve => setTimeout(resolve, 0)); } };
  const read = () => ({
    marked: [...new Set([...f.view.board.querySelectorAll(".orbit-board-card")].filter(card => card.querySelector(".orbit-board-card-waiting")).map(card => card.dataset.taskId))].sort(),
    unmarked: [...f.view.board.querySelectorAll(".orbit-board-card")].filter(card => !card.querySelector(".orbit-board-card-waiting")).map(card => card.dataset.taskId).sort(),
    line: f.view.waitingLine?.isConnected ? f.view.waitingLine.textContent : "",
    label: f.view.board.querySelector(".orbit-board-card-waiting")?.getAttribute("aria-label") || "",
  });
  f.view.selectTab("tasks", "@me");
  f.view.setGroup("status");
  f.view.setLayout("board");
  await settle();
  let seen = read();
  assert.deepEqual(seen.marked, ["t-acceptance", "t-open"], "the cards of the set carry the mark");
  assert.ok(seen.unmarked.includes("t-in-review") && !seen.unmarked.includes("t-open"), JSON.stringify(seen));
  assert.match(seen.label, /Waiting for me/);
  assert.match(seen.line, /1 more wait for you; see them in the list/, "one line for the row that has no card");
  f.view.drawStaleCounts();
  assert.equal(countOf(f, "tasks"), String(seen.marked.length + 1), "the tab's number is the marked cards plus the line");
  f.view.setGroup("priority");
  await settle();
  seen = read();
  assert.deepEqual(seen.marked, ["t-acceptance", "t-open"], "in every grouping");
  f.view.waitingLine.querySelector('[data-action="waiting-list"]').click();
  await settle();
  assert.equal(f.view.layout, "list", "the line opens the list");
  f.view.setLayout("board");
  f.view.selectTab("tasks", "");
  await settle();
  seen = read();
  assert.deepEqual([seen.marked, seen.line], [[], ""], "outside Related to me no card has the mark and there is no line");
});

test("with every row of the set on a card there is no line above the columns", async t => {
  const tasksEntries = [{ id: "e1", keys: ["task:t-acceptance"], kind: "task", title: "t-acceptance", text: "", sender: "", at: 1 }, { id: "e2", keys: ["task:t-open"], kind: "task", title: "t-open", text: "", sender: "", at: 2 }];
  const { f } = await realHistory(t, REAL_KEYS, { entries: { tasks: tasksEntries } });
  f.view.selectTab("tasks", "@me");
  f.view.setLayout("board");
  for (let round = 0; round < 20; round++) { f.flushRaf(); await new Promise(resolve => setTimeout(resolve, 0)); }
  assert.equal(Boolean(f.view.waitingLine?.isConnected), false);
  assert.equal(f.view.board.querySelectorAll(".orbit-board-card-waiting").length, 2);
});
