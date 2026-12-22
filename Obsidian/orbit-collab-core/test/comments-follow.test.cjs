"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const { sharedVault, device, disposeDevices, documentThread } = require("./comment-service-fixture.cjs");
const { registerHistorySource } = require("../../orbit-core/collab/history-source");
const { createAnchorFollower, standsIn } = require("../../orbit-core/collab/anchor-follow");
const { createGitHistorySource, parseFileLog } = require("../history-source-git");
const { digest } = require("../markdown");

afterEach(() => disposeDevices());

const BEFORE = "Intro line.\n\nThe commented paragraph says one thing.\n\nOutro line.\n";
const AFTER = "Intro line.\n\nA complete rewrite of the commented paragraph, in other words.\n\nOutro line.\n";

function listSource(base, later, calls = []) {
  const all = [{ id: "c1", at: 1, text: base }, ...later];
  return { versions: async (path, basis, { after = "", limit = Infinity } = {}) => {
    calls.push(after);
    const index = after ? all.findIndex(item => item.id === after) : -1, from = index === -1 ? 1 : index + 1;
    return { base: { id: "c1", at: 1, ...(index === -1 ? { text: base } : {}) }, start: index === -1 ? null : { id: all[index].id, text: all[index].text }, versions: all.slice(from, from + limit), more: from + limit < all.length, total: all.length - 1 };
  } };
}

const spanOf = (text, needle, from = 0) => { const at = text.indexOf(needle, from); assert.ok(at >= 0, needle); return { from: at, to: at + needle.length }; };
async function edited(node, vault, text) { vault.put("Notes/a.md", text); await node.workspace.scan(); await node.comments.refresh(); await settle(node); }

async function settle(node) { await node.comments.follower?.idle(); await node.comments.refresh(); }

async function rewritten(source, { settled = true } = {}) {
  const vault = sharedVault({ "Notes/a.md": BEFORE }), node = device(vault);
  if (source) registerHistorySource(node.app, source(BEFORE));
  const from = BEFORE.indexOf("The commented"), { id } = await documentThread(node, vault, { from, to: from + "The commented paragraph says one thing.".length });
  vault.put("Notes/a.md", AFTER); await node.workspace.scan(); await node.comments.refresh();
  if (settled) await settle(node);
  return { node, id };
}

test("a rewritten passage is followed through the history: the thread stays on what replaced it and says that it changed", async () => {
  const { node, id } = await rewritten(base => listSource(base, [{ id: "c2", at: 2, text: AFTER }]));
  const location = node.comments.location(id);
  assert.equal(location.status, "attached");
  assert.equal(location.quote, "A complete rewrite of the commented paragraph, in other words.");
  assert.equal(location.follow.state, "followed"); assert.equal(location.follow.changed, true); assert.equal(location.follow.since, "c1");
  const thread = (await node.comments.pathThreads("Notes/a.md")).find(item => item.id === id);
  assert.equal(thread.anchor.follow.state, "followed");
});

test("the matcher's answer shows until the walk has caught up, and the walk runs off the refresh", async () => {
  const { node, id } = await rewritten(base => listSource(base, [{ id: "c2", at: 2, text: AFTER }]), { settled: false });
  assert.equal(node.comments.location(id).follow, undefined);
  await settle(node);
  assert.equal(node.comments.location(id).follow.state, "followed");
});

test("checkpoints stay on the device across a restart, and the walk continues from them instead of from the base", async () => {
  const calls = [], { node, id } = await rewritten(base => listSource(base, [{ id: "c2", at: 2, text: AFTER }], calls));
  const mark = node.comments.follower.mark(id);
  assert.match(mark, /^c2:\d+$/);
  node.comments.follower.dispose();
  const stored = node.app.loadLocalStorage("orbit-comments-anchor-follow");
  assert.equal(stored.v, 2); assert.deepEqual(Object.keys(stored.items), [id]);
  const again = createAnchorFollower(node.app), root = node.comments.journal.get("comment", id);
  assert.equal(again.mark(id), "c2:0");
  calls.length = 0;
  const follow = await again.follow(root, { path: "Notes/a.md", raw: AFTER, hash: "" });
  assert.equal(follow.state, "followed"); assert.deepEqual(calls, ["c2"]);
  again.retain([]); again.dispose();
  assert.deepEqual(Object.keys(node.app.loadLocalStorage("orbit-comments-anchor-follow").items), []);
});

test("a history that fails for a moment (a rename not yet committed) is asked again instead of ending as E4", async () => {
  let fail = 0;
  const { node, id } = await rewritten(base => { const inner = listSource(base, [{ id: "c2", at: 2, text: AFTER }]); return { versions: async (...args) => { if (args[2]?.limit === 0 && fail++ < 1) throw new Error("not yet"); return inner.versions(...args); } }; });
  await settle(node);
  const location = node.comments.location(id);
  assert.equal(location.follow.state, "followed"); assert.equal(location.quote, "A complete rewrite of the commented paragraph, in other words.");
});

test("without a history source the matcher alone places the thread, as before, and adds no following state", async () => {
  const { node, id } = await rewritten(null);
  const location = node.comments.location(id);
  assert.equal(location.status, "detached"); assert.equal(location.follow, undefined);
});

test("E4: a history that cannot be read leaves the matcher's answer and says that the thread is not followed", async () => {
  const { node, id } = await rewritten(() => ({ versions: async () => null }));
  const location = node.comments.location(id);
  assert.equal(location.status, "detached"); assert.equal(location.follow.state, "not-followed"); assert.equal(location.follow.rule, "E4");
});

test("a formatter that strips whitespace at line ends leaves the comment on its passage, marks no change and shares no position", async () => {
  const passage = "这一段是被评论的内容。", padded = `# 周会  \n\n第一点  \n第二点  \n\n${passage}\n\n结尾。\n`, stripped = padded.replace(/ +$/gm, "").replace("结尾。", "结尾，加了几个字。");
  const vault = sharedVault({ "Notes/a.md": padded }), node = device(vault);
  registerHistorySource(node.app, listSource(padded, [{ id: "c2", at: 2, text: stripped }]));
  const from = padded.indexOf(passage), { id } = await documentThread(node, vault, { from, to: from + passage.length });
  vault.put("Notes/a.md", stripped); await node.workspace.scan(); await node.comments.refresh(); await settle(node); await node.comments.refresh();
  const location = node.comments.location(id);
  assert.equal(location.quote, passage); assert.equal(location.follow.state, "unchanged"); assert.equal(location.follow.changed, false);
  assert.equal(node.comments.hintQueue.size, 0);
  assert.deepEqual([...vault.files.keys()].filter(file => file.includes("/anchors/")), []);
});

test("a range that another member chose is followed from the choice on: it stays through edits elsewhere and through a rewrite of the chosen passage", async () => {
  const first = "First passage, the original selection.", second = "Second passage, the one Bob chooses.", rewritten = "Everything Bob had chosen is now said in other words.";
  const v1 = `Intro line.\n\n${first}\n\n${second}\n\nOutro line.\n`, v2 = v1.replace("Intro line.", "Intro line, longer."), v3 = v2.replace(second, rewritten);
  const members = [{ id: "alice" }, { id: "bob" }], vault = sharedVault({ "Notes/a.md": v1 }), alice = device(vault, { members }), bob = device(vault, { actor: "bob", members });
  registerHistorySource(bob.app, listSource(v1, [{ id: "c2", at: 2, text: v2 }, { id: "c3", at: 3, text: v3 }]));
  const { id } = await documentThread(alice, vault, spanOf(v1, first));
  await bob.journal.load(); await bob.workspace.scan(); await bob.comments.refresh();
  const anchor = await bob.comments.capture({ path: "Notes/a.md", expectedHash: digest(v1), ...spanOf(v1, second) });
  assert.equal((await bob.comments.changeRange(id, anchor)).mode, "hint");
  await edited(bob, vault, v2);
  assert.equal(bob.comments.location(id).quote, second);
  await edited(bob, vault, v3);
  assert.equal(bob.comments.location(id).quote, rewritten);
  assert.equal(bob.comments.location(id).follow.original, second);
});

test("after the owner moved a comment to another place with the same words, it is followed from there", async () => {
  const v1 = "# 排期\n\n甲：待定\n\n乙：待定\n\n结尾。\n", v2 = v1.replace("结尾。", "结尾，加了一句。"), v3 = v2.replace("乙：待定", "乙：周五");
  const vault = sharedVault({ "Notes/a.md": v1 }), node = device(vault);
  registerHistorySource(node.app, listSource(v1, [{ id: "c2", at: 2, text: v2 }, { id: "c3", at: 3, text: v3 }]));
  const { id } = await documentThread(node, vault, spanOf(v1, "待定"));
  const second = spanOf(v1, "待定", v1.indexOf("乙"));
  await node.comments.changeRange(id, await node.comments.capture({ path: "Notes/a.md", expectedHash: digest(v1), ...second }));
  await edited(node, vault, v2);
  assert.equal(node.comments.location(id).from, second.from);
  await edited(node, vault, v3);
  assert.equal(node.comments.location(id).quote, "周五");
});

test("a comment on a selection longer than its journal anchor keeps the whole selection after an edit elsewhere", async () => {
  const long = Array.from({ length: 60 }, (_, index) => `第${index + 1}段：${"很长的选区内容，".repeat(12)}`).join("\n\n");
  const v1 = `开头。\n\n${long}\n\n结尾。\n`, v2 = v1.replace("开头。", "开头，改过。");
  assert.ok(long.length > 5000);
  const vault = sharedVault({ "Notes/a.md": v1 }), node = device(vault);
  registerHistorySource(node.app, listSource(v1, [{ id: "c2", at: 2, text: v2 }]));
  const { id } = await documentThread(node, vault, spanOf(v1, long));
  await edited(node, vault, v2);
  const location = node.comments.location(id);
  assert.equal(location.to - location.from, long.length);
  assert.equal(location.follow.state, "unchanged");
});

test("checkpoints that an earlier build stored are not continued: every thread is walked again from its own version", async () => {
  const { node, id } = await rewritten(base => listSource(base, [{ id: "c2", at: 2, text: AFTER }]));
  node.comments.follower.dispose();
  const stored = node.app.loadLocalStorage("orbit-comments-anchor-follow");
  node.app.saveLocalStorage("orbit-comments-anchor-follow", { ...stored, v: 1 });
  const again = createAnchorFollower(node.app), root = node.comments.journal.get("comment", id);
  assert.equal((await again.follow(root, { path: "Notes/a.md", raw: AFTER, hash: "" })).state, "pending");
  again.dispose();
});

test("the Git history source reads each commit's blob of the note from a raw log, oldest first, and marks a deletion", () => {
  const nul = String.fromCharCode(0), blob = "a".repeat(40), next = "b".repeat(40), zero = "0".repeat(40);
  const log = [nul + "C" + "2".repeat(40) + nul + "200", "", ":100644 000000 " + next + " " + zero + " D\tNotes/a.md", nul + "C" + "1".repeat(40) + nul + "100", "", ":100644 100644 " + blob + " " + next + " M\tNotes/a.md"].join("\n");
  const commits = parseFileLog(log);
  assert.deepEqual(commits.map(item => [item.sha[0], item.blob ? item.blob[0] : null, item.deleted]), [["1", "b", false], ["2", null, true]]);
});

function fakeGit(texts) {
  const nul = String.fromCharCode(0), shas = texts.map((_, index) => "c" + (index + 1).toString(16).padStart(39, "0")), blobs = texts.map((_, index) => "a" + (index + 1).toString(16).padStart(39, "0"));
  const log = texts.map((_, index) => [nul + "C" + shas[index] + nul + String(100 * (index + 1)), "", ":100644 100644 " + (index ? blobs[index - 1] : "0".repeat(40)) + " " + blobs[index] + " " + (index ? "M" : "A") + "\tNotes/a.md"].join("\n")).reverse().join("\n");
  return { shas, git: { head: async () => "head", run: async () => ({ stdout: log }), blobs: async wanted => new Map(wanted.map(blob => [blob, { text: texts[blobs.indexOf(blob)] }])) } };
}

test("binding: the newest committed version in which the selection stands exactly with its context is found from HEAD, and a repeated short quote binds to its own place", async () => {
  const v1 = "甲，乙。\n\n丙，丁。\n", v2 = "甲，乙。\n\n丙，丁。\n\n加一段。\n", v3 = "甲，乙。\n\n丙，丁改了。\n\n加一段。\n";
  const { shas, git } = fakeGit([v1, v2, v3]), source = createGitHistorySource({ git });
  const from = v1.indexOf("丙，") + 1, anchor = { kind: "range", from, to: from + 1, quote: "，", prefix: v1.slice(0, from), suffix: "丁。\n" };
  assert.deepEqual(standsIn(anchor)(v2), { from, to: from + 1 }); assert.equal(standsIn(anchor)(v3), null);
  const history = await source.versions("Notes/a.md", { hash: "unknown", quote: "，", locate: standsIn(anchor) });
  assert.equal(history.base.id, shas[1]); assert.deepEqual([history.base.from, history.base.to], [from, from + 1]);
  assert.deepEqual(history.versions.map(item => item.id), [shas[2]]);
  assert.equal(await source.versions("Notes/a.md", { hash: "unknown", quote: "，", locate: standsIn({ ...anchor, prefix: "无此上下文" }) }), null);
});

test("the Git history source keeps the texts of one request together when its cache is full", async () => {
  const texts = Array.from({ length: 700 }, (_, index) => "Kept line.\n\nVersion " + index + ".\n");
  const { shas, git } = fakeGit(texts), source = createGitHistorySource({ git });
  const all = await source.versions("Notes/a.md", { hash: "unknown", locate: text => text.includes("Version 0.") ? { from: 0, to: 10 } : null }, { limit: 700 });
  assert.equal(all.base.id, shas[0]); assert.equal(all.versions.length, 699); assert.ok(all.versions.every((item, index) => item.text === texts[index + 1]));
});

test("the Git history source reads a long history in chunks after a checkpoint, without a ceiling of versions", async () => {
  const texts = Array.from({ length: 150 }, (_, index) => "Kept line.\n\nVersion " + index + ".\n");
  const { shas, git } = fakeGit(texts), source = createGitHistorySource({ git });
  const first = await source.versions("Notes/a.md", { hash: "unknown", quote: "Kept line.", locate: text => text.startsWith("Kept line.") && text.includes("Version 0.") ? { from: 0, to: 10 } : null }, { limit: 32 });
  assert.equal(first.base.id, shas[0]); assert.equal(first.versions.length, 32); assert.equal(first.more, true); assert.equal(first.total, 149);
  const rest = await source.versions("Notes/a.md", { hash: "unknown" }, { base: shas[0], after: shas[140], limit: 32 });
  assert.equal(rest.start.id, shas[140]); assert.equal(rest.start.text, texts[140]); assert.equal(rest.versions.length, 9); assert.equal(rest.more, false);
});

test("SL-P0-3: Git history source follows comment anchors across orbit-sync merge commits where shared collab is Parent 2", async () => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const { execFileSync } = require("node:child_process");
  const { GitHistory } = require("../git-history");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-merge-follow-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const g = (...a) => execFileSync("git", a, { cwd: root, env, encoding: "utf8" }).trim();
  const git = new GitHistory({ root });
  try {
    g("init", "-q", "-b", "collab");
    fs.mkdirSync(path.join(root, "Notes"), { recursive: true });
    const v0 = "Intro.\n\nBase paragraph.\n\nOutro.\n";
    const v1 = "Intro.\n\nTeam paragraph v1.\n\nOutro.\n";
    const v2 = "Intro.\n\nTeam paragraph v2 rewritten.\n\nOutro.\n";
    fs.writeFileSync(path.join(root, "Notes/a.md"), v0);
    g("add", "-A"); g("commit", "-q", "-m", "base");
    const c0 = g("rev-parse", "HEAD");
    g("checkout", "-q", "-b", "remote-collab");
    fs.writeFileSync(path.join(root, "Notes/a.md"), v1);
    g("add", "-A"); g("commit", "-q", "-m", "remote-v1");
    const c1 = g("rev-parse", "HEAD"), blob1 = g("rev-parse", `${c1}:Notes/a.md`);
    fs.writeFileSync(path.join(root, "Notes/a.md"), v2);
    g("add", "-A"); g("commit", "-q", "-m", "remote-v2");
    const c2 = g("rev-parse", "HEAD");
    g("checkout", "-q", "collab");
    fs.writeFileSync(path.join(root, "Notes/local.md"), "local spur\n");
    g("add", "-A"); g("commit", "-q", "-m", "local-spur");
    const localHead = g("rev-parse", "HEAD");
    fs.writeFileSync(path.join(root, "Notes/a.md"), v2);
    g("add", "-A");
    const tree = g("write-tree");
    const mergeSha = g("commit-tree", tree, "-p", localHead, "-p", c2, "-m", "sync merge");
    g("reset", "-q", "--hard", mergeSha);
    assert.equal(g("rev-parse", "HEAD^1"), localHead);
    assert.equal(g("rev-parse", "HEAD^2"), c2);
    const source = createGitHistorySource({ git });
    assert.equal(source.revision(), mergeSha);
    const hist = await source.versions("Notes/a.md", { blob: blob1, quote: "Team paragraph v1." });
    assert.ok(hist, "must bind Parent 2 commit across merge");
    assert.equal(hist.base.id, c1);
    assert.equal(hist.base.text, v1);
    assert.ok(hist.versions.length >= 1);
    assert.equal(hist.versions.at(-1).text, v2);
    assert.ok(c0 && mergeSha);
  } finally { git.dispose(); fs.rmSync(root, { recursive: true, force: true }); }
});

test("SL-P1-5 & SL-P2-2: unreadable resume start blob returns null instead of undefined string, and enqueue honors path changes", async () => {
  const { shas, git } = fakeGit(["v0\n", "v1\n", "v2\n"]);
  git.blobs = async wanted => new Map(wanted.map(b => [b, { text: undefined, truncated: true }]));
  const source = createGitHistorySource({ git });
  assert.equal(await source.versions("Notes/a.md", { hash: "h" }, { base: shas[0], after: shas[1], limit: 10 }), null);

  let releaseFirst;
  const pathsSeen = [];
  const store = new Map();
  const app = { loadLocalStorage: k => store.get(k), saveLocalStorage: (k, v) => store.set(k, v) };
  registerHistorySource(app, {
    revision: () => "r1",
    versions: async p => {
      pathsSeen.push(p);
      if (pathsSeen.length === 1) await new Promise(r => { releaseFirst = r; });
      return { base: { id: "c1", text: "alpha\n" }, start: null, versions: [], more: false, total: 0 };
    },
  });
  const follower = createAnchorFollower(app);
  const root = { id: "t1", values: { anchor: { kind: "range", from: 0, to: 5, quote: "alpha", prefix: "", suffix: "\n", documentHash: "a".repeat(64) } } };
  await follower.follow(root, { path: "old.md", raw: "alpha\n" });
  while (!releaseFirst) await new Promise(r => setTimeout(r, 1));
  await follower.follow(root, { path: "new.md", raw: "alpha\n" });
  releaseFirst();
  await follower.idle();
  assert.deepEqual(pathsSeen, ["old.md", "new.md"]);
  follower.dispose();
});
