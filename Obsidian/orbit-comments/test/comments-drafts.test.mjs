import { test } from "node:test";
import assert from "node:assert/strict";

import { buttonsOf, commentRecord, failedRows, nextFrame, olderBuild, press, settle, STORED_DRAFTS, threadScene, THREAD_KEY, toastAction } from "./helpers-threads.mjs";

const NOT_SAVED_AT_CLOSE = "Obsidian closed before this reply was saved.";
const NOT_SAVED_IN_NOTE = "What you wrote in “a” was not saved. The text is kept there.";
const offline = async () => { throw new Error("offline"); };
const failedPost = (token, text) => ({ token, state: "failed", text, parentId: "", actor: "alice", at: new Date().toISOString(), message: "" });
const sentTexts = scene => scene.state.calls.filter(([name]) => name === "add").map(([, options]) => options.text);

function send(scene, thread, text) {
  thread.compose();
  scene.reply(thread).type(text);
  scene.reply(thread).options.onSubmit();
}

test("a draft store cannot silently use another surface's storage keys when its prefix is missing", () => {
  const scene = threadScene();
  const { draftKeeper, KeptDrafts } = scene.box.core("drafts.js");
  assert.throws(() => draftKeeper(scene.app, { replies: new KeptDrafts() }), /prefix/);
});

test("a reply that is still being sent when Obsidian closes is there afterwards, unsaved and with Retry", async () => {
  let blocked = true;
  const scene = threadScene({ refresh: () => (blocked ? new Promise(() => {}) : Promise.resolve()) }), before = scene.device();
  const first = scene.open(before.replies);
  first.compose();
  scene.composer().type("A long reply that took ten minutes");
  scene.composer().options.onSubmit();
  await settle();
  before.saveWhenDue();
  first();
  blocked = false;
  const after = scene.device(), thread = scene.open(after.replies);
  await settle();
  const rows = failedRows(thread);
  assert.equal(scene.state.calls.length, 0);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].textContent.includes("A long reply that took ten minutes"));
  assert.ok(rows[0].textContent.includes(NOT_SAVED_AT_CLOSE));
  press(thread, "Retry");
  await settle();
  assert.deepEqual(scene.state.calls.map(([name, options]) => [name, options.text]), [["add", "A long reply that took ten minutes"]]);
  assert.equal(failedRows(thread).length, 0);
  after.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("a reply that failed keeps its row, its reason and its text over a restart, beside the reply written after it", async () => {
  const scene = threadScene({ add: async () => { throw new Error("offline"); } }), before = scene.device();
  const first = scene.open(before.replies);
  first.compose();
  scene.composer().type("The reply that failed");
  scene.composer().options.onSubmit();
  first.compose();
  scene.composer().type("The next thought");
  before.saveWhenDue();
  await settle();
  const reason = failedRows(first)[0].querySelector(".orbit-ui-mark-failed-text").textContent;
  before.saveWhenDue();
  first();
  const after = scene.device(), thread = scene.open(after.replies);
  await settle();
  const rows = failedRows(thread);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].textContent.includes("The reply that failed"));
  assert.equal(rows[0].querySelector(".orbit-ui-mark-failed-text").textContent, reason);
  assert.equal(scene.composer().getValue(), "The next thought");
});

test("a reply that reached the journal before Obsidian closed is not offered again", async () => {
  const scene = threadScene({ add: (options, create) => { create(options); return new Promise(() => {}); }, records: [commentRecord("t1", { owner: "bob" })] });
  const before = scene.device();
  before.replies.set(THREAD_KEY, { text: "", open: true, parentId: "", pendingPosts: [{ token: "p1", state: "pending", text: "Saved after all", parentId: "", actor: "alice", at: new Date(Date.now() - 1000).toISOString(), message: "" }] });
  before.saveWhenDue();
  scene.create({ id: "p1", text: "Saved after all", parentId: "t1" });
  const after = scene.device(), thread = scene.open(after.replies);
  assert.equal(failedRows(thread).length, 0);
  after.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("a reply that reached the journal and was deleted there since is not offered again", async () => {
  const scene = threadScene(), before = scene.device();
  before.replies.set(THREAD_KEY, { text: "", open: true, parentId: "", pendingPosts: [failedPost("p1", "Said, then taken back")] });
  before.saveWhenDue();
  scene.api.hidden = (_kind, id) => (id === "p1" ? { receipt: "gone", actor: "alice", at: new Date(0).toISOString() } : null);
  const after = scene.device(), thread = scene.open(after.replies);
  assert.equal(failedRows(thread).length, 0);
  after.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("an older reply with the same words does not settle a reply that Obsidian closed on", async () => {
  const scene = threadScene({ records: [commentRecord("t1", { owner: "bob" }), commentRecord("c1", { text: "+1", parentId: "t1" })] }), before = scene.device();
  before.replies.set(THREAD_KEY, { text: "", open: true, parentId: "", pendingPosts: [{ token: "p1", state: "pending", text: "+1", parentId: "", actor: "alice", at: new Date().toISOString(), message: "" }] });
  before.saveWhenDue();
  const thread = scene.open(scene.device().replies);
  assert.equal(failedRows(thread).length, 1);
});

test("of two equal replies the saved one settles only one, and the one that fails stays with Retry", async () => {
  let fail = null, sent = 0;
  const scene = threadScene({ add: (options, create) => (++sent === 1 ? create(options) : new Promise((_, reject) => { fail = () => reject(new Error("offline")); })) });
  const thread = scene.open(scene.device().replies);
  for (const text of ["+1", "+1"]) { thread.compose(); scene.composer().type(text); scene.composer().options.onSubmit(); }
  await settle();
  thread.compose();
  scene.composer().type("And another thought");
  thread.refresh();
  fail();
  await settle();
  assert.equal(failedRows(thread).length, 1);
  assert.equal(scene.composer().getValue(), "And another thought");
});

test("a reply that failed beside an equal one that was saved is still unsent after Obsidian closes, however often", async () => {
  let sent = 0, first = null, second = null;
  const scene = threadScene({ add: (options, create) => new Promise((resolve, reject) => { if (++sent === 1) first = () => resolve(create(options)); else second = () => reject(new Error("offline")); }) });
  const device = scene.device(), thread = scene.open(device.replies);
  send(scene, thread, "+1");
  send(scene, thread, "+1");
  await settle();
  thread.compose();
  scene.reply(thread).type("And another thought");
  first();
  second();
  await settle();
  device.saveWhenDue();
  thread();
  for (let start = 0; start < 2; start++) {
    const later = scene.device(), view = scene.open(later.replies);
    await settle();
    assert.equal(failedRows(view).length, 1);
    later.saveWhenDue();
    view();
  }
});

test("Retry sends nothing when the journal turns out to hold the reply already", async () => {
  let arrive = null, reachable = false;
  const scene = threadScene({ add: (options, create) => { arrive = () => create(options); return new Promise(() => {}); }, refresh: async () => { if (reachable) { arrive?.(); arrive = null; } } });
  const before = scene.device(), first = scene.open(before.replies);
  send(scene, first, "Saved already");
  await settle();
  before.saveWhenDue();
  first();
  const thread = scene.open(scene.device().replies);
  await settle();
  assert.equal(failedRows(thread).length, 1);
  reachable = true;
  press(thread, "Retry");
  await settle();
  assert.deepEqual(sentTexts(scene), ["Saved already"]);
  assert.equal(scene.records.filter(record => record.values.text === "Saved already").length, 1);
  assert.equal(failedRows(thread).length, 0);
});

test("a reply that two views offer to send again is sent once, however long the first send takes", async () => {
  let written = null;
  const scene = threadScene({ add: (options, create) => new Promise(resolve => { written = () => resolve(create(options)); }) }), device = scene.device();
  device.replies.set(THREAD_KEY, { text: "", open: true, parentId: "", pendingPosts: [failedPost("p1", "Once, please")] });
  const left = scene.open(device.replies), right = scene.open(device.replies), shown = [left, right].map(view => buttonsOf(view, "Retry").at(-1));
  for (const button of shown) { button.emit("click"); await settle(); }
  assert.deepEqual(sentTexts(scene), ["Once, please"]);
  written();
  await settle();
  right.refresh();
  assert.deepEqual([failedRows(left).length, failedRows(right).length], [0, 0]);
});

test("a reply whose write reported a failure although the journal holds it is not offered again", async () => {
  const scene = threadScene({ add: async (options, create) => { create(options); throw new Error("offline"); } }), device = scene.device(), thread = scene.open(device.replies);
  send(scene, thread, "Written before the failure");
  await settle();
  assert.equal(failedRows(thread).length, 0);
  assert.equal(device.replies.get(THREAD_KEY).text, "");
  device.saveWhenDue();
  assert.equal(scene.stored(), null);
});

test("words that the device cannot keep are reported once, until it keeps them again", async () => {
  const scene = threadScene({ add: offline }), device = scene.device(), thread = scene.open(device.replies);
  scene.app.storageLimit = 0;
  send(scene, thread, "The reply that failed");
  thread.compose();
  scene.reply(thread).type("The next thought");
  await settle();
  assert.equal(device.keeper.flush(), false);
  assert.equal(device.keeper.flush(), false);
  assert.deepEqual(device.reports, [false]);
  scene.app.storageLimit = Infinity;
  assert.equal(device.keeper.flush(), true);
  assert.deepEqual(device.reports, [false, true]);
  thread();
  const later = scene.open(scene.device().replies);
  await settle();
  assert.equal(failedRows(later).length, 1);
  assert.equal(scene.reply(later).getValue(), "The next thought");
});

test("a full storage that already holds every word raises no alarm", async () => {
  const scene = threadScene();
  scene.app.saveLocalStorage(STORED_DRAFTS, { version: 1, compose: { "a.md::range::3::9": "A comment from the older build" }, replies: { [THREAD_KEY]: { text: "A reply from the older build", open: true, parentId: "" } } });
  scene.app.storageLimit = [...scene.app.stored.values()].reduce((sum, text) => sum + text.length, 0);
  const device = scene.device(), thread = scene.open(device.replies);
  device.replies.touch(THREAD_KEY);
  assert.equal(device.keeper.flush(), true);
  thread.compose();
  scene.reply(thread).type("A reply from the older build, and more");
  assert.equal(device.keeper.flush(), false);
  assert.deepEqual(device.reports, [false]);
});

test("words that the device has no room for wait in memory for their author, hidden from the next account, and are stored once there is room", async () => {
  for (const room of ["while the other account is signed in", "after the author is back"]) {
    const scene = threadScene(), device = scene.device(), thread = scene.open(device.replies), stored = () => JSON.stringify(scene.app.loadLocalStorage(STORED_DRAFTS)) || "";
    const signIn = login => { scene.state.actor = login; device.keeper.useAccount(login); thread.refresh(); };
    scene.app.storageLimit = 0;
    thread.compose();
    scene.reply(thread).type("Only in memory");
    signIn("bob");
    assert.deepEqual([device.keeper.account, device.replies.get(THREAD_KEY)?.text || "", thread.root.textContent.includes("Only in memory")], ["bob", "", false]);
    assert.equal(device.keeper.flush(), false, "an update of the plugin still waits for them");
    if (room.startsWith("while")) {
      scene.app.storageLimit = Infinity;
      assert.equal(device.keeper.flush(), true);
      assert.ok(stored().includes("Only in memory"));
    }
    signIn("alice");
    assert.equal(device.replies.get(THREAD_KEY).text, "Only in memory");
    scene.app.storageLimit = Infinity;
    assert.equal(device.keeper.flush(), true);
    assert.ok(stored().includes("Only in memory"));
    assert.equal(scene.app.loadLocalStorage("orbit-comments-drafts:bob"), null);
  }
});

test("a reply that moves between the reply box and the unsent replies is on the device after every single write", async () => {
  const scene = threadScene({ add: offline }), device = scene.device(), thread = scene.open(device.replies), save = scene.app.saveLocalStorage, kept = [];
  const holds = () => JSON.stringify(scene.stored()).includes("Ten minutes of thought"), used = () => [...scene.app.stored.values()].reduce((sum, text) => sum + text.length, 0);
  thread.compose();
  scene.reply(thread).type("Ten minutes of thought");
  device.saveWhenDue();
  scene.app.saveLocalStorage = (key, value) => { save(key, value); kept.push(holds()); };
  scene.app.storageLimit = used();
  scene.reply(thread).options.onSubmit();
  device.saveWhenDue();
  scene.app.storageLimit = Infinity;
  thread.compose();
  scene.reply(thread).type("Next");
  await settle();
  device.keeper.flush();
  scene.app.storageLimit = used();
  press(thread, "Edit");
  device.saveWhenDue();
  scene.app.storageLimit = Infinity;
  device.keeper.flush();
  assert.ok(kept.length >= 4 && kept.every(Boolean), `on the device after each write: ${kept.join()}`);
  assert.ok(device.replies.get(THREAD_KEY).text.includes("Ten minutes of thought"));
});

test("a build that does not know unsent replies and edits leaves them on the device for the next one", async () => {
  const scene = threadScene({ records: [commentRecord("t1", { owner: "bob" }), commentRecord("c1", { parentId: "t1", text: "Short" })] }), device = scene.device();
  device.replies.set(THREAD_KEY, { text: "A half-written reply", open: true, parentId: "", pendingPosts: [failedPost("p1", "The reply that failed")], editDrafts: { c1: { text: "Short, half rewritten", original: "Short" } } });
  device.keeper.dispose();
  const older = olderBuild(scene.app);
  assert.equal(older.replies.get(THREAD_KEY).text, "A half-written reply");
  older.replies.get(THREAD_KEY).text = "A half-written reply, continued before the update";
  older.quit();
  const updated = scene.device().replies.get(THREAD_KEY);
  assert.deepEqual([updated.text, updated.pendingPosts.map(post => post.text), updated.editDrafts.c1.text], ["A half-written reply, continued before the update", ["The reply that failed"], "Short, half rewritten"]);
  const emptied = olderBuild(scene.app);
  emptied.replies.clear();
  emptied.quit();
  const after = scene.device().replies.get(THREAD_KEY);
  assert.deepEqual([after.text, after.pendingPosts.map(post => post.text), after.editDrafts.c1.text], ["", ["The reply that failed"], "Short, half rewritten"]);
});

test("old drafts that fill the storage give way to the newest reply and the newest comment, and never to an unsent one", async () => {
  const scene = threadScene({ add: offline });
  scene.app.saveLocalStorage(STORED_DRAFTS, { version: 1, compose: Object.fromEntries(Array.from({ length: 63 }, (_, index) => [`old${index}.md::range::1::2`, `Left behind ${index}`])), replies: { "document:t2": { text: "A reply from the older build", open: true, parentId: "" } } });
  const device = scene.device(), thread = scene.open(device.replies);
  send(scene, thread, "The reply that failed");
  thread.compose();
  scene.reply(thread).type("Today's reply");
  await settle();
  const { draft } = device.compose.open({ anchor: { kind: "range", path: "today.md", from: 5, to: 9 } });
  draft.text = "Today's comment";
  device.compose.keep(draft);
  assert.equal(device.keeper.flush(), true);
  const kept = JSON.stringify(scene.stored());
  assert.ok(["Today's reply", "Today's comment", "The reply that failed", "A reply from the older build"].every(words => kept.includes(words)));
  assert.equal(kept.split("Left behind").length - 1, 61);
});

test("a reply that fails after its thread was closed says so, and leads back to its text", async () => {
  let refuse = null;
  const scene = threadScene({ add: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) }), device = scene.device(), thread = scene.open(device.replies), asked = [];
  scene.app.workspace.on("orbit-comments:open-thread", request => asked.push(request.topicId));
  send(scene, thread, "Please check this number");
  await settle();
  thread();
  refuse();
  await settle();
  await nextFrame();
  assert.ok(scene.doc.body.querySelector(".orbit-ui-toast")?.textContent.includes(NOT_SAVED_IN_NOTE));
  toastAction(scene.doc).emit("click");
  assert.deepEqual(asked, ["t1"]);
  const later = scene.open(device.replies);
  await settle();
  assert.equal(scene.reply(later).getValue(), "Please check this number");
});

test("the notice of a reply that was not saved goes away when its thread is open again", async () => {
  let refuse = null;
  const scene = threadScene({ add: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) }), device = scene.device(), thread = scene.open(device.replies);
  send(scene, thread, "Please check this number");
  await settle();
  thread();
  refuse();
  await settle();
  await nextFrame();
  assert.ok(scene.doc.body.querySelector(".orbit-ui-toast"));
  scene.open(device.replies);
  assert.equal(scene.doc.body.querySelector(".orbit-ui-toast"), null);
});

test("a host that keeps its drafts no longer than its dialog hands over the words of a reply that fails after it closed", async () => {
  let refuse = null;
  const scene = threadScene({ add: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) }), thread = scene.open(new Map()), copied = [];
  scene.doc.defaultView.navigator = { clipboard: { writeText: async text => { copied.push(text); } } };
  send(scene, thread, "Please check this number");
  await settle();
  thread();
  refuse();
  await settle();
  await nextFrame();
  assert.ok(scene.doc.body.querySelector(".orbit-ui-toast")?.textContent.includes("What you wrote in “a” was not saved. Copy it, then send it again."));
  toastAction(scene.doc).emit("click");
  await settle();
  assert.deepEqual(copied, ["Please check this number"]);
});

test("a reply that fails while its thread is open says so there and nowhere else", async () => {
  const scene = threadScene({ add: offline }), thread = scene.open(scene.device().replies);
  send(scene, thread, "Please check this number");
  await settle();
  await nextFrame();
  assert.equal(scene.reply(thread).getValue(), "Please check this number");
  assert.equal(scene.doc.body.querySelector(".orbit-ui-toast"), null);
});

test("a reply that fails while its thread stands in a hidden tab is reported too, and waits in its reply box", async () => {
  const scene = threadScene({ add: offline }), thread = scene.open(scene.device().replies);
  thread.root.getClientRects = () => [];
  send(scene, thread, "Please check this number");
  await settle();
  await nextFrame();
  assert.ok(scene.doc.body.querySelector(".orbit-ui-toast")?.textContent.includes(NOT_SAVED_IN_NOTE));
  assert.equal(scene.reply(thread).getValue(), "Please check this number");
});

test("a second view of a discussion goes on from the text typed in the first", async () => {
  const scene = threadScene(), device = scene.device(), left = scene.open(device.replies), right = scene.open(device.replies);
  left.compose();
  scene.reply(left).type("Draft");
  right.refresh();
  scene.reply(left).type("Draft with a long paragraph written on the left");
  scene.reply(right).focus();
  scene.reply(right).type(`${scene.reply(right).getValue()}!`);
  assert.equal(device.replies.get(THREAD_KEY).text, "Draft with a long paragraph written on the left!");
  left.refresh();
  assert.equal(scene.reply(left).getValue(), "Draft with a long paragraph written on the left!");
});

for (const next of ["The next thought", "The reply that failed"]) test(`editing a failed reply restores it before “${next}” in every open reply box`, async () => {
  const scene = threadScene({ add: offline }), device = scene.device(), left = scene.open(device.replies), right = scene.open(device.replies);
  send(scene, left, "The reply that failed");
  left.compose();
  scene.reply(left).type(next);
  await settle();
  right.refresh();
  press({ root: failedRows(left)[0] }, "Edit");
  scene.reply(right).focus();
  scene.reply(right).type(`${scene.reply(right).getValue()}!`);
  const words = `The reply that failed\n\n${next}!`;
  assert.equal(scene.reply(left).getValue(), words);
  device.keeper.flush();
  assert.equal(scene.device().replies.get(THREAD_KEY).text, words);
});

test("sending clears every reply box before an earlier failure restores its words in the focused one", async () => {
  let refuse;
  const scene = threadScene({ add: (options, create) => options.text === "First" ? new Promise((_, reject) => { refuse = reject; }) : create(options) });
  const device = scene.device(), left = scene.open(device.replies), right = scene.open(device.replies);
  send(scene, left, "First");
  await settle();
  left.compose();
  scene.reply(left).type("Second");
  right.compose();
  scene.reply(right).options.onSubmit();
  assert.equal(scene.reply(left).getValue(), "");
  scene.reply(left).focus();
  await settle();
  refuse(new Error("offline"));
  await settle();
  scene.reply(left).type(`${scene.reply(left).getValue()}!`);
  assert.equal(scene.reply(right).getValue(), "First!");
  assert.equal(device.replies.get(THREAD_KEY).text, "First!");
});

test("a reply that fails is shown in the empty reply box of the view that has the focus, before the next key replaces it", async () => {
  let refuse = null;
  const scene = threadScene({ add: () => new Promise((_, reject) => { refuse = () => reject(new Error("offline")); }) }), device = scene.device(), left = scene.open(device.replies), right = scene.open(device.replies);
  send(scene, left, "Ten minutes of thought");
  await settle();
  right.compose();
  scene.reply(right).focus();
  refuse();
  await settle();
  scene.reply(right).type(`${scene.reply(right).getValue()}!`);
  assert.equal(device.replies.get(THREAD_KEY).text, "Ten minutes of thought!");
});

test("a reply restored when the account becomes known survives typing in the focused box", () => {
  const scene = threadScene(), before = scene.device();
  before.replies.set(THREAD_KEY, { text: "Earlier", compose: true });
  before.keeper.dispose();
  const device = scene.device({ account: "" }), view = scene.open(device.replies);
  view.compose();
  scene.reply(view).type("Latest");
  device.keeper.useAccount("alice");
  view.refresh();
  scene.reply(view).type(`${scene.reply(view).getValue()}!`);
  assert.equal(device.replies.get(THREAD_KEY).text, "Earlier\n\nLatest!");
});

test("what is typed after the account was unknown for a moment is kept like the words before it", async () => {
  const scene = threadScene(), device = scene.device(), thread = scene.open(device.replies);
  thread.compose();
  scene.reply(thread).type("First half");
  device.keeper.useAccount("");
  device.keeper.useAccount("alice");
  scene.reply(thread).type("First half and second half");
  device.keeper.flush();
  assert.ok(JSON.stringify(scene.stored()).includes("First half and second half"));
});

test("an open thread shows and keeps only the words of the account that is signed in", async () => {
  const scene = threadScene(), device = scene.device(), thread = scene.open(device.replies), kept = login => JSON.stringify(scene.app.loadLocalStorage(`orbit-comments-drafts:${login}`));
  const signIn = login => { scene.state.actor = login; device.keeper.useAccount(login); thread.refresh(); };
  thread.compose();
  scene.reply(thread).type("The first account's half reply");
  signIn("bob");
  thread.compose();
  assert.equal(scene.reply(thread).getValue(), "");
  scene.reply(thread).type("The second account's words");
  signIn("alice");
  assert.equal(scene.reply(thread).getValue(), "The first account's half reply");
  assert.deepEqual([kept("alice").includes("first account"), kept("alice").includes("second account")], [true, false]);
  assert.deepEqual([kept("bob").includes("first account"), kept("bob").includes("second account")], [false, true]);
});

test("a thread drawn before the account is known takes over the kept reply, the unsent replies and the edits", async () => {
  const scene = threadScene({ records: [commentRecord("t1", { owner: "bob" }), commentRecord("c1", { parentId: "t1", text: "Short" })] }), before = scene.device();
  before.replies.set(THREAD_KEY, { text: "Kept from yesterday", open: true, compose: true, parentId: "", pendingPosts: [failedPost("p1", "The reply that failed")], editDrafts: { c1: { text: "Short, half rewritten", original: "Short" } } });
  before.keeper.dispose();
  const device = scene.device({ account: "" }), thread = scene.open(device.replies);
  device.keeper.useAccount("alice");
  thread.refresh();
  assert.equal(scene.reply(thread)?.getValue(), "Kept from yesterday");
  assert.equal(failedRows(thread).length, 1);
  device.replies.touch(THREAD_KEY);
  device.keeper.flush();
  const kept = JSON.stringify(scene.stored());
  assert.ok(["Kept from yesterday", "The reply that failed", "Short, half rewritten"].every(words => kept.includes(words)));
});

test("An embedded discussion keeps a failed send and newer draft with the original account across reload", async () => {
  let reject;
  const scene = threadScene({ add: () => new Promise((_, fail) => { reject = fail; }) });
  const { discussionDrafts } = scene.box.core("drafts.js");
  const load = () => discussionDrafts(scene.app, scene.api.getActor);
  const before = load(), thread = scene.open(before.open("embedded"));
  send(scene, thread, "Offline");
  thread.compose();
  scene.reply(thread).type("A newer draft");
  await settle();
  assert.equal(before.busy(), true);
  scene.state.actor = "bob";
  thread.refresh();
  assert.equal(scene.reply(thread)?.getValue() || "", "");
  reject(new Error("offline"));
  await settle();
  assert.equal(before.busy(), false);
  thread();
  before.dispose();
  assert.equal(scene.stored(), null);
  const after = load();
  assert.ok(!after.open("embedded").get(THREAD_KEY)?.text);
  scene.state.actor = "alice";
  const restored = after.open("embedded").get(THREAD_KEY);
  assert.equal(restored?.text, "A newer draft");
  assert.equal(restored.pendingPosts[0].text, "Offline");
  assert.equal(restored.pendingPosts[0].state, "failed");
  after.dispose();
});
