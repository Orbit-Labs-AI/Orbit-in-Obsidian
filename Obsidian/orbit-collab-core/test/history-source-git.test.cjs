"use strict";
const { afterEach, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { execFileSync } = require("node:child_process");
const { GitHistory } = require("../git-history");
const { createGitHistorySource } = require("../history-source-git");
const { registerHistorySource } = require("../../orbit-core/collab/history-source");
const { createAnchorFollower, standsIn } = require("../../orbit-core/collab/anchor-follow");
const { captureAnchor } = require("../comment-anchor");
const { digest } = require("../markdown");
const { gitEnvironment } = require("../../orbit-testkit/quiet-git.cjs");

const open = [];
afterEach(() => { for (const close of open.splice(0)) close(); });

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "orbit-history-source-"))), git = new GitHistory({ root });
  let clock = Date.parse("2026-12-01T08:00:00Z") / 1000;
  const env = () => ({ ...gitEnvironment(), GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_AUTHOR_DATE: clock + " +0000", GIT_COMMITTER_DATE: clock + " +0000" });
  const g = (...args) => execFileSync("git", args, { cwd: root, env: env(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  g("init", "-q", "-b", "main");
  g("config", "maintenance.auto", "false");
  open.push(() => { git.dispose(); fs.rmSync(root, { recursive: true, force: true }); });
  const put = (file, text) => { const full = path.join(root, file); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); };
  const commit = message => { clock += 60; g("add", "-A"); g("commit", "-q", "--allow-empty", "-m", message); return g("rev-parse", "HEAD"); };
  const merge = (...args) => { clock += 60; g("merge", "-q", "--no-ff", "-m", "sync", ...args); return g("rev-parse", "HEAD"); };
  return { root, g, put, commit, merge, source: createGitHistorySource({ git }), blob: file => g("rev-parse", "HEAD:" + file), now: () => clock * 1000 };
}

function thread(file, text, needle, { at, blob, from = text.indexOf(needle) }) {
  const anchor = captureAnchor(file, text, { from, to: from + needle.length });
  return { id: "t1", values: { anchor, origin: { version: { blob, hash: digest(text) }, state: "range", from, to: from + needle.length } }, history: [{ at: new Date(at).toISOString() }] };
}

async function followed(source, root, file, text, store = new Map()) {
  const app = { loadLocalStorage: key => store.get(key), saveLocalStorage: (key, value) => store.set(key, value) };
  registerHistorySource(app, source);
  const follower = createAnchorFollower(app);
  let answer = null;
  for (let pass = 0; pass < 4; pass++) { answer = await follower.follow(root, { path: file, raw: text, hash: digest(text) }); await follower.idle(); }
  follower.dispose();
  return answer;
}

const probe = root => ({ blob: root.values.origin.version.blob, hash: root.values.anchor.documentHash, at: Date.parse(root.history[0].at), locate: standsIn(root.values.anchor) });
const filler = Array.from({ length: 12 }, (_, index) => "第" + (index + 1) + "段原文保持不变，这里是它的内容。").join("\n\n");

test("an uncommitted passage is searched once per note history, not once per vault commit", async () => {
  const r = repo(), file = "Plan.md";
  r.put(file, "before"); r.commit("base");
  let searched = 0;
  const look = { binding: "one", hash: digest("missing"), at: r.now(), locate: text => {
    searched++;
    return text === "missing" ? { from: 0, to: 7 } : null;
  } };
  assert.ok(await r.source.versions(file, look) === null);
  const initial = searched;
  assert.ok(initial > 0);
  r.put("Other.md", "unrelated"); r.commit("other");
  assert.ok(await r.source.versions(file, look) === null);
  assert.equal(searched, initial);
  await r.source.versions(file, { ...look, binding: "another" });
  await r.source.versions(file, { ...look, at: look.at + 1 });
  assert.equal(searched, initial * 3);
  r.put(file, "missing"); const saved = r.commit("briefly present");
  r.put(file, "before"); r.commit("back to original text");
  assert.equal((await r.source.versions(file, look))?.base.id, saved);
});

test("concurrent readers share overlapping blobs without counting a text twice against the cache limit", async () => {
  const { explore } = await import("../../orbit-testkit/schedule.mjs");
  const ids = ["1", "2", "3", "4"].map(digit => digit.repeat(40));
  const log = ids.map((id, i) => `\0C${id}\0${i + 1}\n:100644 100644 ${ids[i - 1] || "0".repeat(40)} ${id} M\tPlan.md`).reverse().join("\n");
  await explore(async ({ step }) => {
    const seen = [], body = "x".repeat(1500000);
    const source = createGitHistorySource({ git: {
      head: async () => ids.at(-1),
      run: async () => ({ stdout: log }),
      async blobs(wanted) {
        seen.push(...wanted);
        await step("read batch");
        return new Map(wanted.map(id => [id, { text: body + id }]));
      },
    } });
    const ask = i => source.versions("Plan.md", { blob: ids[i] }, { limit: 2 });
    const [first, second] = await Promise.all([ask(0), ask(1)]);
    assert.equal(first.versions[1].text.slice(-40), ids[2]);
    assert.equal(second.versions[1].text.slice(-40), ids[3]);
    const before = seen.length;
    await ask(0); await ask(1);
    assert.equal(seen.length - before, 0, "all four texts fit within the cache");
    assert.deepEqual(seen.sort(), ids);
  });
});

test("a temporary failure reading or inspecting a version is not a permanent miss for its anchor", async () => {
  const r = repo(), file = "Plan.md";
  r.put(file, "here"); r.commit("base");
  const read = r.source.git.blobs.bind(r.source.git);
  let absent = true, throws = false;
  r.source.git.blobs = async (...args) => absent ? new Map() : read(...args);
  const probe = { binding: "same", locate: () => {
    if (throws) throw new Error("scan unavailable");
    return { from: 0, to: 4 };
  } };
  assert.ok(await r.source.versions(file, probe) === null);
  absent = false; throws = true;
  assert.ok(await r.source.versions(file, probe) === null);
  throws = false;
  assert.equal((await r.source.versions(file, probe))?.base.text, "here");
});

test("a passage that arrives with an offline edit under the note's old name is found, although an earlier search missed it", async () => {
  const r = repo(), base = filler + "\n", added = "离线时补写的一段。", look = { binding: "one", hash: digest("missing"), locate: text => { const from = text.indexOf(added); return from < 0 ? null : { from, to: from + added.length }; } };
  r.put("Old.md", base); r.commit("base");
  r.g("checkout", "-q", "-b", "offline"); r.put("Old.md", base + "\n" + added + "\n"); r.commit("offline edit");
  r.g("checkout", "-q", "main"); r.g("mv", "Old.md", "New.md"); r.commit("rename");
  assert.ok(await r.source.versions("New.md", look) === null);
  const merged = r.merge("offline");
  assert.equal(r.blob("New.md"), r.g("rev-parse", "offline:Old.md"));
  assert.equal((await r.source.versions("New.md", look))?.base.id, merged);
});

test("a page that another device moved, edited there and merged is never read as deleted, and a comment on a repeated short word keeps following", async () => {
  const r = repo(), v0 = "# 排期\n\n甲：待定\n\n乙：待定\n\n" + filler + "\n", v1 = v0.replace("# 排期", "# 排期表"), v2 = v1.replace("乙：", "乙和丙："), v3 = v2.replace("第2段原文", "第二段原文"), v4 = v3.replace("第9段原文", "第九段原文");
  r.put("Notes/a.md", v0); r.put("Notes/b.md", "stays\n"); r.commit("base");
  r.g("checkout", "-q", "-b", "bob");
  r.put("Notes/a.md", v1); r.commit("bob edits");
  const root = thread("Notes/a.md", v1, "待定", { at: r.now() + 1000, blob: r.blob("Notes/a.md"), from: v1.lastIndexOf("待定") });
  r.put("Notes/a.md", v2); r.commit("bob edits the passage's line");
  r.put("Plans/keep.md", "x\n"); r.g("mv", "Notes/a.md", "Plans/a.md"); r.commit("bob moves the page");
  r.put("Plans/a.md", v3); r.commit("bob edits it there");
  r.g("checkout", "-q", "main"); r.put("Alice/own.md", "local\n"); r.commit("alice's own commit");
  r.merge("bob");
  r.put("Plans/a.md", v4); r.commit("later edit");
  const history = await r.source.versions("Plans/a.md", probe(root));
  assert.deepEqual(history.versions.map(version => version.text), [v2, v3, v4]);
  const answer = await followed(r.source, root, "Plans/a.md", v4);
  assert.deepEqual([answer.state, answer.from], ["unchanged", v4.lastIndexOf("待定")]);
});

for (const side of ["alice", "bob"]) test("a comment made on the other parent's old path follows the merge and the next edit on " + side, async () => {
  const base = "# 计划\n\n暂不排期。\n\n" + filler + "\n", a = base.replace("暂不排期。", "甲：待定\n\n乙：待定"), b = base.replace("计划", "下周计划"), both = a.replace("计划", "下周计划"), next = both.replace("乙：待定", "乙：周五");
  const r = repo(), file = "Notes/a.md", moved = "Notes/plan.md";
  r.put(file, base); r.commit("base");
  r.g("checkout", "-q", "-b", "bob"); r.put(file, b); r.commit("bob edits title");
  r.g("mv", file, moved); r.commit("bob moves");
  r.g("checkout", "-q", "main"); r.put(file, a); const original = r.commit("alice adds pending dates");
  const comment = thread(file, a, "待定", { at: r.now() + 1000, blob: r.blob(file), from: a.lastIndexOf("待定") });
  if (side === "bob") r.g("checkout", "-q", "bob");
  r.merge(side === "alice" ? "bob" : "main");
  assert.ok(r.g("show", "HEAD:" + moved) === both.trim());
  r.put(moved, next); r.commit("edit after");
  const history = await r.source.versions(moved, probe(comment)), answer = await followed(r.source, comment, moved, next);
  assert.deepEqual(history?.versions.map(x => x.text), [both, next]);
  assert.deepEqual([history?.base.id, answer.state, answer.from, answer.to], [original, "followed", next.indexOf("周五"), next.indexOf("周五") + 2]);
});

test("moving a page there and back, and moving its folder, is no deletion; deleting it is one until it comes back", async () => {
  const r = repo(), text = "开头。\n\n这一段会被评论，之后页面搬来搬去。\n\n" + filler + "\n", passage = "这一段会被评论，之后页面搬来搬去。";
  r.put("A/page.md", text); r.commit("base");
  const root = thread("A/page.md", text, passage, { at: r.now(), blob: r.blob("A/page.md") });
  r.g("mv", "A", "B"); r.commit("folder moved"); r.g("mv", "B", "A"); r.commit("and back"); r.g("mv", "A", "C"); r.commit("moved again");
  assert.ok((await r.source.versions("C/page.md", probe(root))).versions.every(version => version.text === text));
  assert.equal((await followed(r.source, root, "C/page.md", text)).state, "unchanged");
  r.g("rm", "-q", "C/page.md"); r.commit("deleted");
  r.put("C/page.md", "新的开头。\n\n" + text); r.commit("restored");
  assert.ok((await r.source.versions("C/page.md", probe(root))).versions.some(version => version.text === null));
  assert.equal((await followed(r.source, root, "C/page.md", "新的开头。\n\n" + text)).state, "unchanged");
});

test("a page made from a copy of another page has its own history only, also when both arrive through a merge", async () => {
  const r = repo(), page = day => "# " + day + " 群聊总结\n\n## 今日要点\n\n待补充\n\n" + filler + "\n", old = page("10-25"), fresh = page("10-26");
  r.put("Daily/10-25.md", old); r.commit("first day");
  r.g("checkout", "-q", "-b", "bob");
  r.put("Daily/10-26.md", fresh); r.commit("second day, copied from the first");
  const root = thread("Daily/10-26.md", fresh, "10-26 群聊总结", { at: r.now() + 1000, blob: r.blob("Daily/10-26.md") }), next = fresh.replace("第3段原文", "第三段原文");
  r.put("Daily/10-26.md", next); r.commit("bob edits the second day");
  r.g("checkout", "-q", "main");
  r.put("Daily/10-25.md", old.replace("待补充", "第一天的要点")); r.commit("alice fills in the first day");
  r.merge("bob");
  r.g("rm", "-q", "Daily/10-25.md"); r.commit("the first day is deleted");
  const later = next.replace("待补充", "第二天的要点"); r.put("Daily/10-26.md", later); r.commit("the second day is filled in");
  const history = await r.source.versions("Daily/10-26.md", probe(root));
  assert.deepEqual(history.versions.map(version => version.text), [next, later]);
  assert.equal((await followed(r.source, root, "Daily/10-26.md", later)).state, "unchanged");
});

test("an old name that another page took over later adds nothing to the moved page's history", async () => {
  const r = repo(), text = "开头。\n\n这一段属于被移动的页面，不属于后来的同名页面。\n\n" + filler + "\n", passage = "这一段属于被移动的页面，不属于后来的同名页面。";
  r.put("Notes/a.md", text); r.commit("base");
  const root = thread("Notes/a.md", text, passage, { at: r.now(), blob: r.blob("Notes/a.md") });
  r.g("mv", "Notes/a.md", "Notes/moved.md"); r.commit("moved");
  r.put("Notes/a.md", "完全是另一篇笔记。\n"); r.commit("another page under the old name");
  r.put("Notes/a.md", "完全是另一篇笔记，又改了一次。\n"); r.commit("edited");
  const later = text.replace("开头。", "开头，改过。"); r.put("Notes/moved.md", later); r.commit("later edit");
  assert.deepEqual((await r.source.versions("Notes/moved.md", probe(root))).versions.map(version => version.text), [text, later]);
});

test("a page whose name holds brackets or a star gets its own history, not that of the pages the pattern would match", async () => {
  const r = repo(), one = "第一章。\n\n这一段属于合本。\n", other = "另一份笔记。\n";
  r.put("Notes/第[12]章.md", one); r.commit("own"); r.put("Notes/第1章.md", other); r.commit("other"); r.put("Notes/第1章.md", other + "\n再加一段。\n"); r.commit("other again");
  const root = thread("Notes/第[12]章.md", one, "这一段属于合本。", { at: r.now(), blob: r.g("rev-parse", "HEAD:Notes/第[12]章.md") });
  assert.deepEqual((await r.source.versions("Notes/第[12]章.md", probe(root))).versions, []);
});

test("a comment made after a revert starts from the version of its own time, not from the older version with the same text", async () => {
  const r = repo(), a = "# 清单\n\n待补充\n\n## 一\n\n内容一。\n\n## 二\n\n待补充\n\n结尾。\n", b = a.replace("## 二\n\n待补充\n\n", ""), c = a.replace("内容一。", "内容一，改过。");
  r.put("Notes/a.md", a); r.commit("a"); r.put("Notes/a.md", b); r.commit("b"); r.put("Notes/a.md", a); r.commit("a again");
  const from = a.indexOf("待补充", a.indexOf("## 二")), root = thread("Notes/a.md", a, "待补充", { at: r.now() + 1000, blob: r.blob("Notes/a.md"), from });
  r.put("Notes/a.md", c); r.commit("c");
  assert.deepEqual((await r.source.versions("Notes/a.md", probe(root))).versions.map(version => version.text), [c]);
  assert.equal((await followed(r.source, root, "Notes/a.md", c)).from, c.indexOf("待补充", c.indexOf("## 二")));
});

test("versions of a branch that never held the commented version are left out, and both branches' edits arrive with their merge", async () => {
  const r = repo(), base = "开头。\n\n共同的一段。\n\n" + filler + "\n", passage = "这一段只写在自己的分支上。", mine = base.replace("共同的一段。", "共同的一段。\n\n" + passage), theirs = base.replace("第12段原文", "第十二段原文");
  r.put("Notes/a.md", base); r.commit("base");
  r.g("checkout", "-q", "-b", "bob"); r.put("Notes/a.md", theirs); r.commit("bob edits the end");
  r.g("checkout", "-q", "main"); r.put("Notes/a.md", mine); r.commit("alice adds the passage");
  const root = thread("Notes/a.md", mine, passage, { at: r.now(), blob: r.blob("Notes/a.md") });
  r.merge("bob");
  const both = mine.replace("第12段原文", "第十二段原文");
  assert.deepEqual((await r.source.versions("Notes/a.md", probe(root))).versions.map(version => version.text), [both]);
  assert.equal((await followed(r.source, root, "Notes/a.md", both)).state, "unchanged");
});

const rest = Array.from({ length: 6 }, (_, index) => "第" + (index + 1) + "段原文保持不变。").join("\n\n"), page = (...own) => "# 计划\n\n" + own.join("\n\n") + "\n\n" + rest + "\n";
const wording = [page("开头说明。", "我们下周一和客户讨论价格方案。"), page("开头说明。", "价格方案改到周三，由李雷和客户讨论。"), page("新的开头，换了写法。", "补充一段背景。", "改到周三，由李雷主持，先看数据。")];

function reworded() {
  const r = repo(), sync = text => { r.g("checkout", "-q", "bob"); r.put("Notes/other.md", text); r.commit("another page"); r.g("checkout", "-q", "main"); r.merge("bob"); };
  r.put("Notes/a.md", wording[0]); r.put("Notes/other.md", "x\n"); r.commit("base"); r.g("branch", "bob");
  const comment = thread("Notes/a.md", wording[0], "价格方案", { at: r.now(), blob: r.blob("Notes/a.md") });
  r.put("Notes/third.md", "x\n"); r.commit("a third page"); sync("one\n");
  r.put("Notes/a.md", wording[1]); r.commit("first rewording"); sync("two\n");
  r.put("Notes/a.md", wording[2]); r.commit("second rewording");
  return { r, comment };
}

test("a page renamed after sync merges keeps the versions of its earlier name, and its comment stays where it was", async () => {
  const { r, comment } = reworded(), before = await followed(r.source, comment, "Notes/a.md", wording[2]);
  r.g("mv", "Notes/a.md", "Notes/plan.md"); r.commit("renamed");
  const { versions } = await r.source.versions("Notes/plan.md", probe(comment)), after = await followed(r.source, comment, "Notes/plan.md", wording[2]);
  assert.deepEqual(wording.slice(1).map(text => versions.some(version => version.text === text)), [true, true]);
  assert.equal(before.state, "followed");
  assert.deepEqual([after.state, after.rule, after.from, after.to], [before.state, before.rule, before.from, before.to]);
});

test("a page renamed twice on one device while another edits it under its first name keeps every edit through merges in both directions", async () => {
  const r = repo(), dated = text => text.replace("乙：待定", "乙：周五"), base = "# 计划\n\n甲：待定\n\n乙：待定\n\n" + filler + "\n", first = base.replace("第1段", "第一段"), second = first.replace("第9段", "第九段");
  r.put("Notes/a.md", base); r.commit("base");
  const comment = thread("Notes/a.md", base, "待定", { at: r.now(), blob: r.blob("Notes/a.md"), from: base.lastIndexOf("待定") });
  r.g("branch", "bob");
  r.put("Notes/a.md", first); r.commit("alice edits under the first name");
  r.g("checkout", "-q", "bob"); r.g("mv", "Notes/a.md", "Notes/b.md"); r.commit("bob renames"); r.merge("main");
  r.put("Notes/b.md", dated(first)); r.commit("bob sets the date");
  r.g("checkout", "-q", "main"); r.put("Notes/a.md", second); r.commit("alice edits again"); r.merge("bob");
  r.g("mv", "Notes/b.md", "Notes/c.md"); r.commit("renamed again");
  const { versions } = await r.source.versions("Notes/c.md", probe(comment)), now = dated(second), answer = await followed(r.source, comment, "Notes/c.md", now);
  assert.deepEqual([first, second].map(text => versions.some(version => version.text === text)), [true, true]);
  assert.equal(now.slice(answer.from, answer.to), "周五");
});

test("a comment followed up to a commit stays on its words when a merge makes that commit stand for another page's text", async () => {
  const r = repo(), store = new Map(), passage = "这一段说的是音乐。", one = "Notes/One.md", three = "Notes/Three.md", away = "Archive/One.md";
  const other = "# 一\n\n发布日的安排。\n\n预算的安排。\n", page = "# 三\n\n" + passage + "\n\n这一段说的是灯光。\n", edited = page + "\n同事加的一行。\n", last = edited + "\n合并后的一行。\n";
  r.put(one, other); r.put(three, page); const base = r.commit("both pages");
  const comment = thread(three, page, passage, { at: r.now(), blob: r.blob(three) }), place = text => ["unchanged", text.indexOf(passage), text.indexOf(passage) + passage.length];
  const stands = async (file, text, kept) => { const answer = await followed(r.source, comment, file, text, kept); assert.deepEqual([answer.state, answer.from, answer.to], place(text)); };
  fs.mkdirSync(path.join(r.root, "Archive")); r.g("mv", one, away); r.commit("one page archived");
  r.g("checkout", "-q", "-b", "alice"); r.g("mv", three, one); r.commit("its name goes to the commented page");
  r.g("checkout", "-q", "main");
  await stands(three, page, store);
  fs.mkdirSync(path.join(r.root, "Notes"), { recursive: true }); r.g("mv", away, one); r.put(three, edited); r.commit("the page put back, the commented one edited");
  assert.equal(store.get("orbit-comments-anchor-follow").items.t1.version, base);
  r.g("checkout", "-q", "alice"); assert.throws(() => r.merge("main"));
  r.put(one, edited); r.put("Notes/One 2.md", other); fs.rmSync(path.join(r.root, three), { force: true }); r.commit("sync");
  assert.equal((await r.source.versions(one, probe(comment), { base, after: base })).start?.text, other);
  await stands(one, edited, store);
  r.put(one, last); r.commit("a later edit");
  await stands(one, last, store);
  await stands(one, last);
});

test("a page that is moved away in the commit that starts a new page under its name keeps its history, and the new page has its own", async () => {
  const r = repo(), day = date => "# 今日 " + date + "\n\n- 待办：待定\n- 进展：无\n\n" + filler + "\n", filled = day("12-20").replace("待定", "写报告");
  r.put("Today.md", day("12-20")); r.commit("day one");
  const comment = thread("Today.md", day("12-20"), "待定", { at: r.now(), blob: r.blob("Today.md") });
  r.put("Today.md", filled); r.commit("filled in");
  r.g("mv", "Today.md", "12-20.md"); r.put("Today.md", day("12-21")); r.commit("archived, and a new day");
  const old = await followed(r.source, comment, "12-20.md", filled);
  assert.deepEqual([old.state, filled.slice(old.from, old.to)], ["followed", "写报告"]);
  const fresh = thread("Today.md", day("12-21"), "待定", { at: r.now(), blob: r.blob("Today.md") }), next = day("12-21").replace("待定", "开会");
  r.put("Today.md", next); r.commit("filled in too");
  const anew = await followed(r.source, fresh, "Today.md", next);
  assert.equal(next.slice(anew.from, anew.to), "开会");
});

for (const later of ["alice", "bob"]) for (const into of ["alice", "bob"]) test("of two pages that came to one name on two devices, the one that keeps the name keeps its comment and its history when the other is put aside (" + later + " last, merged by " + into + ")", async () => {
  const r = repo(), passage = "这一段说的是音乐。", one = "Notes/One.md", three = "Notes/Three.md", away = "Archive/One.md", aside = "Notes/One (conflict bob).md";
  const other = "# 一\n\n发布日的安排。\n\n预算的安排。\n", page = "# 三\n\n" + passage + "\n\n这一段说的是灯光。\n", edited = page + "\n同事加的一行。\n";
  r.put(one, other); r.put(three, page); r.commit("both pages");
  const comment = thread(three, page, passage, { at: r.now(), blob: r.blob(three) }), about = thread(one, other, "发布日的安排。", { at: r.now(), blob: r.blob(one) });
  fs.mkdirSync(path.join(r.root, "Archive")); r.g("mv", one, away); r.commit("one page archived"); r.g("branch", "alice"); r.g("branch", "bob");
  const lines = {
    alice() { r.g("mv", three, one); r.commit("its name goes to the commented page"); },
    bob() { fs.mkdirSync(path.join(r.root, "Notes"), { recursive: true }); r.g("mv", away, one); r.put(three, edited); r.commit("the page put back, the commented one edited"); r.g("mv", one, aside); r.commit("the page put aside"); },
  };
  for (const name of [later === "alice" ? "bob" : "alice", later]) { r.g("checkout", "-q", name); lines[name](); }
  r.g("checkout", "-q", into); try { r.merge(into === "alice" ? "bob" : "alice"); } catch {}
  fs.rmSync(path.join(r.root, three), { force: true }); r.put(one, edited); r.put(aside, other); r.commit("sync");
  const stays = await followed(r.source, comment, one, edited), went = await followed(r.source, about, aside, other);
  assert.deepEqual([stays.state, edited.slice(stays.from, stays.to)], ["unchanged", passage]);
  assert.deepEqual([went.state, other.slice(went.from, went.to)], ["unchanged", "发布日的安排。"]);
  assert.ok((await r.source.versions(one, probe(comment))).versions.every(({ text }) => text !== null && text !== other));
});
