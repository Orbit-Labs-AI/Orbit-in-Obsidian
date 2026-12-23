"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { createMembers, identityApi, notifyHost } = require("./helpers/notify.cjs");

const DAY = 86400000;
const CLAUDE = Object.freeze({ harness: "Claude Code", model: "Opus 5.5" }), CODEX = Object.freeze({ harness: "Codex", model: "GPT-6" });
const PLAN = "Notes/Plan.md";

function team(t, options) {
  const members = createMembers(t, options), { disk } = members;
  const stored = () => disk.paths("").filter(path => /\/notice(?:s|-addresses)\//.test(path));
  return { ...members, stored, filesOf: ({ id }) => stored().filter(path => path.endsWith("/" + id + ".json")) };
}
const readNotices = ({ plugin, login, api }) => plugin.ingestNotices(login, api, { force: true });
const activityOf = ({ plugin, login }, ...kinds) => plugin.activity(login).filter(row => !kinds.length || kinds.includes(row.kind));
const boardOf = ({ plugin, login }) => plugin.noticeBoard(login).items;
const daysAgo = (clock, days) => new Date(clock.now() - days * DAY).toISOString();
const signOut = ({ app }) => { app.plugins.plugins["orbit-identity"] = { api: identityApi({ actor: "carol" }) }; };

test("a notice to chosen members reaches each of them as a Notices row with a banner, and its sender only on the message board", async t => {
  const { device, filesOf } = team(t), bob = await device("bob"), alice = await device("alice"), carol = await device("carol");
  const posted = await bob.plugin.postNotice({ to: ["alice"], title: "Lunch", body: "The release lunch is at noon." });
  assert.deepEqual([...posted.notice.authors], ["bob"]);
  assert.deepEqual(filesOf(posted.notice), [posted.path], "the record is one file in the store");
  for (const member of [alice, bob, carol]) await readNotices(member);
  const [row] = activityOf(alice, "message", "agent");
  assert.deepEqual(activityOf(alice, "message", "agent").map(({ kind, reason, sender }) => [kind, reason, sender]), [["message", "notice-you", "bob"]]);
  assert.equal(alice.plugin.delivery.receipt("alice", row.id).status, "pending", "the next refresh raises its banner");
  assert.deepEqual(activityOf(bob, "message", "agent"), []);
  assert.deepEqual(activityOf(carol, "message", "agent"), []);
  assert.deepEqual(boardOf(bob).map(item => [item.mine, item.read]), [[true, true]]);
  assert.deepEqual(boardOf(alice).map(item => [item.mine, item.read, item.everyone]), [[false, false, false]]);
});

test("an agent's report to its operator is one agent row on every device of the account, its banner at once on the device that sent it", async t => {
  const { device } = team(t), first = await device("bob"), second = await device("bob");
  const result = await first.plugin.request({ operation: "notify.notice", agent: CLAUDE, body: "Finished the migration; please review.", key: "session-7:done" });
  assert.equal(result.status, "pending");
  const notice = first.plugin.noticeOf(result.notice) || (await first.plugin.notices({ force: true })).find(item => item.record.id === result.notice);
  assert.deepEqual([...notice.record.authors], ["agent", "bob"]);
  assert.deepEqual({ ...notice.record.agent }, CLAUDE);
  await readNotices(first);
  assert.equal(activityOf(first, "agent").length, 1, "the device that sent it records one row, not two");
  await readNotices(second);
  assert.deepEqual(activityOf(second, "agent").map(row => row.id), [result.id], "every device of the account derives the same row");
  await assert.rejects(() => first.plugin.request({ operation: "notify.notice", body: "No agent named" }), /agent is required/);
});

test("newer notices for other people never hide an unread notice or prevent its sender from withdrawing it", async t => {
  const { clock, disk, device } = team(t), alice = await device("alice"), bob = await device("bob"), carol = await device("carol");
  const request = { to: ["bob"], body: "Please sign.", key: "sign", days: 60 };
  const sent = await alice.plugin.postNotice(request);
  await readNotices(bob);
  await clock.advance(DAY);
  const newer = await carol.plugin.postNotice({ to: ["alice"], body: "Report." });
  for (const { host } of [alice, bob, carol]) host.vault.adapter.unwatch();
  for (let index = 1; index < 500; index++) {
    const id = "00000000-0000-4000-8000-" + String(index).padStart(12, "0");
    disk.outside.write(newer.path.replace(newer.notice.id, id), JSON.stringify({ ...newer.notice, id }));
  }
  await readNotices(bob);
  assert.deepEqual(boardOf(bob).map(item => [item.id, item.read]), [[sent.notice.id, false]]);
  assert.deepEqual(activityOf(bob).map(row => row.path), [sent.path]);
  assert.equal((await alice.plugin.postNotice(request)).duplicate, true);
  assert.equal(boardOf(alice).length, 501);
  await alice.plugin.withdrawNotice(sent.notice.id);
  assert.ok(!disk.exists(sent.path));
});

test("a withdrawn notice leaves the recipients' Activity and the message board; only its sender may withdraw it", async t => {
  const { device } = team(t), bob = await device("bob"), alice = await device("alice");
  const { notice } = await bob.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  await readNotices(alice);
  assert.equal(activityOf(alice, "message").length, 1);
  await assert.rejects(() => alice.plugin.withdrawNotice(notice.id), /Only the member who sent/);
  await bob.plugin.withdrawNotice(notice.id);
  assert.equal(boardOf(bob).length, 0, "the sender's own board drops it at once");
  await alice.plugin.notices({ force: true });
  assert.equal(activityOf(alice, "message").length, 0);
  assert.equal(boardOf(alice).length, 0);
});

for (const how of ["withdrawn", "expired"]) test("a notice that is " + how + " is written down as removed by Orbit, with its addresses", async t => {
  const { clock, disk, device, filesOf } = team(t), { app, plugin } = await device("bob"), { storeRemovals } = require("../../orbit-core/collab/store-removals");
  const { notice } = await plugin.postNotice({ to: ["*@Codex@GPT-6"], body: "Agents only." }), texts = new Map(filesOf(notice).map(path => [path, disk.text(path)]));
  if (how === "withdrawn") await plugin.withdrawNotice(notice.id);
  else await plugin.pruneNotices("bob", await plugin.notices({ force: true }), clock.now() + 100 * DAY);
  assert.deepEqual([texts.size, filesOf(notice)], [2, []]);
  assert.deepEqual([...storeRemovals(app).explained(texts)], [...texts.keys()]);
});

test("a notice withdrawn on another device leaves the open Activity and the message board at the next read of the notices, without reopening the view", async t => {
  const { device } = team(t), bob = await device("bob"), alice = await device("alice");
  const { notice } = await bob.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  await readNotices(alice);
  const shown = () => [activityOf(alice, "message").length, boardOf(alice).length];
  const readAgain = async () => {
    const before = alice.plugin.markRevision;
    alice.plugin.invalidateNotices();
    await alice.plugin.ingestNotices("alice", alice.api);
    return alice.plugin.markRevision > before;
  };
  assert.deepEqual(shown(), [1, 1]);
  await bob.plugin.withdrawNotice(notice.id);
  assert.equal(await readAgain(), true, "reading a changed list of notices announces a change, so open views draw again");
  assert.deepEqual(shown(), [0, 0]);
  assert.equal(await readAgain(), false, "an unchanged list announces nothing");
});

test("the message board and Notify's Notices hold the same notices for a member and count the same unread ones, whatever came before", async t => {
  const { clock, disk, device } = team(t, { files: { [PLAN]: "The plan" } }), bob = await device("bob"), alice = await device("alice");
  const { activitySection } = bob.source("orbit-collab-core/notify-sections.js");
  const everyone = await alice.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  const read = await alice.plugin.postNotice({ to: ["bob"], body: "Read on the message board." });
  const withdrawn = await alice.plugin.postNotice({ to: ["bob"], body: "Withdrawn by its sender." });
  const expired = await alice.plugin.postNotice({ to: ["bob"], body: "Past its time." });
  await alice.plugin.postNotice({ to: ["carol"], body: "For another member." });
  const byAgent = { agent: CLAUDE, byAgent: true };
  const report = await bob.plugin.postNotice({ to: ["bob"], body: "Finished the plan.", paths: [PLAN], ...byAgent });
  const second = await bob.plugin.postNotice({ to: ["bob"], body: "Finished the totals.", paths: [PLAN], ...byAgent });
  const reportGone = await bob.plugin.postNotice({ to: ["bob"], body: "A report withdrawn later.", ...byAgent });
  const reportOld = await bob.plugin.postNotice({ to: ["bob"], body: "A report past its time.", ...byAgent });
  const own = await bob.plugin.postNotice({ to: ["*"], body: "Bob's own announcement." });
  const ownAgent = await bob.plugin.postNotice({ to: ["*"], body: "Bob's agent to everyone.", ...byAgent });
  await readNotices(bob);
  const itemOf = ({ notice }) => boardOf(bob).find(item => item.id === notice.id);
  assert.deepEqual(await bob.plugin.markReadIds([itemOf(read).row], true), { updated: 1 });
  await alice.plugin.withdrawNotice(withdrawn.notice.id);
  await bob.plugin.withdrawNotice(reportGone.notice.id);
  await clock.advance(1000);
  for (const { notice, path } of [expired, reportOld]) disk.outside.write(path, JSON.stringify({ ...notice, at: daysAgo(clock, 40), expires: daysAgo(clock, 10) }));
  await bob.plugin.notices({ force: true });
  const ids = list => list.map(entry => entry.notice.id).sort();
  const notices = activityOf(bob).filter(row => activitySection(row) === "notices");
  const board = boardOf(bob), inNotices = board.filter(item => item.row);
  assert.deepEqual(inNotices.map(item => item.id).sort(), ids([everyone, read, report, second]), "withdrawn, expired and other members' notices leave both");
  assert.deepEqual(notices.map(row => row.id).sort(), inNotices.map(item => item.row).sort(), "Notices lists exactly the message board's notices to the member, an agent's report to its own member included");
  assert.deepEqual(board.filter(item => !item.row).map(item => item.id).sort(), ids([own, ownAgent]), "the member's own other notices are only under Sent");
  bob.plugin.publishSections("bob", [], bob.plugin.activityEntries("bob", bob.api, []));
  assert.equal(inNotices.filter(item => !item.read).length, 3);
  assert.equal(bob.plugin.sections().activity.notices, 3, "Notify counts each unread notice of that set once: two reports about one page are two notices, as on the message board");
});

test("a release, Orbit's own notice and a report recorded before the message board are on the message board as in Notices and count alike; a report that notify.review writes now has its notice", async t => {
  const { clock, device } = team(t, { files: { [PLAN]: "The plan" } }), bob = await device("bob"), { plugin, api } = bob;
  const { activitySection } = bob.source("orbit-collab-core/notify-sections.js"), { rowId } = bob.source("orbit-collab-core/notifications.js");
  const at = clock.now() - 3600000, paths = [PLAN], summary = "Finished the plan; please review.";
  const legacy = { id: rowId("bob", "agent", JSON.stringify([paths, [], [], summary])), group: "agent:page:" + PLAN, kind: "agent", reason: "agent-finished", sender: "bob", senders: ["bob"],
    path: PLAN, paths, decisions: [], tasks: [], summary, agent: true, request: true, at, count: 1 };
  const releasePath = "Agent/collaboration/releases/orbit-collab-v0.1.0.json";
  plugin.verifiedReleases = { by: "", records: new Map([[releasePath, { schema: 1, tool: "orbit-collab", version: "0.1.0", build: "0.1.0+2026.12.04", plugins: {}, at: new Date(at).toISOString(), by: "alice",
    title: "Orbit 0.1.0", summary: "The message board and Notices agree.", notes: "", guide: "", path: releasePath }]]) };
  const release = { id: rowId("bob", "release", "orbit-collab", "0.1.0"), group: "release:orbit-collab:0.1.0", kind: "release", reason: "release-published", sender: "alice", senders: ["alice"], path: releasePath, line: 0, at, count: 1 };
  const orbit = { id: rowId("bob", "feed-unavailable", at), kind: "notice", reason: "feed-unavailable", at };
  await plugin.delivery.ingest("bob", { rows: [legacy, release] }, api);
  await plugin.delivery.ingest("bob", { notices: [orbit] }, api);
  const review = await plugin.request({ operation: "notify.review", summary: "Wrote the totals.", paths });
  await plugin.notices({ force: true });
  const both = () => {
    const notices = activityOf(bob).filter(row => activitySection(row) === "notices"), listed = boardOf(bob).filter(item => item.row);
    plugin.publishSections("bob", [], plugin.activityEntries("bob", api, []));
    return { notify: notices.map(row => row.id).sort(), board: listed.map(item => item.row).sort(), kinds: listed.map(item => item.kind).sort(), counted: plugin.sections().activity.notices, unread: listed.filter(item => !item.read).length };
  };
  let now = both();
  assert.deepEqual(now.board, now.notify, "the message board lists every row of Notices, and nothing else");
  assert.deepEqual(now.kinds, ["notice", "orbit", "release", "report"]);
  assert.deepEqual([now.counted, now.unread], [4, 4]);
  assert.equal(activityOf(bob).find(row => row.id === review.id)?.group, "agent:notice:" + review.notice, "notify.review writes a report with a notice behind it, and the report's row names that notice");
  await plugin.withdrawNotice(review.notice);
  now = both();
  assert.ok(!now.notify.includes(review.id) && !now.board.includes(review.id), "a report whose notice is withdrawn leaves both");
  assert.ok(now.notify.includes(legacy.id) && now.board.includes(legacy.id), "a report that never had a notice stays on both, unread");
  assert.deepEqual([now.counted, now.unread], [3, 3]);
  assert.deepEqual(await plugin.markReadIds([legacy.id], true), { updated: 1 });
  now = both();
  assert.ok(now.notify.includes(legacy.id) && now.board.includes(legacy.id), "read, it stays listed on both and counts on neither");
  assert.deepEqual([now.counted, now.unread], [2, 2]);
});

const entry = (row, read = false) => ({ ...row, read, rows: [{ ...row, read }] });

test("each section publishes, with its number, the keys of what it holds, so Board's Related to me lists the same set: to-dos by object, activity by unread row", async t => {
  const { plugin } = await team(t).device("alice"), request = "r".repeat(64);
  const todo = [
    { id: "a1", kind: "task", targetId: "t1", category: "assignment", reason: "Waiting for your acceptance" },
    { id: "a2", kind: "decision", targetId: "d1", category: "vote" },
    { id: "a3", kind: "page", targetId: "Agent/Plan.md", category: "page-review" },
    { id: "a4", kind: "page", targetId: "Notes/Plan.md", category: "page-revise" },
    { id: request, kind: "provided", category: "review-request", title: "acme/widgets #3", reason: "@maint asks for your review.", sender: "maint" },
  ];
  const activity = [
    entry({ id: "m1", kind: "mention", category: "mention-candidate", reason: "mention", reminder: { kind: "task", targetId: "mention-record-1", category: "mention-candidate" } }),
    entry({ id: "m2", kind: "mention", reason: "mention", path: "Notes/Now.md", origin: "Notes/Then.md", line: 4 }),
    entry({ id: "m3", kind: "mention", reason: "mention", path: "Notes/Read.md", line: 9 }, true),
    entry({ id: "c1", kind: "comment", reason: "comment-reply", topicKind: "document", topicId: "root-1", commentId: "c-1" }),
    entry({ id: "c2", kind: "comment", reason: "comment-mention", category: "comment-mention", reminder: { kind: "task", targetId: "t9", commentId: "c-2", category: "comment-mention" } }),
  ];
  plugin.publishSections("alice", todo, activity);
  const counts = plugin.sections();
  assert.deepEqual(counts.todo, { tasks: 1, decisions: 1, reviews: 3, system: 0 });
  assert.deepEqual(counts.activity, { mentions: 2, discussions: 2, progress: 0, edits: 0, notices: 0 });
  assert.deepEqual({ tasks: counts.keys.tasks, decisions: counts.keys.decisions, reviews: counts.keys.reviews }, { tasks: ["task:t1"], decisions: ["decision:d1"], reviews: ["page:Agent/Plan.md", "page:Notes/Plan.md", "request:" + request] });
  assert.deepEqual(counts.keys.mentions, ["line:Notes/Now.md:4", "line:Notes/Then.md:4", "task:mention-record-1"], "an unread mention by its record and by the lines of its page, a moved page's old path included; a read one is not counted");
  assert.deepEqual(counts.keys.discussions, ["topic:document:root-1", "topic:task:t9"]);
  assert.deepEqual(counts.rows.mentions, { "line:Notes/Now.md:4": ["m2"], "line:Notes/Then.md:4": ["m2"], "task:mention-record-1": ["m1"] }, "the rows behind each key, so Board can mark them read when it handles the item");
  assert.deepEqual(counts.rows.discussions, { "topic:document:root-1": ["c1"], "topic:task:t9": ["c2"] });
});

test("each section publishes one entry for every row it counts, with its keys, title and sentence, so Board can draw a card for a row it has no item of its own for", async t => {
  const { plugin, api } = await team(t).device("alice"), at = 1764700000000;
  const todo = [
    { id: "a1", kind: "task", targetId: "t1", category: "assignment", reason: "Assigned to you", title: "Plan the release", sender: "bob" },
    { id: "a2", kind: "task", targetId: "t1", category: "document-review", reason: "Document review pending", title: "Plan the release" },
    { id: "a3", kind: "decision", targetId: "d1", category: "vote", reason: "Waiting for your vote", title: "Which name?" },
  ];
  const activity = [
    entry({ id: "m1", kind: "mention", reason: "mention", path: "Notes/Now.md", line: 4, sender: "bob", at }),
    entry({ id: "r2", kind: "mention", reason: "decision-request", category: "decision-request-candidate", at: at + 1000, reminder: { id: "r2", kind: "task", targetId: "req-1", category: "decision-request-candidate", reason: "Decision requested", title: "Pick a vendor", sender: "carol" } }),
    entry({ id: "c3", kind: "comment", reason: "comment-mention", category: "comment-mention", at: at + 2000, reminder: { id: "c3", kind: "document", targetId: "root-3", commentId: "c-3", category: "comment-mention", reason: "Mentioned in a comment", title: "Spec", sender: "carol" } }),
    entry({ id: "m3", kind: "mention", reason: "mention", path: "Notes/Read.md", line: 9 }, true),
  ];
  plugin.publishSections("alice", todo, activity, api);
  const counts = plugin.sections();
  for (const [side, section] of [["todo", "tasks"], ["todo", "decisions"], ["activity", "mentions"], ["activity", "discussions"]]) assert.equal(counts.entries[section].length, counts[side][section], section);
  assert.deepEqual(counts.entries.tasks.map(item => [item.id, item.keys, item.title]), [["a1", ["task:t1"], "Plan the release"], ["a2", ["task:t1"], "Plan the release"]], "two to-dos of one task are two entries");
  assert.deepEqual(counts.entries.mentions.map(item => [item.id, item.keys]), [["m1", ["line:Notes/Now.md:4"]], ["r2", ["task:req-1"]]], "a page mention by its line, a decision request by its record");
  assert.deepEqual(counts.entries.discussions.map(item => [item.id, item.keys]), [["c3", ["topic:document:root-3"]]], "a mention in a comment is an entry of Discussions under its thread's key");
  assert.ok([...counts.entries.mentions, ...counts.entries.discussions].every(item => typeof item.text === "string" && item.text.length > 0), JSON.stringify(counts.entries));
  assert.equal(counts.entries.mentions[1].sender, "carol");
  assert.equal(typeof plugin.openTarget, "function", "Board opens such a row through Notify");
});

test("the message board lists a Notices row whose notice record has not loaded yet, so its number never counts a row it does not list", async t => {
  const { plugin } = await team(t).device("alice"), id = "n".repeat(64);
  const item = plugin.noticeItemOf({ id, kind: "message", reason: "notice", title: "Lunch at noon", sender: "bob", at: 1764700000000, read: false });
  assert.deepEqual([item.kind, item.row, item.title, item.read], ["message", id, "Lunch at noon", false], "a message row becomes an item of its own");
});

test("a new review round is a new to-do: an archived earlier round, even under the page's earlier path, does not archive it; the same round archived there does", async t => {
  const { plugin, store, source } = await team(t).device("alice"), { digest } = source("orbit-collab-core/markdown.js");
  const round = (path, ...number) => digest(JSON.stringify(["alice", "page", path, ...number]));
  const api = { moves: { version: 1, names: () => [{ path: PLAN, took: null }, { path: "Old/Plan.md", took: null }] } };
  const second = { id: round(PLAN, 2), kind: "page", targetId: PLAN, category: "page-review", round: 2 };
  store.set("a:" + round("Old/Plan.md"), 1700000000000);
  assert.equal(plugin.archivedAt(second, store, { api, actor: "alice" }), undefined, "round 1 archived before the move leaves round 2 waiting");
  store.set("a:" + round("Old/Plan.md", 2), 1700000001000);
  assert.equal(plugin.archivedAt(second, store, { api, actor: "alice" }), 1700000001000, "round 2 archived before the move stays archived");
});

test("a notice read on the message board before its row reached the inbox stays read when the row arrives", async t => {
  const { device } = team(t), bob = await device("bob"), alice = await device("alice");
  await bob.plugin.postNotice({ to: ["alice"], body: "Please look at the plan." });
  await alice.plugin.notices({ force: true });
  const [item] = boardOf(alice);
  assert.equal(item.read, false);
  assert.deepEqual(await alice.plugin.markReadIds([item.row], true), { updated: 1 });
  assert.equal(boardOf(alice)[0].read, true);
  await readNotices(alice);
  assert.equal(activityOf(alice).find(row => row.id === item.row)?.read, true);
});

test("Notify declares notices to the lifecycle layer once, as messages that pages, tasks and decisions leave alone", async t => {
  const { plugin, api } = await team(t).device("bob"), registered = [];
  api.references = { version: 1, register: provider => { registered.push(provider); return () => { registered.splice(registered.indexOf(provider), 1); }; },
    declarations: () => registered.map(({ kind, category, written, follows }) => ({ kind, category, written, follows })) };
  await plugin.postNotice({ to: ["alice"], body: "See the plan." });
  plugin.registerNoticeReferences();
  plugin.registerNoticeReferences();
  assert.equal(registered.length, 1, "registered once");
  assert.equal(registered[0].kind, "notice");
  assert.deepEqual(Object.keys(registered[0].follows).sort(), ["archive", "delete", "rename", "restore"]);
  await plugin.notices({ force: true });
  const records = registered[0].list({});
  assert.deepEqual(records.map(({ kind, owner, may, people }) => [kind, owner, may.archive, people]), [["notice", "bob", false, ["alice"]]], "the provider lists the notices Notify has read");
});

test("the plugin's notice methods are the module's, loaded on first use so the bundle does not evaluate them at start", t => {
  const { source } = notifyHost(t), Notify = source("orbit-notify/src/plugin.js"), { NOTICE_METHODS } = source("orbit-notify/src/notices.js");
  assert.ok(NOTICE_METHODS.length > 0);
  for (const name of NOTICE_METHODS) assert.equal(typeof Notify.prototype[name], "function", name);
});

test("the refusals of notices carry the codes that the bridge reference documents", async t => {
  const { device } = team(t), bob = await device("bob"), alice = await device("alice");
  await assert.rejects(() => bob.plugin.request({ operation: "notify.notice", agent: CLAUDE, body: "" }), { code: "INVALID_ARGUMENT" });
  const { notice } = await bob.plugin.postNotice({ to: ["*"], body: "Office closed on Friday." });
  await assert.rejects(() => alice.plugin.request({ operation: "notify.withdraw", notice: notice.id }), { code: "FORBIDDEN" });
  await assert.rejects(() => alice.plugin.request({ operation: "notify.withdraw", notice: "0b6f3c1e-8f2a-4c3d-9e4f-5a6b7c8d9e0f" }), { code: "NOT_FOUND" });
  await bob.plugin.withdrawNotice(notice.id);
});

test("a notice from Orbit itself reaches every member it names, the member whose device posted it included, and a second post of its key is a no-op on every device", async t => {
  const { disk, device, filesOf } = team(t), first = await device("alice"), second = await device("alice"), bob = await device("bob");
  const { validNotice } = first.source("orbit-core/collab/notices.js");
  const digest = { to: ["alice"], title: "Lifecycle: 2 item(s) need a person", body: "2 × leak", key: "lifecycle-digest-2026-12-04-0000abcd", days: 7, system: true };
  const one = await first.plugin.postNotice(digest);
  assert.equal(one.notice.key, "orbit:lifecycle-digest-2026-12-04-0000abcd");
  const [file] = filesOf(one.notice), written = () => JSON.parse(disk.text(file));
  assert.ok(validNotice(written(), one.notice.id + ".json"), "0.1.0-dev.18 reads it as an ordinary notice");
  const two = await second.plugin.postNotice(digest);
  assert.deepEqual([two.duplicate, two.notice.id], [true, one.notice.id]);
  const again = await bob.plugin.postNotice({ ...digest, to: ["alice", "bob"] });
  assert.equal(again.duplicate, true, "the same key from another member's device is the same notice");
  const copy = { ...written(), id: "9b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at: new Date(Date.parse(one.notice.at) + 1000).toISOString() };
  disk.outside.write(file.replace(one.notice.id, copy.id), JSON.stringify(copy));
  const listed = (await first.plugin.notices({ force: true })).filter(item => item.record.key === one.notice.key);
  assert.deepEqual(listed.map(item => item.record.id), [one.notice.id], "two devices that posted the same key at once still give one notice, the earlier");
  for (const member of [first, second]) await readNotices(member);
  assert.equal(activityOf(first, "message").length, 1, "the maintainer whose device posted the digest gets it in the inbox");
  assert.deepEqual(activityOf(second, "message").map(row => row.id), activityOf(first, "message").map(row => row.id));
  const item = boardOf(first).find(({ id }) => id === one.notice.id);
  assert.deepEqual([item.system, item.mine, item.read, item.from], [true, false, false, null]);
  await assert.rejects(() => first.plugin.postNotice({ ...digest, key: "orbit:twice" }), /orbit:/);
  await assert.rejects(() => first.plugin.postNotice({ to: ["alice"], body: "x", key: "orbit:forged" }), /belong to Orbit's own notices/);
});

test("a notice through the bridge always names its agent, with or without co-senders; a member names co-senders through Board's dialog", async t => {
  const { plugin } = await team(t).device("bob"), send = more => plugin.request({ operation: "notify.notice", ...more });
  await assert.rejects(() => send({ with: ["carol"], to: ["alice"], body: "No agent named" }), /agent is required: name the agent that sends the notice as \{ harness, model \}/);
  await assert.rejects(() => send({ body: "No agent and no co-senders" }), /agent is required/);
  for (const agent of [null, {}, { harness: "Claude Code" }]) await assert.rejects(() => send({ agent, with: ["carol"], body: "x" }), /Name the agent as \{harness, model\}/, JSON.stringify(agent));
  const posted = await send({ agent: CODEX, with: ["carol"], to: ["alice"], body: "From bob's Codex and carol." });
  assert.deepEqual(posted.senders, ["bob@Codex@GPT-6", "carol"]);
  const dialog = await plugin.postNotice({ to: ["alice"], with: ["carol"], body: "From bob and carol." });
  assert.deepEqual(dialog.senders.map(identity => identity.login + (identity.agent ? "@agent" : "")), ["bob", "carol"], "the member themself posts with co-senders through Board's dialog");
  await assert.rejects(() => send({ agent: CLAUDE, key: "orbit:x", body: "x" }), /belong to Orbit's own notices/);
});

for (const operation of ["readdir", "readFile", "stat"]) test("addresses that this device cannot read (" + operation + ") never turn an agent-only message into a member announcement", async t => {
  const { disk, device } = team(t), bob = await device("bob"), alice = await device("alice");
  const prior = await bob.plugin.postNotice({ to: ["alice"], body: "First." });
  await alice.plugin.notices({ force: true });
  await bob.plugin.postNotice({ to: ["*@Codex@GPT-6"], body: "Agents only." });
  disk.faults.fail(operation, { path: operation === "readdir" ? /notice-addresses/ : /notice-addresses\/.+\.json$/, code: "EBUSY", times: Infinity });
  await readNotices(alice);
  await alice.plugin.delivery.refresh("alice", [], alice.api);
  assert.deepEqual(alice.captured.notices, []);
  assert.deepEqual(alice.plugin.noticesMemo.list.map(item => item.record.id), [prior.notice.id]);
  disk.faults.assertUsed();
  disk.faults.clear();
  await alice.plugin.ingestNotices("alice", alice.api);
  assert.deepEqual(activityOf(alice).map(row => row.path), [prior.path]);
});

test("daily cleanup reaches past the display months and removes only the sender's notices and addresses after the full retention period", async t => {
  const { clock, disk, device, filesOf } = team(t, { now: Date.parse("2026-03-31T12:00:00Z"), layout: 2 }), bob = await device("bob"), alice = await device("alice");
  const input = { to: ["carol@Codex@GPT-6"], body: "Please review.", days: 7 };
  const short = await bob.plugin.postNotice(input), long = await bob.plugin.postNotice({ ...input, days: 90 }), other = await alice.plugin.postNotice(input);
  const left = () => [short, long, other].map(({ notice }) => filesOf(notice).length);
  assert.match(long.path, /\/2026-03\//);
  assert.deepEqual(left(), [2, 2, 2]);
  await clock.advance(119 * DAY);
  const visits = () => disk.log.filter(({ op, path }) => op === "readdir" && path.endsWith("/2026-03")).length, before = visits();
  await bob.plugin.notices({ force: true });
  assert.equal(visits(), before, "a month that is no longer shown is not listed");
  await bob.plugin.ingestNotices("bob", bob.api);
  assert.deepEqual(left(), [0, 2, 2]);
  const after = visits();
  assert.ok(after > before);
  await readNotices(bob);
  assert.equal(visits(), after, "the cleanup runs once a day");
  await clock.advance(DAY);
  await readNotices(bob);
  assert.deepEqual(left(), [0, 0, 2]);
});

test("the daily cleanup keeps who a notice is for while a pull still writes the notice, and removes it once it has been alone on this device for two days", async t => {
  const { clock, disk, device, stored } = team(t), desktop = await device("bob");
  const { path: record } = await desktop.plugin.postNotice({ to: ["alice@Codex@GPT-6"], body: "For Alice's Codex." });
  const sent = new Map(stored().map(path => [path, disk.text(path)])), addresses = [...sent.keys()].find(path => path.includes("/notice-addresses/"));
  const pulled = path => disk.outside.write(path, sent.get(path));
  for (const path of sent.keys()) disk.outside.remove(path);
  await clock.advance(3 * DAY);
  const laptop = await device("bob"), alice = await device("alice");
  pulled(addresses);
  for (const wait of [0, DAY]) {
    await clock.advance(wait);
    await readNotices(laptop);
    assert.deepEqual(stored(), [addresses]);
  }
  pulled(record);
  await readNotices(alice);
  assert.deepEqual(activityOf(alice), []);
  disk.outside.remove(record);
  await clock.advance(2 * DAY + 1);
  const { adapter } = laptop.app.vault, { stat } = adapter;
  adapter.stat = async path => ({ size: (await stat.call(adapter, path)).size });
  await readNotices(laptop);
  assert.deepEqual(stored(), [addresses], "a file whose age is unknown stays");
  adapter.stat = stat;
  await clock.advance(DAY);
  await readNotices(alice);
  assert.deepEqual(stored(), [addresses], "only its sender's devices remove it");
  await readNotices(laptop);
  assert.deepEqual(stored(), []);
});

for (const [reason, remove] of Object.entries({
  "failed withdrawal": async ({ plugin }, { notice }) => { await assert.rejects(plugin.withdrawNotice(notice.id), { code: "EPERM" }); },
  "failed expiry": async ({ plugin, clock }) => { await plugin.pruneNotices("bob", await plugin.notices({ force: true }), clock.now() + 100 * DAY); },
})) test("a " + reason + " leaves the original agent recipients in place", async t => {
  const { disk, device, stored } = team(t), bob = await device("bob"), alice = await device("alice");
  const sent = await bob.plugin.postNotice({ to: ["*@Codex@GPT-6"], body: "Agents only." });
  disk.faults.fail("unlink", { path: sent.path, code: "EPERM" });
  await remove(bob, sent);
  disk.faults.assertUsed();
  assert.equal(stored().length, 2);
  await readNotices(alice);
  assert.deepEqual(activityOf(alice), []);
  await bob.plugin.withdrawNotice(sent.notice.id);
  assert.deepEqual(stored(), []);
});

test("a withdrawal rechecks its sender after looking up the notice", async t => {
  const { disk, device, stored } = team(t), bob = await device("bob");
  const { notice } = await bob.plugin.postNotice({ to: ["alice"], body: "Check the plan." });
  disk.faults.before("readdir", { path: /\/notices/ }, () => signOut(bob));
  await assert.rejects(bob.plugin.withdrawNotice(notice.id), { code: "CONFLICT" });
  assert.equal(stored().length, 1);
});

test("simultaneous retries with the same key write one notice; the queue survives a failed write and checks the author again", async t => {
  const { disk, device, stored } = team(t), bob = await device("bob"), { plugin } = bob;
  const request = { operation: "notify.notice", agent: CODEX, body: "Ready.", to: ["alice"], key: "agent:ready" };
  disk.faults.fail("writeFile", { path: /\/notices\//, code: "EBUSY" });
  await assert.rejects(plugin.request(request), /EBUSY/);
  const both = await Promise.all([plugin.request(request), plugin.request(request)]);
  assert.deepEqual(both.map(result => result.status).sort(), ["duplicate", "posted"]);
  assert.equal(both[0].notice, both[1].notice);
  assert.equal(stored().length, 1);
  disk.faults.before("readdir", { path: /\/notices/ }, () => signOut(bob));
  await assert.rejects(plugin.request({ ...request, key: "another" }), { code: "CONFLICT" });
  assert.equal(stored().length, 1);
});

test("a retry never creates another notice when the key lookup failed", async t => {
  const { disk, device, stored } = team(t), { plugin } = await device("bob");
  const options = { to: ["alice"], key: "noon", body: "Lunch." };
  await plugin.postNotice(options);
  disk.faults.fail("readdir", { path: /\/notices/, code: "EBUSY" });
  await assert.rejects(plugin.postNotice(options), { code: "NOT_READY" });
  assert.equal((await plugin.postNotice(options)).duplicate, true);
  assert.equal(stored().length, 1);
});

test("a key posted on two offline devices gives recipients the earliest notice, without hiding the same key from another sender", async t => {
  const { disk, device } = team(t), alice = await device("alice"), bob = await device("bob"), carol = await device("carol");
  const post = { to: ["alice"], key: "noon", body: "Lunch." };
  const one = await bob.plugin.postNotice(post);
  const duplicate = { ...one.notice, id: "9b8f1e2a-3c4d-4e5f-8a6b-7c8d9e0f1a2b", at: new Date(Date.parse(one.notice.at) + 1000).toISOString() };
  disk.outside.write(one.path.replace(one.notice.id, duplicate.id), JSON.stringify(duplicate));
  const two = await carol.plugin.postNotice(post);
  await readNotices(alice);
  assert.deepEqual(activityOf(alice).map(row => row.path).sort(), [one.path, two.path].sort());
});

test("a review's automatic key includes its recipients, title and body; identical addresses in another order do not repost", async t => {
  const { device, stored } = team(t), { plugin } = await device("bob");
  const review = extra => plugin.request({ operation: "notify.review", summary: "Ready.", to: ["alice"], ...extra });
  const results = await Promise.all([review({}), review({ to: ["carol"] }), review({ title: "Plan" }), review({ body: "Read the plan." })]);
  assert.equal(new Set(results.map(result => result.notice)).size, 4);
  const both = await review({ to: ["alice", "carol"] });
  assert.equal((await review({ to: ["carol", "alice"] })).notice, both.notice);
  assert.equal(stored().length, 5);
});

for (const [reason, failure] of Object.entries({
  "answers that it is not available": async () => ({ status: "unavailable", transient: true }),
  fails: async () => { throw new Error("busy"); },
})) test("a notice that is written while local delivery " + reason + " for a moment is pending, and the next refresh delivers it once", async t => {
  const { device, stored } = team(t), bob = await device("bob"), { plugin } = bob, { ingest } = plugin.delivery;
  plugin.delivery.ingest = failure;
  const sent = await plugin.request({ operation: "notify.notice", agent: CODEX, body: "Ready." });
  assert.equal(sent.status, "pending");
  assert.ok(sent.id && sent.notice);
  plugin.delivery.ingest = ingest;
  await readNotices(bob);
  assert.deepEqual(activityOf(bob).map(row => row.id), [sent.id]);
  assert.equal(stored().length, 1);
});

test("an address record is an orphan only when its notice file is gone, not when the notice does not read on this device", async t => {
  const { clock, disk, device } = team(t), { plugin } = await device("bob");
  const { path } = await plugin.postNotice({ to: ["alice", "alice@Codex@GPT-6"], body: "For alice and her Codex." });
  await clock.advance(1000);
  disk.outside.write(path, "{ a later build's notice");
  await plugin.notices({ force: true });
  assert.deepEqual(plugin.orphanAddresses, [], "a notice that exists but does not validate here keeps its address record");
  disk.outside.remove(path);
  await plugin.notices({ force: true });
  assert.equal(plugin.orphanAddresses.length, 1);
});

test("an activity row older than a read mark lives counts as read, so a row read last month does not come back unread when its mark expires", async t => {
  const { clock, device } = team(t), { plugin, store } = await device("alice"), lifetime = plugin.constructor.ACCOUNT_RETENTION.prefixes["r:"];
  const row = (id, age) => ({ id: id.repeat(64), kind: "edit", at: clock.now() - age * DAY });
  assert.equal(plugin.activityRead(row("a", lifetime - 1), store), false);
  assert.equal(plugin.activityRead(row("b", lifetime + 1), store), true);
  store.set("r:" + "c".repeat(64), 0);
  assert.equal(plugin.activityRead(row("c", lifetime + 1), store), false, "an unread mark the member set counts while it lives");
});

test("an agent's read marks and remembered identities expire like the member's own read marks", t => {
  const { prefixes } = notifyHost(t).source("orbit-notify/src/plugin.js").ACCOUNT_RETENTION;
  assert.ok(prefixes["r:"] > 0);
  assert.equal(prefixes["ia:"], prefixes["r:"]);
  assert.equal(prefixes["ix:"], prefixes["r:"]);
});

test("a missing review link posts nothing and leaves the key free for the corrected report", async t => {
  const page = "Notes/Q4 plan.md", { device } = team(t, { files: { [page]: "The plan" } }), { plugin, api } = await device("bob");
  api.reviews = { async check(path) { if (path !== page) throw new Error("Could not check the page."); return { state: "none" }; } };
  const send = path => plugin.request({ operation: "notify.review", summary: "Please review.", paths: [path], key: "session-63" });
  await assert.rejects(send("Notes/Q4 paln.md"), { code: "NOT_FOUND" });
  assert.equal((await plugin.notices({ force: true })).length, 0);
  const sent = await send(page);
  assert.equal(sent.status, "pending");
  assert.deepEqual((await plugin.notices({ force: true })).map(item => [...item.record.paths]), [[page]]);
});

test("a review report keeps its link and automatic key while the review cannot be checked", async t => {
  const { device } = team(t, { files: { [PLAN]: "The plan" } }), { plugin, api } = await device("bob");
  const send = () => plugin.request({ operation: "notify.review", summary: "Report", paths: [PLAN] });
  api.reviews = { async check() { throw new Error("The page properties need attention."); } };
  const first = await send();
  assert.deepEqual(first.skipped, [{ path: PLAN, reason: "The page properties need attention." }]);
  api.reviews.check = async () => ({ state: "none" });
  const next = await send();
  assert.deepEqual([next.status, next.notice], ["duplicate", first.notice]);
  assert.deepEqual((await plugin.notices({ force: true })).map(item => [...item.record.paths]), [[PLAN]]);
});

test("a review report names refused pages without claiming a request was made for them", async t => {
  const paths = ["Notes/Locked.md", "Notes/Open.md", "Notes/Approved.md"], [locked, , approved] = paths, asked = [];
  const { device } = team(t, { files: Object.fromEntries(paths.map(path => [path, "text"])) }), { plugin, api } = await device("bob");
  const reviewOf = path => ({ state: path === approved ? "approved" : "pending" });
  api.reviews = {
    check: async path => reviewOf(path), get: reviewOf,
    async ensureDecision(path) {
      asked.push(path);
      if (path === locked) throw new Error("Ask @alice to request a review.");
    },
  };
  const result = await plugin.request({ operation: "notify.review", summary: "Report", paths });
  assert.deepEqual(asked, paths.slice(0, 2));
  assert.deepEqual(result.skipped?.map(item => [item.path, item.reason]), [[locked, "Ask @alice to request a review."]]);
  const item = (await plugin.notices({ force: true })).find(({ record }) => record.id === result.notice);
  assert.deepEqual([...item.record.paths], paths);
});
