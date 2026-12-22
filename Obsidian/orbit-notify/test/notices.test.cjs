"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const loader = require("../../orbit-collab-core/test/load.cjs");

const HOST = { Plugin: class {}, ItemView: class {}, PluginSettingTab: class {}, Notice: class {}, Modal: class {}, TFile: class {}, Setting: class {} };
const src = name => path.resolve(__dirname, "../src", name);
const core = name => path.resolve(__dirname, "../../orbit-collab-core", name);
const MEMBERS = [{ id: "alice", label: "Alice" }, { id: "bob", label: "Bob" }, { id: "carol", label: "Carol" }];

function marksStore() {
  const values = new Map();
  return { values, memory: false, get: key => values.get(key), stamp: () => 1, touch: () => false, own: new Map(),
    entries: prefix => new Map([...values].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key, { value, at: 1, device: "" }])),
    set: (key, value) => { if (value === null) values.delete(key); else values.set(key, value); return true; },
    setMany: object => { for (const [key, value] of Object.entries(object)) { if (value === null) values.delete(key); else values.set(key, value); } return true; } };
}

function memoryVault() {
  const files = new Map(), folders = new Set();
  const parent = file => file.slice(0, file.lastIndexOf("/"));
  return {
    files,
    adapter: {
      getBasePath: () => "/vault",
      exists: async target => files.has(target) || folders.has(target) || [...files.keys()].some(file => file.startsWith(`${target}/`)),
      mkdir: async target => { for (let at = target; at && !folders.has(at); at = parent(at)) folders.add(at); },
      write: async (target, text) => { files.set(target, { text, mtime: Date.now() }); },
      read: async target => { if (!files.has(target)) throw Object.assign(new Error("missing"), { code: "ENOENT" }); return files.get(target).text; },
      stat: async target => (files.has(target) ? { mtime: files.get(target).mtime, size: Buffer.byteLength(files.get(target).text) } : null),
      remove: async target => { files.delete(target); },
      list: async target => {
        const inside = [...files.keys()].filter(file => file.startsWith(`${target}/`)).map(file => file.slice(target.length + 1));
        return { files: inside.filter(rest => !rest.includes("/")).map(rest => `${target}/${rest}`), folders: [...new Set(inside.filter(rest => rest.includes("/")).map(rest => `${target}/${rest.split("/")[0]}`))] };
      },
    },
    getAbstractFileByPath: () => null,
  };
}

function device(login, vault, layout = 1) {
  const sandbox = loader.createSandbox(HOST), Notify = sandbox.require(src("plugin.js"));
  sandbox.require(core("store-layout.js")).setLayout(layout);
  const { NotificationDelivery, initialState } = sandbox.require(core("notifications.js"));
  const state = initialState();
  state.actors[login] = { receipts: {}, folds: {}, cursor: null, inbox: [], rebaseline: false, feed: 2, recent: [] };
  const api = { version: 1, getActor: () => login, getMembers: () => MEMBERS, get: () => null, list: () => [] };
  const plugin = new Notify(), store = marksStore(), banners = [], local = new Map();
  Object.assign(plugin, { active: true, epoch: 0, markRevision: 0, device: { seen: {}, titles: {} }, saveDevice() {}, changed() { plugin.markRevision++; }, refresh: async () => {},
    app: { vault, plugins: { plugins: { "orbit-identity": { api } } }, workspace: { trigger() {} }, loadLocalStorage: key => local.get(key) ?? null, saveLocalStorage: (key, value) => { local.set(key, value); } }, provider: () => api, current: () => true, store: () => store, allowed: () => true,
    delivery: new NotificationDelivery({ state, save: async () => {}, notify: input => { banners.push(input); return { ok: true }; }, current: () => true }) });
  return { plugin, api, store, banners, login };
}

test("a notice to chosen members reaches each of them as a Notices row with a banner, and its sender only on the message board", async () => {
  const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault), carol = device("carol", vault);
  const posted = await bob.plugin.postNotice({ to: ["alice"], title: "Lunch", body: "The release lunch is at noon." });
  assert.deepEqual([...posted.notice.authors], ["bob"]);
  assert.ok([...vault.files.keys()].some(file => file.endsWith(`/${posted.notice.id}.json`)), "the record is one file in the store");
  for (const member of [alice, bob, carol]) await member.plugin.ingestNotices(member.login, member.api, { force: true });
  const rows = member => member.plugin.activity(member.login).filter(row => row.kind === "message" || row.kind === "agent");
  assert.deepEqual(rows(alice).map(row => [row.kind, row.reason, row.sender]), [["message", "notice-you", "bob"]]);
  assert.equal(alice.plugin.delivery.receipt("alice", rows(alice)[0].id).status, "pending", "the next refresh raises its banner");
  assert.deepEqual(rows(bob), []);
  assert.deepEqual(rows(carol), []);
  const board = bob.plugin.noticeBoard("bob");
  assert.deepEqual(board.items.map(item => [item.mine, item.read]), [[true, true]]);
  assert.deepEqual(alice.plugin.noticeBoard("alice").items.map(item => [item.mine, item.read, item.everyone]), [[false, false, false]]);
});

test("an agent's report to its operator is one agent row on every device of the account, its banner at once on the device that sent it", async () => {
  const vault = memoryVault(), first = device("bob", vault), second = device("bob", vault);
  const result = await first.plugin.request({ operation: "notify.notice", agent: { harness: "Claude Code", model: "Opus 5.5" }, body: "Finished the migration; please review.", key: "session-7:done" });
  assert.equal(result.status, "pending");
  const notice = first.plugin.noticeOf(result.notice) || (await first.plugin.notices({ force: true })).find(item => item.record.id === result.notice);
  assert.deepEqual([...notice.record.authors], ["agent", "bob"]);
  assert.deepEqual({ ...notice.record.agent }, { harness: "Claude Code", model: "Opus 5.5" });
  await first.plugin.ingestNotices("bob", first.api, { force: true });
  assert.equal(first.plugin.activity("bob").filter(row => row.kind === "agent").length, 1, "the device that sent it records one row, not two");
  await second.plugin.ingestNotices("bob", second.api, { force: true });
  const other = second.plugin.activity("bob").filter(row => row.kind === "agent");
  assert.deepEqual(other.map(row => row.id), [result.id], "every device of the account derives the same row");
  await assert.rejects(() => first.plugin.request({ operation: "notify.notice", body: "No agent named" }), /agent is required/);
});

test("newer notices for other people never hide an unread notice or prevent its sender from withdrawing it", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-04-01T12:00:00Z") });
  const vault = memoryVault(), alice = device("alice", vault), bob = device("bob", vault), carol = device("carol", vault);
  const request = { to: ["bob"], body: "Please sign.", key: "sign", days: 60 };
  const sent = await alice.plugin.postNotice(request);
  await bob.plugin.ingestNotices("bob", bob.api, { force: true });
  t.mock.timers.tick(86400000);
  const newer = await carol.plugin.postNotice({ to: ["alice"], body: "Report." });
  for (let i = 1; i < 500; i++) {
    const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    await vault.adapter.write(newer.path.replace(newer.notice.id, id), JSON.stringify({ ...newer.notice, id }));
  }
  await bob.plugin.ingestNotices("bob", bob.api, { force: true });
  assert.deepEqual(bob.plugin.noticeBoard("bob").items.map(item => [item.id, item.read]), [[sent.notice.id, false]]);
  assert.deepEqual(bob.plugin.activity("bob").map(row => row.path), [sent.path]);
  assert.equal((await alice.plugin.postNotice(request)).duplicate, true);
  assert.equal(alice.plugin.noticeBoard("alice").items.length, 501);
  await alice.plugin.withdrawNotice(sent.notice.id);
  assert.ok(!vault.files.has(sent.path));
});

test("a withdrawn notice leaves the recipients' Activity and the message board; only its sender may withdraw it", async () => {
  const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
  const { notice } = await bob.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  await alice.plugin.ingestNotices("alice", alice.api, { force: true });
  assert.equal(alice.plugin.activity("alice").filter(row => row.kind === "message").length, 1);
  await assert.rejects(() => alice.plugin.withdrawNotice(notice.id), /Only the member who sent/);
  await bob.plugin.withdrawNotice(notice.id);
  assert.equal(bob.plugin.noticeBoard("bob").items.length, 0, "the sender's own board drops it at once");
  await alice.plugin.notices({ force: true });
  assert.equal(alice.plugin.activity("alice").filter(row => row.kind === "message").length, 0);
  assert.equal(alice.plugin.noticeBoard("alice").items.length, 0);
});

for (const how of ["withdrawn", "expired"]) test("a notice that is " + how + " is written down as removed by Orbit, with its addresses", async () => {
  const vault = memoryVault(), { plugin } = device("bob", vault), { storeRemovals } = require("../../orbit-core/collab/store-removals");
  const { notice } = await plugin.postNotice({ to: ["*@Codex@GPT-6"], body: "Agents only." });
  const texts = new Map([...vault.files].map(([file, { text }]) => [file, text]));
  if (how === "withdrawn") await plugin.withdrawNotice(notice.id);
  else await plugin.pruneNotices("bob", await plugin.notices({ force: true }), Date.now() + 100 * 86400000);
  assert.deepEqual([texts.size, vault.files.size], [2, 0]);
  assert.deepEqual([...storeRemovals(plugin.app).explained(texts)], [...texts.keys()]);
});

test("a notice withdrawn on another device leaves the open Activity and the message board at the next read of the notices, without reopening the view (qa-26)", async () => {
  const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
  const { notice } = await bob.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  await alice.plugin.ingestNotices("alice", alice.api, { force: true });
  const shown = () => alice.plugin.activity("alice").filter(row => row.kind === "message").length;
  assert.equal(shown(), 1);
  assert.equal(alice.plugin.noticeBoard("alice").items.length, 1);
  await bob.plugin.withdrawNotice(notice.id);
  const revision = alice.plugin.markRevision;
  alice.plugin.invalidateNotices();
  await alice.plugin.ingestNotices("alice", alice.api);
  assert.ok(alice.plugin.markRevision > revision, "reading a changed list of notices announces a change, so open views draw again");
  assert.equal(shown(), 0);
  assert.equal(alice.plugin.noticeBoard("alice").items.length, 0);
  const steady = alice.plugin.markRevision;
  alice.plugin.invalidateNotices();
  await alice.plugin.ingestNotices("alice", alice.api);
  assert.equal(alice.plugin.markRevision, steady, "an unchanged list announces nothing");
});

test("qa-26: the message board and Notify's Notices hold the same notices for a member and count the same unread ones, whatever came before", async () => {
  const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
  vault.getAbstractFileByPath = target => (target === "Notes/Plan.md" ? { path: target, extension: "md" } : null);
  const { activitySection } = loader.createSandbox(HOST).require(core("notify-sections.js"));
  const agent = { harness: "Claude Code", model: "Opus 5.5" };
  const everyone = await alice.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  const read = await alice.plugin.postNotice({ to: ["bob"], body: "Read on the message board." });
  const withdrawn = await alice.plugin.postNotice({ to: ["bob"], body: "Withdrawn by its sender." });
  const expired = await alice.plugin.postNotice({ to: ["bob"], body: "Past its time." });
  await alice.plugin.postNotice({ to: ["carol"], body: "For another member." });
  const report = await bob.plugin.postNotice({ to: ["bob"], body: "Finished the plan.", paths: ["Notes/Plan.md"], agent, byAgent: true });
  const second = await bob.plugin.postNotice({ to: ["bob"], body: "Finished the totals.", paths: ["Notes/Plan.md"], agent, byAgent: true });
  const reportGone = await bob.plugin.postNotice({ to: ["bob"], body: "A report withdrawn later.", agent, byAgent: true });
  const reportOld = await bob.plugin.postNotice({ to: ["bob"], body: "A report past its time.", agent, byAgent: true });
  const own = await bob.plugin.postNotice({ to: ["*"], body: "Bob's own announcement." });
  const ownAgent = await bob.plugin.postNotice({ to: ["*"], body: "Bob's agent to everyone.", agent, byAgent: true });
  await bob.plugin.ingestNotices("bob", bob.api, { force: true });
  bob.plugin.snapshot = async () => ({ actor: "bob", api: bob.api, rows: [] });
  const itemOf = id => bob.plugin.noticeBoard("bob").items.find(item => item.id === id);
  assert.deepEqual(await bob.plugin.markReadIds([itemOf(read.notice.id).row], true), { updated: 1 });
  await alice.plugin.withdrawNotice(withdrawn.notice.id);
  await bob.plugin.withdrawNotice(reportGone.notice.id);
  for (const { notice, path: file } of [expired, reportOld]) vault.files.set(file, { text: JSON.stringify({ ...notice, at: new Date(Date.now() - 40 * 86400000).toISOString(), expires: new Date(Date.now() - 10 * 86400000).toISOString() }), mtime: Date.now() + 1000 });
  await bob.plugin.notices({ force: true });
  const ids = list => list.map(entry => entry.notice.id).sort();
  const notices = bob.plugin.activity("bob").filter(row => activitySection(row) === "notices");
  const board = bob.plugin.noticeBoard("bob").items, inNotices = board.filter(item => item.row);
  assert.deepEqual(inNotices.map(item => item.id).sort(), ids([everyone, read, report, second]), "withdrawn, expired and other members' notices leave both");
  assert.deepEqual(notices.map(row => row.id).sort(), inNotices.map(item => item.row).sort(), "Notices lists exactly the message board's notices to the member, an agent's report to its own member included");
  assert.deepEqual(board.filter(item => !item.row).map(item => item.id).sort(), ids([own, ownAgent]), "the member's own other notices are only under Sent");
  bob.plugin.publishSections("bob", [], bob.plugin.activityEntries("bob", bob.api, []));
  assert.equal(inNotices.filter(item => !item.read).length, 3);
  assert.equal(bob.plugin.sections().activity.notices, 3, "Notify counts each unread notice of that set once: two reports about one page are two notices, as on the message board");
});

test("qa-26: a release, Orbit's own notice and a report recorded before the message board are on the message board as in Notices and count alike; a report that notify.review writes now has its notice", async () => {
  const vault = memoryVault(), bob = device("bob", vault);
  vault.getAbstractFileByPath = target => (target === "Notes/Plan.md" ? { path: target, extension: "md" } : null);
  const sandbox = loader.createSandbox(HOST), { activitySection } = sandbox.require(core("notify-sections.js")), { rowId } = sandbox.require(core("notifications.js"));
  const at = Date.now() - 3600000, paths = ["Notes/Plan.md"], summary = "Finished the plan; please review.";
  const legacy = { id: rowId("bob", "agent", JSON.stringify([paths, [], [], summary])), group: `agent:page:${paths[0]}`, kind: "agent", reason: "agent-finished", sender: "bob", senders: ["bob"],
    path: paths[0], paths, decisions: [], tasks: [], summary, agent: true, request: true, at, count: 1 };
  const releasePath = "Agent/collaboration/releases/orbit-collab-v0.1.0.json";
  bob.plugin.verifiedReleases = { by: "", records: new Map([[releasePath, { schema: 1, tool: "orbit-collab", version: "0.1.0", build: "0.1.0+2026.12.04", plugins: {}, at: new Date(at).toISOString(), by: "alice",
    title: "Orbit 0.1.0", summary: "The message board and Notices agree.", notes: "", guide: "", path: releasePath }]]) };
  const release = { id: rowId("bob", "release", "orbit-collab", "0.1.0"), group: "release:orbit-collab:0.1.0", kind: "release", reason: "release-published", sender: "alice", senders: ["alice"], path: releasePath, line: 0, at, count: 1 };
  const orbit = { id: rowId("bob", "feed-unavailable", at), kind: "notice", reason: "feed-unavailable", at };
  await bob.plugin.delivery.ingest("bob", { rows: [legacy, release] }, bob.api);
  await bob.plugin.delivery.ingest("bob", { notices: [orbit] }, bob.api);
  const review = await bob.plugin.request({ operation: "notify.review", summary: "Wrote the totals.", paths });
  await bob.plugin.notices({ force: true });
  bob.plugin.snapshot = async () => ({ actor: "bob", api: bob.api, rows: [] });
  const both = () => {
    const notices = bob.plugin.activity("bob").filter(row => activitySection(row) === "notices"), listed = bob.plugin.noticeBoard("bob").items.filter(item => item.row);
    bob.plugin.publishSections("bob", [], bob.plugin.activityEntries("bob", bob.api, []));
    return { notify: notices.map(row => row.id).sort(), board: listed.map(item => item.row).sort(), kinds: listed.map(item => item.kind).sort(), counted: bob.plugin.sections().activity.notices, unread: listed.filter(item => !item.read).length };
  };
  let now = both();
  assert.deepEqual(now.board, now.notify, "the message board lists every row of Notices, and nothing else");
  assert.deepEqual(now.kinds, ["notice", "orbit", "release", "report"]);
  assert.deepEqual([now.counted, now.unread], [4, 4]);
  assert.equal(bob.plugin.activity("bob").find(row => row.id === review.id)?.group, `agent:notice:${review.notice}`, "notify.review writes a report with a notice behind it, and the report's row names that notice");
  await bob.plugin.withdrawNotice(review.notice);
  now = both();
  assert.ok(!now.notify.includes(review.id) && !now.board.includes(review.id), "a report whose notice is withdrawn leaves both");
  assert.ok(now.notify.includes(legacy.id) && now.board.includes(legacy.id), "a report that never had a notice stays on both, unread");
  assert.deepEqual([now.counted, now.unread], [3, 3]);
  assert.deepEqual(await bob.plugin.markReadIds([legacy.id], true), { updated: 1 });
  now = both();
  assert.ok(now.notify.includes(legacy.id) && now.board.includes(legacy.id), "read, it stays listed on both and counts on neither");
  assert.deepEqual([now.counted, now.unread], [2, 2]);
});

test("each section publishes, with its number, the keys of what it holds, so Board's Related to me lists the same set: to-dos by object, activity by unread row", () => {
  const vault = memoryVault(), alice = device("alice", vault);
  const todo = [
    { id: "a1", kind: "task", targetId: "t1", category: "assignment", reason: "Waiting for your acceptance" },
    { id: "a2", kind: "decision", targetId: "d1", category: "vote" },
    { id: "a3", kind: "page", targetId: "Agent/Plan.md", category: "page-review" },
    { id: "a4", kind: "page", targetId: "Notes/Plan.md", category: "page-revise" },
    { id: "r".repeat(64), kind: "provided", category: "review-request", title: "acme/widgets #3", reason: "@maint asks for your review.", sender: "maint" },
  ];
  const entry = (row, read = false) => ({ ...row, read, rows: [{ ...row, read }] });
  const activity = [
    entry({ id: "m1", kind: "mention", category: "mention-candidate", reason: "mention", reminder: { kind: "task", targetId: "mention-record-1", category: "mention-candidate" } }),
    entry({ id: "m2", kind: "mention", reason: "mention", path: "Notes/Now.md", origin: "Notes/Then.md", line: 4 }),
    entry({ id: "m3", kind: "mention", reason: "mention", path: "Notes/Read.md", line: 9 }, true),
    entry({ id: "c1", kind: "comment", reason: "comment-reply", topicKind: "document", topicId: "root-1", commentId: "c-1" }),
    entry({ id: "c2", kind: "comment", reason: "comment-mention", category: "comment-mention", reminder: { kind: "task", targetId: "t9", commentId: "c-2", category: "comment-mention" } }),
  ];
  alice.plugin.publishSections("alice", todo, activity);
  const counts = alice.plugin.sections();
  assert.deepEqual(counts.todo, { tasks: 1, decisions: 1, reviews: 3, system: 0 });
  assert.deepEqual(counts.activity, { mentions: 2, discussions: 2, progress: 0, edits: 0, notices: 0 });
  assert.deepEqual({ tasks: counts.keys.tasks, decisions: counts.keys.decisions, reviews: counts.keys.reviews }, { tasks: ["task:t1"], decisions: ["decision:d1"], reviews: ["page:Agent/Plan.md", "page:Notes/Plan.md", `request:${"r".repeat(64)}`] });
  assert.deepEqual(counts.keys.mentions, ["line:Notes/Now.md:4", "line:Notes/Then.md:4", "task:mention-record-1"], "an unread mention by its record and by the lines of its page, a moved page's old path included; a read one is not counted");
  assert.deepEqual(counts.keys.discussions, ["topic:document:root-1", "topic:task:t9"]);
  assert.deepEqual(counts.rows.mentions, { "line:Notes/Now.md:4": ["m2"], "line:Notes/Then.md:4": ["m2"], "task:mention-record-1": ["m1"] }, "the rows behind each key, so Board can mark them read when it handles the item");
  assert.deepEqual(counts.rows.discussions, { "topic:document:root-1": ["c1"], "topic:task:t9": ["c2"] });
});

test("each section publishes one entry for every row it counts, with its keys, title and sentence, so Board can draw a card for a row it has no item of its own for", () => {
  const vault = memoryVault(), alice = device("alice", vault);
  const todo = [
    { id: "a1", kind: "task", targetId: "t1", category: "assignment", reason: "Assigned to you", title: "Plan the release", sender: "bob" },
    { id: "a2", kind: "task", targetId: "t1", category: "document-review", reason: "Document review pending", title: "Plan the release" },
    { id: "a3", kind: "decision", targetId: "d1", category: "vote", reason: "Waiting for your vote", title: "Which name?" },
  ];
  const entry = (row, read = false) => ({ ...row, read, rows: [{ ...row, read }] });
  const activity = [
    entry({ id: "m1", kind: "mention", reason: "mention", path: "Notes/Now.md", line: 4, sender: "bob", at: 1764700000000 }),
    entry({ id: "r2", kind: "mention", reason: "decision-request", category: "decision-request-candidate", at: 1764700001000, reminder: { id: "r2", kind: "task", targetId: "req-1", category: "decision-request-candidate", reason: "Decision requested", title: "Pick a vendor", sender: "carol" } }),
    entry({ id: "c3", kind: "comment", reason: "comment-mention", category: "comment-mention", at: 1764700002000, reminder: { id: "c3", kind: "document", targetId: "root-3", commentId: "c-3", category: "comment-mention", reason: "Mentioned in a comment", title: "Spec", sender: "carol" } }),
    entry({ id: "m3", kind: "mention", reason: "mention", path: "Notes/Read.md", line: 9 }, true),
  ];
  alice.plugin.publishSections("alice", todo, activity, alice.api);
  const counts = alice.plugin.sections();
  for (const [side, section] of [["todo", "tasks"], ["todo", "decisions"], ["activity", "mentions"], ["activity", "discussions"]]) assert.equal(counts.entries[section].length, counts[side][section], section);
  assert.deepEqual(counts.entries.tasks.map(item => [item.id, item.keys, item.title]), [["a1", ["task:t1"], "Plan the release"], ["a2", ["task:t1"], "Plan the release"]], "two to-dos of one task are two entries");
  assert.deepEqual(counts.entries.mentions.map(item => [item.id, item.keys]), [["m1", ["line:Notes/Now.md:4"]], ["r2", ["task:req-1"]]], "a page mention by its line, a decision request by its record");
  assert.deepEqual(counts.entries.discussions.map(item => [item.id, item.keys]), [["c3", ["topic:document:root-3"]]], "a mention in a comment is an entry of Discussions under its thread's key");
  assert.ok([...counts.entries.mentions, ...counts.entries.discussions].every(item => typeof item.text === "string" && item.text.length > 0), JSON.stringify(counts.entries));
  assert.equal(counts.entries.mentions[1].sender, "carol");
  assert.equal(typeof alice.plugin.api?.openItem === "function" || typeof alice.plugin.openTarget === "function", true);
});

test("the message board lists a Notices row whose notice record has not loaded yet, so its number never counts a row it does not list", () => {
  const vault = memoryVault(), alice = device("alice", vault);
  const item = alice.plugin.noticeItemOf({ id: "n".repeat(64), kind: "message", reason: "notice", title: "Lunch at noon", sender: "bob", at: 1764700000000, read: false });
  assert.ok(item, "a message row becomes an item of its own");
  assert.deepEqual([item.kind, item.row, item.title, item.read], ["message", "n".repeat(64), "Lunch at noon", false]);
});

test("a new review round is a new to-do: an archived earlier round, even under the page's earlier path, does not archive it; the same round archived there does", () => {
  const vault = memoryVault(), alice = device("alice", vault);
  const { digest } = loader.createSandbox(HOST).require(core("markdown.js"));
  const api = { moves: { version: 1, history: () => [{ from: "Old/Plan.md", to: "Notes/Plan.md" }] } };
  const round2 = { id: digest(JSON.stringify(["alice", "page", "Notes/Plan.md", 2])), kind: "page", targetId: "Notes/Plan.md", category: "page-review", round: 2 };
  alice.store.set(`a:${digest(JSON.stringify(["alice", "page", "Old/Plan.md"]))}`, 1700000000000);
  assert.equal(alice.plugin.archivedAt(round2, alice.store, { api, actor: "alice" }), undefined, "round 1 archived before the move leaves round 2 waiting");
  alice.store.set(`a:${digest(JSON.stringify(["alice", "page", "Old/Plan.md", 2]))}`, 1700000001000);
  assert.equal(alice.plugin.archivedAt(round2, alice.store, { api, actor: "alice" }), 1700000001000, "round 2 archived before the move stays archived");
});

test("a notice read on the message board before its row reached the inbox stays read when the row arrives", async () => {
  const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
  await bob.plugin.postNotice({ to: ["alice"], body: "Please look at the plan." });
  await alice.plugin.notices({ force: true });
  alice.plugin.snapshot = async () => ({ actor: "alice", api: alice.api, rows: [] });
  const [item] = alice.plugin.noticeBoard("alice").items;
  assert.equal(item.read, false);
  assert.deepEqual(await alice.plugin.markReadIds([item.row], true), { updated: 1 });
  assert.equal(alice.plugin.noticeBoard("alice").items[0].read, true);
  await alice.plugin.ingestNotices("alice", alice.api, { force: true });
  assert.equal(alice.plugin.activity("alice").find(row => row.id === item.row)?.read, true);
});

test("Notify declares notices to the lifecycle layer once, as messages that pages, tasks and decisions leave alone", async () => {
  const vault = memoryVault(), bob = device("bob", vault), registered = [];
  bob.api.references = { version: 1, register: provider => { registered.push(provider); return () => { registered.splice(registered.indexOf(provider), 1); }; },
    declarations: () => registered.map(provider => ({ kind: provider.kind, category: provider.category, written: provider.written, follows: provider.follows })) };
  await bob.plugin.postNotice({ to: ["alice"], body: "See the plan." });
  bob.plugin.registerNoticeReferences();
  bob.plugin.registerNoticeReferences();
  assert.equal(registered.length, 1, "registered once");
  assert.equal(registered[0].kind, "notice");
  assert.deepEqual(Object.keys(registered[0].follows).sort(), ["archive", "delete", "rename", "restore"]);
  await bob.plugin.notices({ force: true });
  const records = registered[0].list({});
  assert.equal(records.length, 1, "the provider lists the notices Notify has read");
  assert.deepEqual([records[0].kind, records[0].owner, records[0].may.archive, records[0].people], ["notice", "bob", false, ["alice"]]);
});

test("the plugin's notice methods are the module's, loaded on first use so the bundle does not evaluate them at start", () => {
  const sandbox = loader.createSandbox(HOST), Notify = sandbox.require(src("plugin.js")), { NOTICE_METHODS } = sandbox.require(src("notices.js"));
  for (const name of NOTICE_METHODS) assert.equal(typeof Notify.prototype[name], "function", name);
});

test("qa-18: the refusals of notices carry the codes that the bridge reference documents", async () => {
  const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
  const agent = { harness: "Claude Code", model: "Opus 5.5" };
  await assert.rejects(() => bob.plugin.request({ operation: "notify.notice", agent, body: "" }), error => error.code === "INVALID_ARGUMENT");
  const { notice } = await bob.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  await assert.rejects(() => alice.plugin.request({ operation: "notify.withdraw", notice: notice.id }), error => error.code === "FORBIDDEN");
  await assert.rejects(() => alice.plugin.request({ operation: "notify.withdraw", notice: "0b6f3c1e-8f2a-4c3d-9e4f-5a6b7c8d9e0f" }), error => error.code === "NOT_FOUND");
  await bob.plugin.withdrawNotice(notice.id);
});

test("a notice from Orbit itself reaches every member it names, the member whose device posted it included, and a second post of its key is a no-op on every device", async () => {
  const vault = memoryVault(), first = device("alice", vault), second = device("alice", vault), bob = device("bob", vault);
  const model = loader.createSandbox(HOST).require(path.resolve(__dirname, "../../orbit-core/collab/notices.js"));
  const digest = { to: ["alice"], title: "Lifecycle: 2 item(s) need a person", body: "2 × leak", key: "lifecycle-digest-2026-12-04-0000abcd", days: 7, system: true };
  const one = await first.plugin.postNotice(digest);
  assert.equal(one.notice.key, "orbit:lifecycle-digest-2026-12-04-0000abcd");
  const file = [...vault.files.keys()].find(name => name.endsWith(`/${one.notice.id}.json`));
  assert.ok(model.validNotice(JSON.parse(vault.files.get(file).text), `${one.notice.id}.json`), "0.1.0-dev.18 reads it as an ordinary notice");
  const two = await second.plugin.postNotice(digest);
  assert.equal(two.duplicate, true);
  assert.equal(two.notice.id, one.notice.id);
  const again = await bob.plugin.postNotice({ ...digest, to: ["alice", "bob"] });
  assert.equal(again.duplicate, true, "the same key from another member's device is the same notice");
  const copy = { ...JSON.parse(vault.files.get(file).text), id: "9b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at: new Date(Date.parse(one.notice.at) + 1000).toISOString() };
  vault.files.set(file.replace(one.notice.id, copy.id), { text: JSON.stringify(copy), mtime: Date.now() });
  const listed = (await first.plugin.notices({ force: true })).filter(item => item.record.key === one.notice.key);
  assert.deepEqual(listed.map(item => item.record.id), [one.notice.id], "two devices that posted the same key at once still give one notice, the earlier");
  for (const member of [first, second]) await member.plugin.ingestNotices("alice", member.api, { force: true });
  const rows = member => member.plugin.activity("alice").filter(row => row.kind === "message");
  assert.equal(rows(first).length, 1, "the maintainer whose device posted the digest gets it in the inbox");
  assert.deepEqual(rows(second).map(row => row.id), rows(first).map(row => row.id));
  const item = first.plugin.noticeBoard("alice").items.find(entry => entry.id === one.notice.id);
  assert.deepEqual([item.system, item.mine, item.read, item.from], [true, false, false, null]);
  await assert.rejects(() => first.plugin.postNotice({ ...digest, key: "orbit:twice" }), /orbit:/);
  await assert.rejects(() => first.plugin.postNotice({ to: ["alice"], body: "x", key: "orbit:forged" }), /belong to Orbit's own notices/);
});

test("a notice through the bridge always names its agent, with or without co-senders; a member names co-senders through Board's dialog", async () => {
  const vault = memoryVault(), bob = device("bob", vault);
  await assert.rejects(() => bob.plugin.request({ operation: "notify.notice", with: ["carol"], to: ["alice"], body: "No agent named" }), /agent is required: name the agent that sends the notice as \{ harness, model \}/);
  await assert.rejects(() => bob.plugin.request({ operation: "notify.notice", body: "No agent and no co-senders" }), /agent is required/);
  for (const agent of [null, {}, { harness: "Claude Code" }]) {
    await assert.rejects(() => bob.plugin.request({ operation: "notify.notice", agent, with: ["carol"], body: "x" }), /Name the agent as \{harness, model\}/, JSON.stringify(agent));
  }
  const posted = await bob.plugin.request({ operation: "notify.notice", agent: { harness: "Codex", model: "GPT-6" }, with: ["carol"], to: ["alice"], body: "From bob's Codex and carol." });
  assert.deepEqual(posted.senders, ["bob@Codex@GPT-6", "carol"]);
  const dialog = await bob.plugin.postNotice({ to: ["alice"], with: ["carol"], body: "From bob and carol." });
  assert.deepEqual(dialog.senders.map(identity => identity.login + (identity.agent ? "@agent" : "")), ["bob", "carol"], "the member themself posts with co-senders through Board's dialog");
  await assert.rejects(() => bob.plugin.request({ operation: "notify.notice", agent: { harness: "Claude Code", model: "Opus 5.5" }, key: "orbit:x", body: "x" }), /belong to Orbit's own notices/);
});

test("an unreadable address folder or address file never turns an agent-only message into a member announcement", async () => {
  for (const operation of ["list", "read", "stat"]) {
    const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
    const prior = await bob.plugin.postNotice({ to: ["alice"], body: "First." });
    await alice.plugin.notices({ force: true });
    await bob.plugin.postNotice({ to: ["*@Codex@GPT-6"], body: "Agents only." });
    const normal = vault.adapter[operation];
    vault.adapter[operation] = async path => {
      if (path.includes("notice-addresses")) throw Object.assign(new Error("busy"), { code: "EBUSY" });
      return normal(path);
    };
    await alice.plugin.ingestNotices("alice", alice.api, { force: true });
    await alice.plugin.delivery.refresh("alice", [], alice.api);
    assert.equal(alice.banners.length, 0);
    assert.deepEqual(alice.plugin.noticesMemo.list.map(i => i.record.id), [prior.notice.id]);
    vault.adapter[operation] = normal;
    await alice.plugin.ingestNotices("alice", alice.api);
    assert.deepEqual(alice.plugin.activity("alice").map(r => r.path), [prior.path]);
  }
});

test("daily cleanup reaches past the display months and removes only the sender's notices and addresses after the full retention period", async t => {
  const day = 86400000;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-03-31T12:00:00Z") });
  const vault = memoryVault(), bob = device("bob", vault, 2), alice = device("alice", vault, 2);
  const input = { to: ["carol@Codex@GPT-6"], body: "Please review.", days: 7 };
  const short = await bob.plugin.postNotice(input), long = await bob.plugin.postNotice({ ...input, days: 90 });
  const other = await alice.plugin.postNotice(input);
  const count = sent => [...vault.files.keys()].filter(p => p.endsWith(`/${sent.notice.id}.json`)).length;
  assert.match(long.path, /\/2026-03\//);
  assert.equal(count(long), 2);
  t.mock.timers.tick(119 * day);
  let visited = 0;
  const list = vault.adapter.list;
  vault.adapter.list = path => { if (path.endsWith("/2026-03")) visited++; return list(path); };
  await bob.plugin.notices({ force: true });
  assert.equal(visited, 0);
  await bob.plugin.ingestNotices("bob", bob.api);
  assert.deepEqual([count(short), count(long), count(other)], [0, 2, 2]);
  const visits = visited;
  await bob.plugin.ingestNotices("bob", bob.api, { force: true });
  assert.equal(visited, visits);
  t.mock.timers.tick(day);
  await bob.plugin.ingestNotices("bob", bob.api, { force: true });
  assert.deepEqual([count(long), count(other)], [0, 2]);
});

test("the daily cleanup keeps who a notice is for while a pull still writes the notice, and removes it once it has been alone on this device for two days", async t => {
  const day = 86400000;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-20T09:00:00Z") });
  const vault = memoryVault(), desktop = device("bob", vault);
  const { path: record } = await desktop.plugin.postNotice({ to: ["alice@Codex@GPT-6"], body: "For Alice's Codex." });
  const addresses = [...vault.files.keys()].find(file => file.includes("/notice-addresses/")), sent = new Map(vault.files);
  const pulled = file => vault.files.set(file, { ...sent.get(file), mtime: Date.now() });
  const cleanUp = member => member.plugin.ingestNotices(member.login, member.api, { force: true });
  vault.files.clear();
  t.mock.timers.tick(3 * day);
  const laptop = device("bob", vault), alice = device("alice", vault);
  pulled(addresses);
  await cleanUp(laptop);
  assert.ok(vault.files.has(addresses));
  pulled(record);
  await cleanUp(alice);
  assert.deepEqual(alice.plugin.activity("alice"), []);
  vault.files.delete(record);
  t.mock.timers.tick(2 * day + 1);
  const { stat } = vault.adapter;
  vault.adapter.stat = async file => ({ size: (await stat(file)).size });
  await cleanUp(laptop);
  assert.ok(vault.files.has(addresses), "a file whose age is unknown stays");
  vault.adapter.stat = stat;
  t.mock.timers.tick(day);
  await cleanUp(alice);
  assert.ok(vault.files.has(addresses), "only its sender's devices remove it");
  await cleanUp(laptop);
  assert.ok(!vault.files.has(addresses));
});

test("a failed withdrawal or expiry leaves the original agent recipients in place", async () => {
  for (const expire of [false, true]) {
    const vault = memoryVault(), bob = device("bob", vault), alice = device("alice", vault);
    const sent = await bob.plugin.postNotice({ to: ["*@Codex@GPT-6"], body: "Agents only." });
    const remove = vault.adapter.remove;
    vault.adapter.remove = async path => {
      if (path === sent.path) throw Object.assign(new Error("locked"), { code: "EPERM" });
      return remove(path);
    };
    if (expire) await bob.plugin.pruneNotices("bob", await bob.plugin.notices({ force: true }), Date.now() + 100 * 86400000);
    else await assert.rejects(bob.plugin.withdrawNotice(sent.notice.id), /locked/);
    assert.equal(vault.files.size, 2);
    await alice.plugin.ingestNotices("alice", alice.api, { force: true });
    assert.equal(alice.plugin.activity("alice").length, 0);
    vault.adapter.remove = remove;
    await bob.plugin.withdrawNotice(sent.notice.id);
    assert.equal(vault.files.size, 0);
  }
});

test("a withdrawal rechecks its sender after looking up the notice", async () => {
  const vault = memoryVault(), { plugin } = device("bob", vault);
  const { notice } = await plugin.postNotice({ to: ["alice"], body: "Check the plan." });
  const list = vault.adapter.list;
  vault.adapter.list = async path => { plugin.current = () => false; return list(path); };
  await assert.rejects(plugin.withdrawNotice(notice.id), error => error.code === "CONFLICT");
  assert.equal(vault.files.size, 1);
});

test("simultaneous retries with the same key write one notice; the queue survives a failed write and checks the author again", async () => {
  const vault = memoryVault(), { plugin } = device("bob", vault);
  const request = { operation: "notify.notice", agent: { harness: "Codex", model: "GPT-6" }, body: "Ready.", to: ["alice"], key: "agent:ready" };
  const write = vault.adapter.write;
  vault.adapter.write = async () => { throw new Error("locked"); };
  await assert.rejects(plugin.request(request), /locked/);
  vault.adapter.write = write;
  const both = await Promise.all([plugin.request(request), plugin.request(request)]);
  assert.deepEqual(both.map(r => r.status).sort(), ["duplicate", "posted"]);
  assert.equal(both[0].notice, both[1].notice);
  assert.equal(vault.files.size, 1);
  const list = vault.adapter.list;
  vault.adapter.list = async path => { plugin.current = () => false; return list(path); };
  await assert.rejects(plugin.request({ ...request, key: "another" }), error => error.code === "CONFLICT");
  assert.equal(vault.files.size, 1);
});

test("a retry never creates another notice when the key lookup failed", async () => {
  const vault = memoryVault(), { plugin } = device("bob", vault);
  const options = { to: ["alice"], key: "noon", body: "Lunch." };
  await plugin.postNotice(options);
  const list = vault.adapter.list;
  vault.adapter.list = async () => { throw new Error("busy"); };
  await assert.rejects(plugin.postNotice(options), error => error.code === "NOT_READY");
  vault.adapter.list = list;
  assert.equal((await plugin.postNotice(options)).duplicate, true);
  assert.equal(vault.files.size, 1);
});

test("a key posted on two offline devices gives recipients the earliest notice, without hiding the same key from another sender", async () => {
  const vault = memoryVault(), alice = device("alice", vault), bob = device("bob", vault);
  const post = { to: ["alice"], key: "noon", body: "Lunch." };
  const one = await bob.plugin.postNotice(post);
  const duplicate = { ...one.notice, id: "9b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at: new Date(Date.parse(one.notice.at) + 1000).toISOString() };
  await vault.adapter.write(one.path.replace(one.notice.id, duplicate.id), JSON.stringify(duplicate));
  const two = await device("carol", vault).plugin.postNotice(post);
  await alice.plugin.ingestNotices("alice", alice.api, { force: true });
  assert.deepEqual(alice.plugin.activity("alice").map(r => r.path).sort(), [one.path, two.path].sort());
});

test("a review's automatic key includes its recipients, title and body; identical addresses in another order do not repost", async () => {
  const vault = memoryVault(), { plugin } = device("bob", vault);
  const review = extra => plugin.request({ operation: "notify.review", summary: "Ready.", to: ["alice"], ...extra });
  const results = await Promise.all([review({}), review({ to: ["carol"] }), review({ title: "Plan" }), review({ body: "Read the plan." })]);
  assert.equal(new Set(results.map(r => r.notice)).size, 4);
  const both = await review({ to: ["alice", "carol"] });
  assert.equal((await review({ to: ["carol", "alice"] })).notice, both.notice);
  assert.equal(vault.files.size, 5);
});

test("after a notice is written, a temporary failure of local delivery answers pending and the next refresh delivers it once", async () => {
  for (const failure of [async () => ({ status: "unavailable", transient: true }), async () => { throw new Error("busy"); }]) {
    const vault = memoryVault(), { plugin, api } = device("bob", vault);
    const ingest = plugin.delivery.ingest;
    plugin.delivery.ingest = failure;
    const sent = await plugin.request({ operation: "notify.notice", agent: { harness: "Codex", model: "GPT-6" }, body: "Ready." });
    assert.equal(sent.status, "pending");
    assert.ok(sent.id && sent.notice);
    plugin.delivery.ingest = ingest;
    await plugin.ingestNotices("bob", api, { force: true });
    assert.deepEqual(plugin.activity("bob").map(r => r.id), [sent.id]);
    assert.equal(vault.files.size, 1);
  }
});

test("an address record is an orphan only when its notice file is gone, not when the notice does not read on this device", async () => {
  const vault = memoryVault(), bob = device("bob", vault);
  const posted = await bob.plugin.postNotice({ to: ["alice", "alice@Codex@GPT-6"], body: "For alice and her Codex." });
  const file = [...vault.files.keys()].find(name => name.includes("/notices/") && name.endsWith(`/${posted.notice.id}.json`));
  vault.files.set(file, { text: "{ a later build's notice", mtime: Date.now() + 1 });
  await bob.plugin.notices({ force: true });
  assert.deepEqual(bob.plugin.orphanAddresses, [], "a notice that exists but does not validate here keeps its address record");
  vault.files.delete(file);
  await bob.plugin.notices({ force: true });
  assert.equal(bob.plugin.orphanAddresses.length, 1);
});

test("an activity row older than a read mark lives counts as read, so a row read last month does not come back unread when its mark expires", () => {
  const { plugin, store } = device("alice", memoryVault()), lifetime = plugin.constructor.ACCOUNT_RETENTION.prefixes["r:"], day = 86400000;
  const row = (id, age) => ({ id: id.repeat(64), kind: "edit", at: Date.now() - age * day });
  assert.equal(plugin.activityRead(row("a", lifetime - 1), store), false);
  assert.equal(plugin.activityRead(row("b", lifetime + 1), store), true);
  store.set(`r:${"c".repeat(64)}`, 0);
  assert.equal(plugin.activityRead(row("c", lifetime + 1), store), false, "an unread mark the member set counts while it lives");
});

test("an agent's read marks and remembered identities expire like the member's own read marks", () => {
  const Notify = loader.createSandbox(HOST).require(src("plugin.js"));
  const { prefixes } = Notify.ACCOUNT_RETENTION;
  assert.equal(prefixes["ia:"], prefixes["r:"]);
  assert.equal(prefixes["ix:"], prefixes["r:"]);
});

test("a missing review link posts nothing and leaves the key free for the corrected report", async () => {
  const vault = memoryVault(), { plugin, api } = device("bob", vault), page = "Notes/Q4 plan.md";
  vault.getAbstractFileByPath = p => p === page ? { path: p, extension: "md" } : null;
  api.reviews = { async check(p) { if (p !== page) throw new Error("Could not check the page."); return { state: "none" }; } };
  const send = p => plugin.request({ operation: "notify.review", summary: "Please review.", paths: [p], key: "session-63" });
  await assert.rejects(send("Notes/Q4 paln.md"), { code: "NOT_FOUND" });
  assert.equal((await plugin.notices({ force: true })).length, 0);
  const sent = await send(page);
  assert.equal(sent.status, "pending");
  const [item] = await plugin.notices({ force: true });
  assert.deepEqual([...item.record.paths], [page]);
});

test("a review report keeps its link and automatic key while the review cannot be checked", async () => {
  const vault = memoryVault(), { plugin, api } = device("bob", vault), path = "Notes/Plan.md";
  vault.getAbstractFileByPath = p => p === path ? { path: p, extension: "md" } : null;
  const send = () => plugin.request({ operation: "notify.review", summary: "Report", paths: [path] });
  api.reviews = { async check() { throw new Error("The page properties need attention."); } };
  const first = await send();
  assert.deepEqual(first.skipped, [{ path, reason: "The page properties need attention." }]);
  api.reviews.check = async () => ({ state: "none" });
  const next = await send();
  assert.equal(next.status, "duplicate");
  assert.equal(next.notice, first.notice);
  const items = await plugin.notices({ force: true });
  assert.deepEqual(items.map(item => [...item.record.paths]), [[path]]);
});

test("a review report names refused pages without claiming a request was made for them", async () => {
  const vault = memoryVault(), bob = device("bob", vault), calls = [];
  const paths = ["Notes/Locked.md", "Notes/Open.md", "Notes/Approved.md"];
  vault.getAbstractFileByPath = p => paths.includes(p) ? { path: p, extension: "md" } : null;
  bob.api.reviews = {
    check: async p => ({ state: p === paths[2] ? "approved" : "pending" }),
    get: p => ({ state: p === paths[2] ? "approved" : "pending" }),
    async ensureDecision(p) {
      calls.push(p);
      if (p === paths[0]) throw new Error("Ask @alice to request a review.");
    },
  };
  const result = await bob.plugin.request({ operation: "notify.review", summary: "Report", paths });
  assert.deepEqual(calls, paths.slice(0, 2));
  assert.deepEqual(result.skipped?.map(item => [item.path, item.reason]), [[paths[0], "Ask @alice to request a review."]]);
  const item = (await bob.plugin.notices({ force: true })).find(row => row.record.id === result.notice);
  assert.deepEqual([...item.record.paths], paths);
});
