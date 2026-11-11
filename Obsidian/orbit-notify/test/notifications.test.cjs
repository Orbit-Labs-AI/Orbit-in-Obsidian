"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { NotificationDelivery, initialState, validateState, LIMIT } = require("../../orbit-collab-core/notifications");
const { digest } = require("../../orbit-collab-core/markdown");
require("../../orbit-collab-core/i18n").configureI18n(() => "en");
const row = (key, extra = {}) => ({ id: digest(key), kind: "task", targetId: key, title: "Confidential project", reason: "Mentioned or assigned", acknowledged: false, ...extra });
function fixture(options = {}) {
  let actor = "bob", now = 1000, disk, saves = 0; const notices = [], reports = [], opens = [];
  const delivery = new NotificationDelivery({ save: async state => { saves++; disk = state; }, notify: message => { notices.push(message); return { ok: true }; },
    current: who => who === actor, clock: () => now, report: message => reports.push(message), open: (...args) => opens.push(args), ...options });
  return { delivery, notices, reports, opens, get disk() { return disk; }, get saves() { return saves; }, setActor(value) { actor = value; }, setNow(value) { now = value; } };
}
test("quiet first baseline, new Git arrivals, persisted restart deduplication", async () => {
  const f = fixture(), old = row("old"), next = row("new");
  assert.equal((await f.delivery.refresh("bob", [old])).status, "baseline"); assert.equal(f.notices.length, 0);
  await f.delivery.refresh("bob", [old, next]); assert.equal(f.notices.length, 1);
  assert(!f.notices[0].body.includes(next.title)); assert.match(f.notices[0].body, /^Mentioned or assigned$/);
  await f.delivery.refresh("bob", [old, next]); assert.equal(f.notices.length, 1);
  const resumed = fixture({ state: f.disk }); await resumed.delivery.refresh("bob", [old, next]); assert.equal(resumed.notices.length, 0);
  await resumed.delivery.refresh("bob", [old, next, row("while-closed")]); assert.equal(resumed.notices.length, 1);
});
test("batches produce one banner, no duplicate IDs or content copied into receipts", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []);
  const rows = Array.from({ length: 50 }, (_, i) => row(String(i)));
  await f.delivery.refresh("bob", [...rows, rows[0]]);
  assert.equal(f.notices.length, 1); assert.match(f.notices[0].body, /^50 new updates · /); assert.equal(Object.keys(f.disk.actors.bob.receipts).length, 50);
  assert(!JSON.stringify(f.disk).includes("Confidential"));
});
test("known commenter login is shown, source observer is never invented", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []);
  await f.delivery.refresh("bob", [row("comment", { reason: "Mentioned in a comment", sender: "alice" })]);
  assert.match(f.notices[0].body, /^@alice mentioned you in a comment$/);
});
test("acknowledged work never generates a banner", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); await f.delivery.refresh("bob", [row("a", { acknowledged: true })]); assert.equal(f.notices.length, 0);
});
test("identity switch cannot expose old banner click navigation", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); await f.delivery.refresh("bob", [row("a")]);
  f.setActor("alice"); await f.notices[0].onClick(); assert.equal(f.opens.length, 0);
  assert.equal((await f.delivery.refresh("bob", [row("b")])).status, "unavailable");
  await f.delivery.refresh("alice", [row("a")]); assert.equal(f.notices.length, 1);
});
test("normal single-item click passes only its current recipient and reminder ID", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); const r = row("a"); await f.delivery.refresh("bob", [r], "api"); await f.notices[0].onClick();
  assert.deepEqual(f.opens, [["bob", r.id, "api"]]);
});
test("save failure blocks native delivery and permits retry without lost receipt", async () => {
  let fail = false;
  const f = fixture({ save: async () => { if (fail) throw new Error("disk full"); } }); await f.delivery.refresh("bob", []); fail = true;
  await assert.rejects(f.delivery.refresh("bob", [row("new")]), /disk full/); assert.equal(f.notices.length, 0);
  assert.equal(f.delivery.state.actors.bob.receipts[row("new").id], undefined); fail = false;
  await f.delivery.refresh("bob", [row("new")]); assert.equal(f.notices.length, 1);
});
test("identity changes during reservation cannot send to the new actor", async () => {
  let active = true; const sent = [];
  const state = initialState(); state.actors.bob = { receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: false, feed: 2 };
  const d = new NotificationDelivery({ state, current: () => active, save: async () => { active = false; }, notify: message => { sent.push(message); return { ok: true }; } });
  assert.equal((await d.refresh("bob", [row("new")])).status, "changed"); assert.equal(sent.length, 0);
});
test("permission failures stay in inbox and retry only on explicit request", async () => {
  let granted = false, calls = 0;
  const f = fixture({ notify: () => { calls++; return { ok: granted }; } }); await f.delivery.refresh("bob", []);
  await f.delivery.refresh("bob", [row("x")]); await f.delivery.refresh("bob", [row("x")]); assert.equal(calls, 1);
  assert.equal(f.delivery.state.actors.bob.receipts[row("x").id].status, "failed"); assert.equal(f.reports.length, 1);
  granted = true; await f.delivery.retry("bob", [row("x")]); await f.delivery.refresh("bob", [row("x")]); assert.equal(calls, 2);
});
test("snooze survives restart, expires once, and does not resurrect acknowledged work", async () => {
  const f = fixture(), r = row("a"); await f.delivery.refresh("bob", [r]); await f.delivery.snooze("bob", r.id, 60000, [r]);
  const d = fixture({ state: f.disk }); d.setNow(60999); await d.delivery.refresh("bob", [r]); assert.equal(d.notices.length, 0);
  d.setNow(61000); await d.delivery.refresh("bob", [r]); await d.delivery.refresh("bob", [r]); assert.equal(d.notices.length, 1);
  await d.delivery.snooze("bob", r.id, 60000, [r]); d.setNow(121000); await d.delivery.refresh("bob", [{ ...r, acknowledged: true }]); assert.equal(d.notices.length, 1);
});
test("disabled banners retain pending work; preview is explicit", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []); await f.delivery.settings({ enabled: false, previews: true });
  await f.delivery.refresh("bob", [row("new")]); assert.equal(f.notices.length, 0);
  await f.delivery.settings({ enabled: true }); await f.delivery.refresh("bob", [row("new")]); assert.match(f.notices[0].title, /Confidential project/);
});
test("corrupt state, unsupported inputs and invalid snoozes fail closed", async () => {
  for (const state of [null, {}, { ...initialState(), actors: { "bad/login": {} } }, { ...initialState(), actors: { bob: { bad: { status: "submitted", at: 1, until: 0 } } } }]) assert.throws(() => validateState(state));
  assert.throws(() => validateState({ ...initialState(), unknown: "Never persist arbitrary data" }));
  const f = fixture(); await assert.rejects(f.delivery.refresh("bob", [row("x", { kind: "unknown" })]));
  await assert.rejects(f.delivery.refresh("bob", [row("x", { sender: { label: "alice" } })]));
  await assert.rejects(f.delivery.refresh("bob", [row("x", { acknowledged: "false" })]));
  await f.delivery.refresh("bob", [row("a")]);
  await assert.rejects(f.delivery.snooze("bob", row("a").id, 0, [row("a")])); await assert.rejects(f.delivery.settings({ enabled: "yes" }));
});
test("receipt capacity prunes the oldest unneeded receipts instead of failing", async () => {
  const state = initialState(); state.actors.bob = { receipts: Object.fromEntries(Array.from({ length: LIMIT }, (_, i) => [digest(String(i)), { status: "baseline", at: 1 + i, until: 0 }])), folds: {}, cursor: null, inbox: [], rebaseline: false, feed: 2 };
  const listed = row("0"), f = fixture({ state, clock: () => 2 * 86400000 }); await f.delivery.refresh("bob", [listed, row("extra")]);
  const receipts = f.disk.actors.bob.receipts;
  assert(Object.keys(receipts).length <= 15001); assert(receipts[listed.id]); assert.equal(f.notices.length, 1);
});
test("concurrent refresh and disposal do not duplicate or deliver late callbacks", async () => {
  const f = fixture(); await f.delivery.refresh("bob", []);
  await Promise.all([f.delivery.refresh("bob", [row("x")]), f.delivery.refresh("bob", [row("x")])]); assert.equal(f.notices.length, 1);
  f.delivery.dispose(); await f.notices[0].onClick(); assert.equal(f.opens.length, 0); await assert.rejects(f.delivery.refresh("bob", []), /disabled/);
});

// Team activity (0.1.0-dev.6): the pure functions that turn Git commits and records into the feed's rows.
const feed = require("../src/team-feed");
const sha = n => String(n).padStart(40, "0"), HOUR_MS = 3600000, START = Date.parse("2026-11-09T08:00:00Z");
const commit = (n, login, at, paths) => ({ sha: sha(n), login, at, parents: [sha(n - 1)], paths: paths.map(([status, path, oldPath = ""]) => ({ status, path, oldPath: oldPath || (status === "A" ? "" : path) })) });
const places = (existing, extra = {}) => ({ exists: path => existing.has(path), resolve: () => null, fate: () => ({ state: "deleted" }), shown: () => true, ...extra });
test("team activity: one row per person and page, one row for eight answer.md files, newest first across members", () => {
  const answers = Array.from({ length: 8 }, (_, i) => `研究/原始结果/r1-00${i + 1}/answer.md`);
  const commits = [commit(1, "alice", START, answers.map(path => ["A", path])), commit(2, "carol", START + HOUR_MS, [["M", "产品/规划.md"]]),
    commit(3, "alice", START + 2 * HOUR_MS, [["M", "产品/规划.md"]]), commit(4, "alice", START + 3 * HOUR_MS, [["M", "产品/规划.md"]]), commit(5, "maint", START + 4 * HOUR_MS, [["A", "公司/周会.md"]])];
  const rows = feed.aggregate(feed.placeRows(feed.pageRows(commits), places(new Set([...answers, "产品/规划.md", "公司/周会.md"]))));
  assert.deepEqual(rows.map(item => [item.type, item.login]), [["created", "maint"], ["edited", "alice"], ["edited", "carol"], ["files", "alice"]]);
  const bulk = rows.find(item => item.type === "files");
  assert.equal(bulk.members.length, 8); assert.equal(bulk.folder, "研究/原始结果"); assert.equal(bulk.action, "created");
  assert.equal(rows.find(item => item.login === "alice" && item.type === "edited").count, 2);
  // Four files are no bulk row; five under different top-level folders are none either (never the vault root).
  const few = feed.aggregate(feed.placeRows(feed.pageRows([commit(1, "alice", START, answers.slice(0, 4).map(path => ["A", path]))]), places(new Set(answers))));
  assert.equal(few.filter(item => item.type === "created").length, 4);
  const spread = ["甲/a.md", "乙/b.md", "丙/c.md", "丁/d.md", "戊/e.md"];
  assert.equal(feed.aggregate(feed.placeRows(feed.pageRows([commit(1, "bob", START, spread.map(path => ["A", path]))]), places(new Set(spread)))).length, 5);
  // Day groups, newest first, each newest first.
  const groups = feed.groupRows([{ at: START, key: "a" }, { at: START + 30 * HOUR_MS, key: "b" }, { at: START + 2 * HOUR_MS, key: "c" }], "day");
  assert.deepEqual(groups.map(group => group.rows.map(item => item.key)), [["b"], ["c", "a"]]);
});
test("team activity: generic and repeated titles carry their folder", () => {
  const rows = [{ type: "created", path: "A/index.md" }, { type: "edited", path: "B/index.md" }, { type: "edited", path: "x/raw-results-r1-001/answer.md" }, { type: "edited", path: "产品/规划.md" }];
  const repeated = feed.repeatedNames(rows);
  assert.equal(feed.pageTitle("A/index.md", repeated), "A / index");
  assert.equal(feed.pageTitle("x/raw-results-r1-001/answer.md", repeated), "…-results-r1-001 / answer");
  assert.equal(feed.pageTitle("产品/规划.md", repeated), "规划");
  assert.equal(feed.pageTitle("a/周报.md", feed.repeatedNames([{ type: "edited", path: "a/周报.md" }, { type: "created", path: "b/周报.md" }])), "a / 周报");
  for (const name of ["answer", "README", "Untitled 2", "未命名", "notes", "index"]) assert.equal(feed.isGeneric(name), true, name);
  assert.equal(feed.isGeneric("产品规划"), false);
});
test("team activity: a moved page shows its present path, archived pages and edits of deleted pages are left out, deletions are one row", () => {
  const commits = [commit(1, "alice", START, [["M", "项目/旧/方案.md"], ["M", "项目/旧/草稿.md"], ["M", "项目/旧/废弃.md"]]),
    commit(2, "maint", START + HOUR_MS, [["D", "项目/旧/方案.md"], ["D", "项目/旧/草稿.md"], ["D", "项目/旧/废弃.md"], ["D", "项目/旧/一.md"], ["A", "产品与研发/方案.md"]])];
  const existing = new Set(["产品与研发/方案.md", "Archive/项目/旧/草稿.md"]);
  const moves = { "项目/旧/方案.md": "产品与研发/方案.md", "项目/旧/草稿.md": "Archive/项目/旧/草稿.md" };
  const fates = { "项目/旧/方案.md": { state: "moved", path: "产品与研发/方案.md" }, "项目/旧/草稿.md": { state: "archived", path: "Archive/项目/旧/草稿.md" } };
  const placed = feed.placeRows(feed.pageRows(commits), { exists: path => existing.has(path), resolve: path => moves[path] || null, fate: path => fates[path] || { state: "deleted" },
    arrived: (path, start) => path === "产品与研发/方案.md" && start !== "项目/旧/方案.md", shown: path => !path.startsWith("Archive/") });
  const alice = placed.filter(item => item.login === "alice");
  assert.deepEqual(alice.map(item => [item.type, item.path, item.gitPath]), [["edited", "产品与研发/方案.md", "项目/旧/方案.md"]]);
  const maint = placed.filter(item => item.login === "maint").map(item => [item.type, item.path]).sort();
  assert.deepEqual(maint, [["deleted", "项目/旧/一.md"], ["deleted", "项目/旧/废弃.md"], ["moved", "产品与研发/方案.md"]]);
  const rows = feed.aggregate(placed);
  assert.equal(rows.filter(item => item.type === "deleted").length, 1);
  assert.equal(rows.find(item => item.type === "deleted").members.length, 2);
  // Moves are hidden by default; an edit by its renamer may still turn out to be a move.
  assert.equal(feed.passes({ type: "moved", login: "maint" }, { actor: "bob" }), false);
  assert.equal(feed.passes({ type: "edited", renamed: true, login: "maint" }, { actor: "bob", hidden: ["edited"] }), true);
  assert.equal(feed.passes({ type: "edited", login: "bob" }, { actor: "bob" }), false);
  assert.equal(feed.passes({ type: "edited", login: "bob" }, { actor: "bob", own: true }), true);
  assert.equal(feed.passes({ type: "edited", login: "carol" }, { actor: "bob", members: ["alice"] }), false);
});
test("team activity: records say what happened, and an edit of properties only shows nothing", () => {
  const at = minutes => new Date(START + minutes * 60000).toISOString();
  const comments = [{ id: "t1", values: { documentId: "t1", text: "这里的口径要统一", owner: "alice" }, history: [{ at: at(5), actor: "alice", patch: {} }], conflicts: {} },
    { id: "r1", values: { documentId: "t1", parentId: "t1", text: "好的", owner: "carol" }, history: [{ at: at(6), actor: "carol", patch: {} }], conflicts: {} },
    { id: "r2", values: { documentId: "t1", parentId: "t1", text: "已改", owner: "carol" }, history: [{ at: at(7), actor: "carol", patch: {} }], conflicts: {} }];
  const decisions = [{ id: "d1", values: { title: "采用新方案", owner: "maint", options: [{ id: "a", label: "通过" }, { id: "b", label: "否决" }], status: "closed", outcome: "a" }, conflicts: {},
    history: [{ at: at(1), actor: "maint", patch: {} }, { at: at(30), actor: "maint", patch: { status: "closed", outcome: "a" } }] }];
  const ballots = [{ id: "d1--alice", values: { decisionId: "d1", choices: ["a"] }, conflicts: {}, history: [{ at: at(10), actor: "alice", patch: { choices: ["a"] } }] }];
  const tasks = [{ id: "k1", values: { title: "整理周报", status: "done", assignee: "carol" }, conflicts: {}, history: [{ at: at(2), actor: "maint", patch: { assignee: "carol" } }, { at: at(20), actor: "carol", patch: { status: "done" } }] }];
  const events = feed.recordEvents({ comments, decisions, ballots, tasks }, { since: START, topicPath: id => (id === "t1" ? "产品/规划.md" : "") });
  const said = Object.fromEntries(events.map(event => [`${event.type}:${event.login}`, event]));
  assert.equal(said["thread:alice"].path, "产品/规划.md"); assert.equal(said["thread:alice"].text, "这里的口径要统一");
  assert.equal(said["reply:carol"].count, 2); assert.equal(said["reply:carol"].text, "已改");
  assert.deepEqual(said["vote:alice"].options, [{ id: "a", label: "通过" }]);
  assert.equal(said["closed:maint"].outcome.label, "通过"); assert.ok(said["decision:maint"]);
  assert.ok(said["task:maint"]); assert.ok(said["completed:carol"]);
  // Before `since` nothing shows; a comment on a page that is gone (no path) shows nothing.
  assert.equal(feed.recordEvents({ comments, decisions, ballots, tasks }, { since: START + HOUR_MS }).length, 0);
  assert.equal(feed.recordEvents({ comments }, { since: START }).length, 0);
  // Body checks: a property change is no edit (unless its person renamed the page: then it is a move).
  const edit = { type: "edited", path: "产品/规划.md" };
  assert.equal(feed.settled(edit, { body: false }), null);
  assert.equal(feed.settled({ ...edit, renamed: true }, { body: false }).type, "moved");
  const changed = feed.whatChanged("---\nupdated: 1\n---\n\n## 渠道\n\n- 社区\n", "---\nupdated: 2\n---\n\n## 渠道\n\n- 社区\n- 播客。还有\n");
  assert.deepEqual(changed, { added: 1, removed: 0, sentence: "播客。", removedSentence: "" });
  assert.equal(feed.whatChanged(null, "---\na: 1\n---\n\n## 新页面\n\n第一句话。第二句。\n").sentence, "第一句话。");
});
test("team activity: 包括我自己的 adds the reader's own rows, also while members are chosen", () => {
  const events = ["bob", "alice", "carol"].map(login => ({ type: "edited", login }));
  const shown = filters => events.filter(event => feed.passes(event, { actor: "bob", ...filters })).map(event => event.login);
  assert.deepEqual(shown({}), ["alice", "carol"]);
  assert.deepEqual(shown({ own: true }), ["bob", "alice", "carol"]);
  assert.deepEqual(shown({ members: ["alice"] }), ["alice"]);
  assert.deepEqual(shown({ members: ["alice"], own: true }), ["bob", "alice"]);
});
test("team activity: an edit of a page renamed later by someone else is read at the path of the editor's own commit", () => {
  const before = "团队/接口.md", after = "团队/接口（第二版）.md";
  const commits = [commit(1, "bob", START, [["M", before]]), commit(2, "maint", START + HOUR_MS, [["R", after, before]])];
  const placed = feed.placeRows(feed.pageRows(commits), places(new Set([after])));
  const bob = placed.find(item => item.login === "bob"), maint = placed.find(item => item.login === "maint");
  assert.deepEqual([bob.type, bob.path, bob.start, bob.last, bob.gitPath], ["edited", after, before, sha(1), before]);
  assert.deepEqual([maint.path, maint.start, maint.last, maint.gitPath, maint.renamed], [after, before, sha(2), after, true]);
});
test("team activity: a deleted page is listed once, as its deletion, never as an edit", () => {
  const commits = [commit(1, "alice", START, [["M", "项目/甲.md"], ["M", "项目/乙.md"]]), commit(2, "alice", START + HOUR_MS, [["D", "项目/乙.md"]]),
    commit(3, "maint", START + 2 * HOUR_MS, [["D", "项目/甲.md"]])];
  const rows = feed.aggregate(feed.placeRows(feed.pageRows(commits), places(new Set())));
  assert.deepEqual(rows.map(item => [item.type, item.login, item.path]), [["deleted", "maint", "项目/甲.md"], ["deleted", "alice", "项目/乙.md"]]);
});
