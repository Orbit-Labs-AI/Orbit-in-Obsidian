"use strict";
// Commit-time edit rules (Orbit Collab 0.1.0-dev.6). Safety code: a wrong refusal must never lose or hide a member's
// text, and a wrong exemption publishes what the rules refuse. The guard's rules run on the bytes the suite's real
// writers produce (Decisions' block writer, the review service's rewrite, Identity's canonical property writer); the
// engine runs against scratch Git repositories (a bare remote and two clones) in the system temp folder.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, execFile } = require("node:child_process");

const SRC = path.resolve(__dirname, "../..");
const guard = require("../src/access-guard");
const access = require("../../orbit-collab-core/access");
const props = require("../../orbit-collab-core/properties");
const { withBanner, bannerLine } = require("../../orbit-collab-core/review-state");
const { placeBlock } = require("../../orbit-decisions/src/placement");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { SyncEngine } = require("../src/engine");
const { createGit } = require("../src/git");
const blocks = loadLocal(path.join(SRC, "orbit-decisions/src/blocks.js"), { TFile: class {}, setIcon() {}, Notice: class {}, Modal: class {}, Menu: class {} });

const ID = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b";
const NOTE = "---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n## 背景\n\n正文第一段。\n\n- 第一条\n";
const judge = (before, after, actor = "bob", follows = null) => guard.judgeChange({ before, after, actor, follows });
// Orbit Decisions' insertBlock through a minimal editor over a string (the API it uses: getLine, lineCount, getRange,
// replaceRange, setCursor, focus).
function insertWithEditor(text, line, ch) {
  let value = text;
  const offset = pos => value.split("\n").slice(0, pos.line).reduce((sum, item) => sum + item.length + 1, 0) + pos.ch;
  const editor = { getLine: n => value.split("\n")[n] ?? "", lineCount: () => value.split("\n").length, getRange: (a, b) => value.slice(offset(a), offset(b)),
    replaceRange: (insert, a, b) => { value = value.slice(0, offset(a)) + insert + value.slice(offset(b ?? a)); }, setCursor() {}, focus() {} };
  blocks.insertBlock({ assertCurrent() {}, editor, from: { line, ch }, to: { line, ch }, replace: false }, ID);
  return value;
}

test("guard: the suite's own writes into a note are exempt, recognized by their bytes", () => {
  // A vote's block: Decisions' agent placement (with and without its @ line) and the editor command.
  const block = blocks.decisionBlock(ID);
  assert.equal(block, "```orbit-decision\n{\"id\":\"3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b\"}\n```");
  for (const after of [placeBlock(NOTE, {}, { block }).text, placeBlock(NOTE, { heading: "背景" }, { block, mention: "@maint @bob" }).text,
    placeBlock(NOTE, { line: 9 }, { block, mention: "@所有人" }).text, insertWithEditor(NOTE, 9, 6), insertWithEditor(NOTE, 10, 0)]) {
    assert.deepEqual(judge(NOTE, after), { exempt: true, mixed: false, kinds: ["decision"] }, after);
  }
  // The vote's Undo takes the block out again.
  assert.equal(judge(placeBlock(NOTE, {}, { block }).text, NOTE).exempt, true);
  // Identity's contribution (Author gains the member, `updated` is today), also on a note without front matter, and
  // taken back again; Notify's 再次发送提及 raises orbit_notify_round.
  assert.equal(judge(NOTE, props.plan(NOTE, { patch: { Author: ["maint", "bob"], updated: "2026-11-11" } }).text).exempt, true);
  const bare = "正文。\n";
  assert.equal(judge(bare, props.plan(bare, { patch: { Author: ["bob"], updated: "2026-11-11" } }).text).exempt, true);
  assert.equal(judge(props.plan(NOTE, { patch: { Author: ["maint", "bob"] } }).text, NOTE).exempt, true);
  assert.equal(judge(NOTE, props.plan(NOTE, { patch: { orbit_notify_round: 2 } }).text).exempt, true);
  // A review step on an agent page, by one of its reviewers: the review keys, `status` and the banner, as review.js
  // writes them (properties.plan, then withBanner), also when the banner was missing.
  const page = "---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor: []\nAgent:\n  - e2e:synthetic\norigin: agent\nstatus: review\norbit_reviewers:\n  - bob\n---\n\n> [!danger] Agent 撰写 · 待 bob 审阅\n\n## 结论\n\n合成。\n";
  const step = (text, patch, state) => withBanner(props.plan(text, { patch }).text, bannerLine(state, ["bob"], "bob"));
  assert.deepEqual(judge(page, step(page, { orbit_review: "approved", orbit_review_decision: ID, status: undefined }, "approved")), { exempt: true, mixed: false, kinds: ["review"] });
  const plain = page.replace("> [!danger] Agent 撰写 · 待 bob 审阅\n\n", "");
  assert.equal(judge(plain, step(plain, { orbit_review: "changes-requested" }, "changes-requested")).exempt, true);
  // In the Agent section the canonical writer also drops the empty Author list.
  const agentSection = withBanner(props.plan(page, { section: "agent", patch: { orbit_review: "approved", status: undefined } }).text, bannerLine("approved", ["bob"], "bob"));
  assert.doesNotMatch(agentSection, /^Author:/m);
  assert.equal(judge(page, agentSection).exempt, true);
  // Line endings and the byte-order mark are not content.
  assert.equal(judge(NOTE, `﻿${NOTE.replace(/\n/g, "\r\n")}`).exempt, true);
});

test("guard: every other difference is refused, and a change with an exempt part is held whole", () => {
  const block = blocks.decisionBlock(ID);
  assert.equal(judge(NOTE, `${NOTE}bob 的补充\n`).exempt, false);
  // An exempt part and a refused part: held as a whole, and `mixed` says so.
  assert.deepEqual(judge(NOTE, `${placeBlock(NOTE, {}, { block }).text}另一行\n`), { exempt: false, mixed: true, kinds: ["decision"] });
  assert.deepEqual(judge(NOTE, props.plan(`${NOTE}改了一行\n`, { patch: { updated: "2026-11-11" } }).text).mixed, true);
  // A list turned into a vote removes the list: refused. A block whose JSON is not Decisions' own: refused.
  assert.equal(judge(NOTE, NOTE.replace("- 第一条\n", `${block}\n`)).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n\`\`\`orbit-decision\n{"id": "${ID}"}\n\`\`\`\n`).exempt, false);
  // Front matter: a key the suite does not write for the member's own action, someone else added to Author, the
  // member added to the note's editors (a document cannot be used to grant oneself the right).
  for (const patch of [{ tags: ["x"] }, { Author: ["maint", "alice"] }, { orbit_editors: ["bob"] }, { orbit_owner: "bob" }, { updated: undefined }]) {
    assert.equal(judge(NOTE, props.plan(NOTE, { patch }).text).exempt, false, JSON.stringify(patch));
  }
  // No way to grant oneself the right through the note's own policy: without Author a legacy orbit_author owns the note.
  const legacy = "---\nAuthor: []\norbit_author: bob\n---\n\n正文\n";
  assert.equal(judge(legacy, "---\norbit_author: bob\n---\n\n正文\n").exempt, false);
  // Without a known account nothing that names the actor is exempt.
  assert.equal(judge(NOTE, props.plan(NOTE, { patch: { Author: ["maint", "bob"] } }).text, "").exempt, false);
  // Review fields from someone who neither reviews nor wrote the page, or on a page that is not under review.
  const page = "---\norigin: agent\nstatus: review\norbit_reviewers:\n  - bob\n---\n\n> [!danger] Agent 撰写 · 待 bob 审阅\n\n正文\n";
  const approved = withBanner(props.plan(page, { patch: { orbit_review: "approved", status: undefined } }).text, bannerLine("approved", ["bob"], "carol"));
  assert.equal(judge(page, approved, "carol").exempt, false);
  assert.equal(judge(NOTE, props.plan(NOTE, { patch: { orbit_review: "approved" } }).text).exempt, false);
  // A banner that is not the first line of the body, and binary or invalid text.
  assert.equal(judge(page, page.replace("正文\n", "正文\n\n> [!danger] Agent 撰写 · bob 已审阅通过\n"), "bob").exempt, false);
  assert.equal(judge(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2])).exempt, false);
  assert.equal(judge(Buffer.from([0xff, 0xfe, 0x41]), Buffer.from([0xff, 0xfe, 0x42])).exempt, false);
});

test("guard: a link update is exempt only when it follows a rename the member may make", () => {
  const follows = guard.renameIndex([{ from: "市场与增长/可改名的笔记.md", to: "市场与增长/改名后的笔记.md" }]);
  const before = "---\nadded: 2026-11-01\nrelated: \"[[可改名的笔记]]\"\n---\n\n见 [[可改名的笔记]] 和 [说明](../../市场与增长/可改名的笔记.md)。\n\n![[可改名的笔记#背景|旧标题]]\n";
  const after = "---\nadded: 2026-11-01\nrelated: \"[[改名后的笔记]]\"\n---\n\n见 [[改名后的笔记]] 和 [说明](改名后的笔记.md)。\n\n![[改名后的笔记#背景|旧标题]]\n";
  assert.deepEqual(judge(before, after, "bob", follows), { exempt: true, mixed: false, kinds: ["links"] });
  // The same bytes without that rename: a member pointing links elsewhere.
  assert.equal(judge(before, after, "bob", guard.renameIndex([])).exempt, false);
  assert.equal(judge(before, before.replace("见 [[可改名的笔记]]", "见 [[别的笔记]]"), "bob", follows).exempt, false);
  // A display text that was the old name follows the rename; another text, heading or title must stay.
  assert.equal(judge("[可改名的笔记](可改名的笔记.md)\n", "[改名后的笔记](改名后的笔记.md)\n", "bob", follows).exempt, true);
  assert.equal(judge("[说明](可改名的笔记.md)\n", "[新说明](改名后的笔记.md)\n", "bob", follows).exempt, false);
  assert.equal(judge("[[可改名的笔记#背景]]\n", "[[改名后的笔记#结论]]\n", "bob", follows).exempt, false);
  // A link update and a text edit on one line: held whole.
  assert.deepEqual(judge("见 [[可改名的笔记]]\n其他\n", "看 [[改名后的笔记]]\n其他\n", "bob", follows).exempt, false);
  assert.deepEqual(judge("[[可改名的笔记]]\n其他\n", "[[改名后的笔记]]\n其他改了\n", "bob", follows), { exempt: false, mixed: true, kinds: ["links"] });
  // Encoded Markdown targets and Canvas file nodes.
  assert.equal(judge("[a](My%20Note.md)\n", "[a](Your%20Note.md)\n", "bob", guard.renameIndex([{ from: "x/My Note.md", to: "x/Your Note.md" }])).exempt, true);
  const canvas = '{\n\t"nodes":[\n\t\t{"id":"1","type":"file","file":"a/可改名的笔记.md","x":0}\n\t]\n}';
  assert.equal(judge(canvas, canvas.replace("可改名的笔记", "改名后的笔记"), "bob", guard.renameIndex([{ from: "a/可改名的笔记.md", to: "a/改名后的笔记.md" }])).exempt, true);
});

test("guard and rules: managed paths, the committed note's policy, and restricted folders", () => {
  assert.deepEqual(["Collaboration/log/events/x.json", "Agent/collaboration/x.json", "团队/成员/鲍勃 (@bob)/任务与待办.md", "团队/鲍勃 (@bob)/个人看板.md",
    "团队/鲍勃 (@bob)/已完成任务 2026 Q4.md", "Attachments/清单.json", "产品/a.md", "Attachments/清单副本.json"].map(guard.managedPath),
  ["store", "store", "board", "board", "board", "index", "", ""]);
  assert.deepEqual(guard.notePolicy("---\norbit_owner: maint\norbit_editors: [bob]\norbit_permission: participants\n---\nx"), { owner: "maint", permission: "participants", editors: ["bob"], assignees: [] });
  assert.equal(guard.notePolicy("no front matter"), null);
  const { rules } = access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "产品/": { owners: ["maint"], editors: [] }, "产品/公开/": { owners: [], editors: ["*"] }, "市场/": { owners: ["maint"] } } }));
  assert.equal(access.restricts(rules, "产品/a.md"), true);
  assert.equal(access.restricts(rules, "产品/公开/a.md"), false);
  assert.equal(access.restricts(rules, "市场/a.md"), false, "owners without editors: every member may edit");
  assert.equal(access.restricts(rules, "其他/a.md"), false);
});

// ---- The engine against scratch repositories ----

function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-access-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, "");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const remote = path.join(root, "remote.git");
  git(root, "init", "-q", "--bare", "-b", "collab", remote);
  const clone = login => {
    const dir = path.join(root, login);
    git(root, "clone", "-q", remote, dir);
    git(dir, "config", "user.name", login); git(dir, "config", "user.email", `${login}@users.noreply.github.com`); git(dir, "config", "commit.gpgsign", "false");
    return dir;
  };
  const maint = clone("maint");
  git(maint, "checkout", "-q", "-b", "collab");
  const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  write(maint, "产品/规则/说明.md", "## 一\n\n第一段原文。\n\n## 二\n\n第二段原文。\n\n## 三\n\n第三段原文。\n");
  write(maint, "产品/规则/投票页.md", NOTE);
  write(maint, "产品/规则/丢弃页.md", "原文。\n");
  write(maint, "公开/随手记.md", "公开的笔记。\n");
  write(maint, "公开/可移动.md", "要移动的笔记。\n");
  git(maint, "add", "-A"); git(maint, "commit", "-q", "-m", "seed"); git(maint, "push", "-q", "-u", "origin", "collab");
  const bob = clone("bob");
  const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), "utf8"); } catch { return null; } };
  const remoteText = rel => { try { return git(remote, "show", `collab:${rel}`); } catch { return null; } };
  return { root, env, git, remote, maint, bob, write, read, remoteText, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const RULES = { "产品/规则/": { owners: ["maint"], editors: [] } };
function engine(env, dir, hooks = {}) {
  const git = createGit({ execFile, cwd: dir, binary: "git", env });
  return new SyncEngine({ git, fs: fs.promises, root: dir, hooks, settings: { fetchMs: 1000 } });
}
const rulesOf = (rules, actor = "bob") => () => ({ rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules })).rules, admins: ["maint"], actor, key: JSON.stringify([rules, actor]) });

test("engine: a refused edit stays in place and unpublished; exempt writes, a grant and enforce off publish", async () => {
  const s = scratch();
  try {
    let hook = rulesOf(RULES);
    const notices = [];
    const bob = engine(s.env, s.bob, { access: () => hook(), onAccessHeld: report => notices.push(report) });
    const edited = s.read(s.bob, "产品/规则/说明.md").replace("第二段原文。", "第二段原文。bob 的补充。");
    s.write(s.bob, "产品/规则/说明.md", edited);
    // An exempt change in another ruled note goes out in the same cycle.
    s.write(s.bob, "产品/规则/投票页.md", placeBlock(NOTE, {}, { block: blocks.decisionBlock(ID) }).text);
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), edited, "the member's text stays exactly as written");
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /bob 的补充/, "never pushed");
    assert.match(s.git(s.bob, "status", "--porcelain", "--", "产品/规则/说明.md"), /^ M /, "still modified in the working tree");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/kept")), false, "nothing kept aside or restored");
    assert.match(s.remoteText("产品/规则/投票页.md"), /orbit-decision/, "the vote's block was published");
    const held = bob.status().heldAccess;
    assert.equal(held.length, 1);
    assert.deepEqual({ path: held[0].path, action: held[0].action, owners: held[0].owners, reason: held[0].reason }, { path: "产品/规则/说明.md", action: "edit", owners: ["maint"], reason: "rules" });
    assert.equal(typeof held[0].since, "number");
    assert.equal(notices.length, 1, "one notice for the batch");
    // The next cycle reuses the verdict and stays quiet.
    await bob.cycle("manual");
    assert.equal(notices.length, 1);
    // A grant (bob becomes an editor) publishes the held change by itself.
    hook = rulesOf({ "产品/规则/": { owners: ["maint"], editors: ["bob"] } });
    await bob.cycle("manual");
    assert.match(s.remoteText("产品/规则/说明.md"), /bob 的补充/);
    assert.deepEqual(bob.status().heldAccess, []);
    // Enforce off (no rules for the commit) publishes too.
    hook = rulesOf(RULES);
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。bob 又改了。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 1);
    hook = () => null;
    await bob.cycle("manual");
    assert.match(s.remoteText("产品/规则/丢弃页.md"), /bob 又改了/);
    assert.deepEqual(bob.status().heldAccess, []);
    // Without a known account a change waits only where the rules keep members out.
    hook = rulesOf({ ...RULES, "公开/": { owners: ["maint"], editors: ["*"] } }, "");
    s.write(s.bob, "产品/规则/丢弃页.md", "账号未知时的修改。\n");
    s.write(s.bob, "公开/随手记.md", "公开的笔记，账号未知时也同步。\n");
    await bob.cycle("manual");
    assert.match(s.remoteText("公开/随手记.md"), /账号未知时也同步/);
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.reason]), [["产品/规则/丢弃页.md", "account"]]);
    assert.doesNotMatch(s.remoteText("产品/规则/丢弃页.md"), /账号未知/);
  } finally { s.cleanup(); }
});

test("engine: a pull merges into a held file without writing over it, and conflicts follow the merge rules", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    const maint = engine(s.env, s.maint, {});
    const mine = s.read(s.bob, "产品/规则/说明.md").replace("第一段原文。", "第一段原文。bob 的补充。");
    s.write(s.bob, "产品/规则/说明.md", mine);
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 1);
    s.write(s.maint, "产品/规则/说明.md", s.read(s.maint, "产品/规则/说明.md").replace("第三段原文。", "第三段原文。maint 的修改。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    const merged = s.read(s.bob, "产品/规则/说明.md");
    assert.match(merged, /bob 的补充/, "the member's text stays");
    assert.match(merged, /maint 的修改/, "the pulled change is merged in");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "the pull went through");
    assert.equal(s.git(s.bob, "diff", "--cached", "--name-only").trim(), "", "the index is HEAD again");
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /bob 的补充/, "still never pushed");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false, "the merge finished");
    // Both change the same words: the member's text stays and a conflict record keeps the other version.
    s.write(s.bob, "产品/规则/说明.md", s.read(s.bob, "产品/规则/说明.md").replace("第二段原文。", "第二段由 bob 改写。"));
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", s.read(s.maint, "产品/规则/说明.md").replace("第二段原文。", "第二段由 maint 改写。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    const settled = s.read(s.bob, "产品/规则/说明.md");
    assert.match(settled, /第二段由 bob 改写/, "ours stays where both changed the same words");
    assert.match(settled, /bob 的补充/);
    const records = s.git(s.bob, "status", "--porcelain", "--untracked-files=all").split("\n").filter(line => /collaboration\/(?:state\/)?conflicts\/.+\.json$/i.test(line));
    assert.equal(records.length, 1, "a conflict record keeps maint's version");
    const record = JSON.parse(fs.readFileSync(path.join(s.bob, records[0].slice(3)), "utf8"));
    assert.equal(record.path, "产品/规则/说明.md");
    assert.match(record.theirs, /maint/);
    // A merge that a save raced waits in held-merges.json, and the file is never committed meanwhile, whatever the rules.
    const base = s.git(s.bob, "rev-parse", "HEAD:产品/规则/丢弃页.md").trim();
    fs.mkdirSync(path.join(s.bob, ".git/orbit-sync"), { recursive: true });
    fs.writeFileSync(path.join(s.bob, ".git/orbit-sync/held-merges.json"), JSON.stringify({ schema: 1, paths: { "产品/规则/丢弃页.md": { base, at: Date.now() } } }));
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。等待合并时的修改。\n");
    const later = engine(s.env, s.bob, { access: () => null });
    await later.cycle("manual");
    assert.match(s.remoteText("产品/规则/丢弃页.md"), /等待合并时的修改/, "merged at the next commit, then published (no rules)");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false);
  } finally { s.cleanup(); }
});

test("engine: both ends of a move are held, and discarding keeps the member's version first", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    // A move into the ruled folder: the source's deletion must not go out either.
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "产品/规则/可移动.md"));
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/可移动.md"), "要移动的笔记。\n", "the team keeps the source");
    assert.equal(s.remoteText("产品/规则/可移动.md"), null);
    const [move] = bob.status().heldAccess;
    assert.deepEqual([move.action, move.from, move.path], ["move", "公开/可移动.md", "产品/规则/可移动.md"]);
    // Obsidian's rename event pairs a move whose content changed too.
    bob.noteRenames([["公开/随手记.md", "产品/规则/随手记 改名.md"]]);
    fs.renameSync(path.join(s.bob, "公开/随手记.md"), path.join(s.bob, "产品/规则/随手记 改名.md"));
    s.write(s.bob, "产品/规则/随手记 改名.md", "改过名也改过内容。\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/随手记.md"), "公开的笔记。\n");
    assert.equal(bob.status().heldAccess.filter(item => item.action === "move").length, 2);
    // A held deletion restores nothing by itself; 恢复文件 brings the file back.
    fs.rmSync(path.join(s.bob, "产品/规则/投票页.md"));
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/投票页.md"), null, "stays deleted locally");
    assert.equal(s.remoteText("产品/规则/投票页.md"), NOTE, "and not deleted for the team");
    await bob.discardHeld("产品/规则/投票页.md");
    assert.equal(s.read(s.bob, "产品/规则/投票页.md"), NOTE);
    // 放弃我的修改 on an edit and on a move: the member's version is kept in .git/orbit-sync/kept/ first.
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。bob 想放弃的修改。\n");
    await bob.cycle("manual");
    const result = await bob.discardHeld("产品/规则/丢弃页.md");
    assert.equal(s.read(s.bob, "产品/规则/丢弃页.md"), "原文。\n", "the team's text is back");
    assert.equal(fs.readFileSync(path.join(s.bob, result.kept.replace(/^\.git\//, ".git/"), "产品/规则/丢弃页.md"), "utf8"), "原文。bob 想放弃的修改。\n");
    await bob.discardHeld("产品/规则/可移动.md");
    assert.equal(s.read(s.bob, "公开/可移动.md"), "要移动的笔记。\n");
    assert.equal(s.read(s.bob, "产品/规则/可移动.md"), null);
    await assert.rejects(bob.discardHeld("公开/没有这个.md"), /not held/);
  } finally { s.cleanup(); }
});

test("engine: a maintainer's device lists pulled commits that crossed the rules and reverts nothing", async () => {
  const s = scratch();
  try {
    const audit = () => ({ rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: RULES })).rules, admins: ["maint"], key: "k" });
    const maint = engine(s.env, s.maint, { accessAudit: audit, members: () => [] });
    // An older build on bob's device (or Git by hand): a ruled edit, an exempt vote block and an unruled edit.
    s.write(s.bob, "产品/规则/说明.md", "旧版本推送的修改。\n");
    s.write(s.bob, "产品/规则/投票页.md", placeBlock(NOTE, {}, { block: blocks.decisionBlock(ID) }).text);
    s.write(s.bob, "公开/随手记.md", "公开的修改。\n");
    s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "old build"); s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    const crossed = maint.status().crossed;
    assert.deepEqual(crossed.map(item => [item.path, item.author, item.action]), [["产品/规则/说明.md", "bob", "edit"]]);
    assert.equal(s.read(s.maint, "产品/规则/说明.md"), "旧版本推送的修改。\n", "nothing is reverted");
    maint.clearCrossed();
    assert.deepEqual(maint.status().crossed, []);
  } finally { s.cleanup(); }
});

test("engine: a fetch or push that fails because the network is down is recorded at info, other failures at error", () => {
  const calls = [];
  const log = { info: (event, data, options) => calls.push(["info", event, data, options]), error: (event, error, data) => calls.push(["error", event, error, data]), warn() {} };
  const sync = new SyncEngine({ git: {}, fs: fs.promises, root: os.tmpdir(), settings: { log } });
  const failure = message => Object.assign(new Error(message), { stderr: message, code: 128, args: ["fetch"] });
  sync.record("sync.error", { kind: "offline", phase: "fetch", args: "fetch" }, failure("fatal: unable to access 'https://example.invalid/x.git/': SSL connection timeout"));
  sync.record("sync.error", { kind: "auth", phase: "fetch", args: "fetch" }, failure("fatal: Authentication failed"));
  assert.deepEqual(calls.map(call => call[0]), ["info", "error"]);
  assert.equal(calls[0][2].kind, "offline");
  assert.equal(calls[0][2].error.name, "Error");
  assert.deepEqual(calls[0][3], { keep: true });
});
