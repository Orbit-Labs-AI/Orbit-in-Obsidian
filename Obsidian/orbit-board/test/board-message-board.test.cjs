"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBoardFixture, createHost } = require("./helpers/board-test-env.cjs");
const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
const days = createSandbox(createHost()).source("orbit-board/src/notices-panel.js");

const HOUR = 3600000, DAY = 86400000;
const tick = () => new Promise(resolve => setImmediate(resolve));

function messageBoard(f, items, { marked = [], opened = [] } = {}) {
  const leaves = f.app.workspace.getLeavesOfType;
  f.app.workspace.getLeavesOfType = type => (type === f.VIEW_TYPE ? [{ view: f.view }] : leaves(type));
  f.app.plugins.plugins["orbit-notify"] = { api: { version: 1, sections: () => null, notices: () => ({ actor: "alice", items }), postNotice: async () => ({}), withdrawNotice: async () => ({}),
    openActivity: async id => { opened.push(`activity:${id}`); return null; },
    markRead: async (ids, read) => {
      marked.push([ids, read]);
      for (const item of items) if (ids.includes(item.row)) item.read = read;
      f.app.workspace.trigger("orbit-notify:changed");
      return { updated: ids.length };
    } } };
  f.plugin.openNote = async path => { opened.push(path); };
}
const notice = (id, { at = Date.now() - HOUR, read = false, by = "bob", to = ["alice"], body = `Body of ${id}`, paths } = {}) => ({
  id, kind: "notice", row: `row-${id}`, path: `Collaboration/notices/2026-12/${id}.json`, mine: by === "alice", everyone: to[0] === "*", agent: false, read, expires: Date.now() + DAY,
  record: { schema: 1, id, at: new Date(at).toISOString(), by, authors: [by], to, title: `Notice ${id}`, body, ...(paths ? { paths } : {}) } });
const rowOf = (f, id) => [...f.view.board.querySelectorAll(".orbit-board-notice")].find(node => node.dataset.notice === id) || null;
const groupsOf = f => [...f.view.board.querySelectorAll(".orbit-ui-group")].map(group => group.dataset.group);
const unfold = f => { for (const node of f.view.board.querySelectorAll('.orbit-ui-group-toggle[aria-expanded="false"]')) node.click(); };
async function boardWith(t, items, extra) {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  messageBoard(f, items, extra);
  f.view.selectTab("notices", "@me");
  return f;
}

test("the tab strip shows Tasks, Decisions and Reviews, then Mentions, Discussions and the message board, with a break before Mentions, under the tab ids devices store", async t => {
  const f = await createBoardFixture();
  t.after(() => f.cleanup());
  const tabs = [...f.view.tabsControl.el.querySelectorAll("button")];
  assert.deepEqual(tabs.map(node => node.dataset.tab), ["tasks", "decisions", "reviews", "mentions", "posts", "notices"]);
  assert.deepEqual(tabs.filter(node => node.classList.contains("is-group-start")).map(node => node.dataset.tab), ["mentions"]);
  assert.deepEqual(tabs.map(node => node.dataset.group), ["work", "work", "work", "conversation", "conversation", "conversation"]);
  for (const id of ["notices", "decisions", "posts", "tasks"]) {
    f.view.selectTab(id, "");
    assert.equal(f.view.mode, id);
    assert.equal(f.view.tabs.get(id).getAttribute("aria-checked"), "true");
  }
});

test("a click opens a message board row in place with its whole text, who sent it and to whom, and marks it read; a second click folds it; nothing opens elsewhere", async t => {
  const marked = [], opened = [], body = `First line\n\n${"A long paragraph that the row used to cut. ".repeat(30)}The end.`;
  const f = await boardWith(t, [notice("n1", { body, to: ["alice", "carol"], paths: ["Notes/Plan.md"] })], { marked, opened });
  let row = rowOf(f, "n1");
  assert.equal(row.getAttribute("aria-expanded"), "false");
  assert.equal(row.querySelector(".orbit-board-notice-full"), null);
  row.click(); await tick();
  row = rowOf(f, "n1");
  const full = row.querySelector(".orbit-board-notice-full");
  assert.equal(row.getAttribute("aria-expanded"), "true");
  assert.ok(full && row.getAttribute("aria-controls") === full.id);
  assert.ok(full.querySelector(".orbit-board-notice-text.markdown-rendered").textContent.includes("The end."), "the whole text, rendered as Markdown");
  const people = full.querySelector(".orbit-board-notice-people").textContent;
  assert.match(people, /bob/i); assert.match(people, /carol/i); assert.match(people, /Me/);
  assert.deepEqual(marked, [[["row-n1"], true]], "reading it marks it read, as before");
  assert.deepEqual(opened, [], "a click no longer jumps away");
  assert.equal(row.dataset.place, "fresh", "a row read here stays where it is");
  row.click(); await tick();
  row = rowOf(f, "n1");
  assert.equal(row.getAttribute("aria-expanded"), "false");
  assert.equal(row.querySelector(".orbit-board-notice-full"), null);
  assert.equal(marked.length, 1, "folding it marks nothing");
});

test("Enter and Space open and fold a row and keep the focus on it; several rows stay open, also after the list is drawn again", async t => {
  const f = await boardWith(t, [notice("n1"), notice("n2", { at: Date.now() - 2 * HOUR })]);
  const key = (id, name) => { const row = rowOf(f, id); row.emit("keydown", { key: name, target: row }); };
  key("n1", "Enter"); await tick();
  assert.equal(f.doc.activeElement?.dataset?.notice, "n1", "the focus stays on the row");
  key("n2", " "); await tick();
  assert.deepEqual([...f.view.board.querySelectorAll(".orbit-board-notice.is-open")].map(row => row.dataset.notice).sort(), ["n1", "n2"]);
  f.app.workspace.trigger("orbit-notify:changed");
  f.view.renderData();
  assert.deepEqual([...f.view.board.querySelectorAll(".orbit-board-notice.is-open")].map(row => row.dataset.notice).sort(), ["n1", "n2"], "the open state survives a redraw");
  key("n1", " "); await tick();
  assert.deepEqual([...f.view.board.querySelectorAll(".orbit-board-notice.is-open")].map(row => row.dataset.notice), ["n2"]);
  const inside = rowOf(f, "n2").querySelector(".orbit-board-notice-full");
  rowOf(f, "n2").emit("click", { target: inside }); await tick();
  assert.equal(rowOf(f, "n2").getAttribute("aria-expanded"), "true", "a click inside the opened text does not fold it");
});

test("the jump to a row's page is its own named button among the row's hover actions: it opens the page and marks the row read without opening the row; several targets come as a menu", async t => {
  const marked = [], opened = [];
  const f = await boardWith(t, [notice("n1", { paths: ["Notes/Plan.md"] }), notice("n2", { paths: ["Notes/A.md", "Notes/B.md"] }), notice("n3")], { marked, opened });
  const jump = rowOf(f, "n1").querySelector('[data-action="open"]');
  assert.ok(jump.closest(".orbit-board-hover-actions"), "hidden until the pointer comes near or the row has the focus");
  assert.match(jump.getAttribute("aria-label") || "", /Plan/);
  jump.click(); await tick(); await tick();
  assert.deepEqual(opened, ["Notes/Plan.md"]);
  assert.deepEqual(marked, [[["row-n1"], true]]);
  assert.equal(rowOf(f, "n1").getAttribute("aria-expanded"), "false");
  const several = rowOf(f, "n2").querySelector('[data-action="open"]');
  assert.equal(several.getAttribute("aria-haspopup"), "menu");
  assert.equal(rowOf(f, "n3").querySelector('[data-action="open"]'), null, "a notice that names nothing has no jump");
});

test("rows group by day, newest first; read rows wait under Archived by day; Archive moves a row there, Mark as unread brings it back, and Archive read moves the rows read here", async t => {
  const now = Date.now(), marked = [];
  const items = [notice("a", { at: now - 60000 }), notice("b", { at: now - 3 * DAY }), notice("c", { at: now - 40 * DAY }),
    notice("d", { at: now - 2 * HOUR, read: true }), notice("e", { at: now - 10 * DAY, read: true }), notice("mine", { by: "alice", to: ["bob"] })];
  items.at(-1).row = ""; items.at(-1).read = true;
  const f = await boardWith(t, items, { marked });
  const fresh = [...new Set([now - 60000, now - 3 * DAY, now - 40 * DAY].map(at => days.dayKey(at, now)))].map(key => `day:${key}`);
  assert.deepEqual(groupsOf(f), [...fresh, "sent", "archive"]);
  assert.equal(f.view.board.querySelector('.orbit-ui-group[data-group="archive"]').classList.contains("is-open"), false, "Archived starts folded");
  unfold(f);
  assert.deepEqual([...f.view.board.querySelectorAll('.orbit-ui-group[data-group="archive"] .orbit-board-notice-day')].map(node => node.dataset.day),
    [...new Set([now - 2 * HOUR, now - 10 * DAY].map(at => days.dayKey(at, now)))]);
  rowOf(f, "a").querySelector('[data-action="archive"]').click(); await tick();
  assert.deepEqual(marked.at(-1), [["row-a"], true]);
  assert.equal(rowOf(f, "a").dataset.place, "archive");
  rowOf(f, "a").querySelector('[data-action="unread"]').click(); await tick();
  assert.deepEqual(marked.at(-1), [["row-a"], false]);
  assert.equal(rowOf(f, "a").dataset.place, "fresh", "Mark as unread takes it out of the archive");
  rowOf(f, "b").click(); await tick();
  assert.equal(rowOf(f, "b").dataset.place, "fresh");
  assert.equal(f.view.archiveReadButton.hidden, false);
  assert.match(f.view.archiveReadButton.textContent, /1/);
  f.view.archiveReadButton.click(); await tick();
  assert.equal(rowOf(f, "b").dataset.place, "archive", "one act archives everything read");
  assert.equal(rowOf(f, "a").dataset.place, "fresh", "an unread row stays first");
  assert.equal(f.view.archiveReadButton.hidden, true);
  rowOf(f, "c").click(); await tick();
  f.view.selectTab("tasks", ""); f.view.selectTab("notices", "@me"); unfold(f);
  assert.equal(rowOf(f, "c").dataset.place, "archive", "after the member leaves the message board, what was read there waits under Archived");
  assert.equal(f.view.archiveReadButton.hidden, true);
});

test("a day groups the rows of its calendar day; the week starts on Monday; older rows group by month", () => {
  const now = new Date(2026, 11, 4, 12).getTime(), at = (month, day, hour = 9) => new Date(2026, month, day, hour).getTime();
  assert.deepEqual([at(11, 4), at(11, 5), at(11, 3), at(11, 1), at(10, 30), at(10, 29), at(9, 5)].map(time => days.dayKey(time, now)),
    ["today", "today", "yesterday", "week", "week", "2026-11", "2026-10"]);
  const monday = new Date(2026, 10, 30, 12).getTime();
  assert.deepEqual([at(10, 29), at(10, 28), at(10, 2), at(9, 31)].map(time => days.dayKey(time, monday)), ["yesterday", "month", "month", "2026-10"]);
  assert.equal(days.dayTitle("2026-11", { lang: "en" }), "November 2026");
  assert.equal(days.dayTitle("week", { t: text => `<${text}>` }), "<Earlier this week>");
});

test("unread rows and rows read during this visit stand first; read rows go to the archive; a row archived here stays there until it is read", () => {
  const item = (id, read, row = `r-${id}`) => ({ id, read, row, record: { at: new Date(2026, 11, 4, Number(id.slice(1))).toISOString() } });
  const items = [item("n1", false), item("n2", true), item("n3", false), item("n4", true, "")];
  const state = { kept: new Set(), archived: new Set(["n3"]) };
  days.settleVisit(items, state);
  assert.deepEqual([...state.kept], ["n1"]);
  const place = days.placeNotices(items, { kept: state.kept, archived: state.archived, sent: entry => entry.row === "" && entry.id === "n9" });
  assert.deepEqual(place.fresh.map(entry => entry.id), ["n1"]);
  assert.deepEqual(place.archive.map(entry => entry.id), ["n4", "n3", "n2"], "newest first");
  items[0].read = true; items[2].read = true;
  days.settleVisit(items, state);
  assert.deepEqual(days.placeNotices(items, state).fresh.map(entry => entry.id), ["n1"], "a row read here stays first until the member archives it");
  assert.equal(state.archived.has("n3"), false, "once read, an archived row needs no mark of its own");
  days.settleVisit(items.slice(1), state);
  assert.equal(state.kept.has("n1"), false, "a row that left the board leaves the visit");
});

test("To me, To my agents and From me narrow the message board to the notices they name, together, as this device's choice; other tabs do not show them", async t => {
  const items = [notice("n1"), { ...notice("n2", { by: "bob", to: ["alice"] }), row: "", read: true, toMe: false, toMyAgents: true }, { ...notice("n3", { by: "alice", to: ["bob"] }), row: "", read: true }];
  items[0].toMe = true; items[0].toMyAgents = false;
  const f = await boardWith(t, items);
  const listed = () => { unfold(f); return [...f.view.board.querySelectorAll(".orbit-board-notice")].map(row => row.dataset.notice).sort(); };
  const pill = id => f.view.audiencePills.get(id);
  assert.equal(f.view.audienceBar.hidden, false);
  assert.deepEqual(listed(), ["n1", "n2", "n3"]);
  pill("agents").click();
  assert.deepEqual(listed(), ["n2"]);
  assert.equal(pill("agents").getAttribute("aria-pressed"), "true");
  pill("me").click();
  assert.deepEqual(listed(), ["n1", "n2"]);
  pill("agents").click(); pill("sent").click();
  assert.deepEqual(listed(), ["n1", "n3"]);
  assert.deepEqual(f.view.device().tabs.notices.audience, ["me", "sent"]);
  f.view.selectTab("tasks", "");
  assert.equal(f.view.audienceBar.hidden, true);
  f.view.selectTab("notices", "@me");
  assert.deepEqual(listed(), ["n1", "n3"], "the choice stays while the member works elsewhere");
});

test("several senders of one notice come from Notify's identities when it gives them; without them the row names the poster as before", async t => {
  const item = { ...notice("n1", { by: "bob", to: ["alice"] }), senders: [{ login: "bob", agent: null }, { login: "carol", agent: null }], from: { login: "bob", agent: null } };
  const f = await boardWith(t, [item]);
  const row = rowOf(f, "n1");
  assert.ok(row, "the row draws");
  assert.match(row.textContent, /bob/i);
  row.click(); await tick();
  assert.match(rowOf(f, "n1").querySelector(".orbit-board-notice-people").textContent, /bob/i);
});

test("a notice from Orbit itself shows Orbit as its sender wherever a sender shows or counts, offers no Withdraw and is not the posting member's; an older Notify without the flag keeps today's row", async t => {
  const system = { ...notice("s1", { by: "carol", to: ["alice", "bob"], body: "Lifecycle: 2 items need a person." }), system: true, mine: false, from: null, senders: [], toMe: true, toMyAgents: false };
  const own = { ...notice("o1", { by: "alice", to: ["bob"] }), row: "", read: true };
  const older = { ...notice("s2", { by: "alice", to: ["alice", "bob"], body: "Digest of an older Notify." }), row: "", read: true, mine: true };
  const f = await boardWith(t, [system, own, older]);
  unfold(f);
  const row = rowOf(f, "s1");
  assert.equal(row.dataset.audience, "orbit");
  assert.equal(row.dataset.place, "fresh");
  const from = row.querySelector(".orbit-board-notice-from");
  assert.equal(from.textContent, "Orbit");
  assert.match(from.getAttribute("aria-label"), /Orbit/);
  assert.doesNotMatch(row.querySelector(".orbit-ui-meta").textContent, /carol/i, "the posting member is not named as the sender");
  assert.equal(row.querySelector('[data-action="withdraw"]'), null);
  assert.equal(row.querySelector(".orbit-board-kind").getAttribute("aria-label"), "Orbit notice");
  row.click(); await tick();
  const people = rowOf(f, "s1").querySelector(".orbit-board-notice-people").textContent;
  assert.match(people, /From:\s*Orbit/);
  assert.doesNotMatch(people, /carol/i);
  assert.equal(rowOf(f, "o1").dataset.audience, "sent", "a member's own notice is still Sent");
  assert.equal(rowOf(f, "s2").dataset.audience, "sent", "without the flag the row is the posting member's, as before");
  assert.ok(rowOf(f, "s2").querySelector('[data-action="withdraw"]'));
  const listed = () => { unfold(f); return [...f.view.board.querySelectorAll(".orbit-board-notice")].map(node => node.dataset.notice).sort(); };
  f.view.setScope("carol");
  assert.deepEqual(listed().includes("s1"), false, "Orbit's notice is not from the member whose device posted it");
  f.view.setScope("bob");
  assert.equal(listed().includes("s1"), true, "it shows for a member it names");
  f.view.setScope("@me");
  f.view.audiencePills.get("sent").click();
  assert.equal(listed().includes("s1"), false, "From me never lists Orbit's notice");
  f.view.audiencePills.get("sent").click(); f.view.audiencePills.get("me").click();
  assert.equal(listed().includes("s1"), true);
});
