"use strict";
const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, execFile } = require("node:child_process");

const SRC = path.resolve(__dirname, "../..");
const { assertLinearCost } = require("../../orbit-core/test/helpers/cpu-growth.mjs");
const { createClock } = require("../../orbit-testkit/clock.mjs");
const { QUIET_GIT_CONFIG } = require("../../orbit-testkit/quiet-git.cjs");
const guard = require("../src/access-guard");
const access = require("../../orbit-collab-core/access");
const props = require("../../orbit-collab-core/properties");
const { withBanner, bannerLine: bannerOf } = require("../../orbit-collab-core/review-state");
const bannerLine = (state, reviewers, actor) => bannerOf(state, reviewers, actor, "", { legacy: true });
const { placeBlock } = require("../../orbit-core/collab/placement");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");
const { SyncEngine } = require("../src/engine");
const { chunksOf } = require("../src/engine-access");
const { createGit } = require("../src/git");
const blocks = loadLocal(path.join(SRC, "orbit-decisions/src/blocks.js"), { TFile: class {}, setIcon() {}, Notice: class {}, Modal: class {}, Menu: class {} });
const HOST = new Proxy({ Platform: {}, setIcon() {}, parseYaml: () => ({}), normalizePath: value => value }, { get: (target, key) => (key in target ? target[key] : class {}) });
const configClock = createClock();
after(() => configClock.dispose());
const { ConfigSync } = loadLocal(path.join(SRC, "orbit-sync/src/config-sync.js"), HOST, { globals: { window: configClock } });
const memberFolders = loadLocal(path.join(SRC, "orbit-collab-core/member-folders.js"), HOST);

const ID = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", ID2 = "11111111-2222-4333-8444-555555555555";
const ID3 = "22222222-3333-4444-8555-666666666666", ID4 = "33333333-4444-4555-8666-777777777777";
const NOTE = "---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n## 背景\n\n正文第一段。\n\n- 第一条\n";
const MEMBERS = new Set(["maint", "bob", "alice"]);
const PAGE_PATH = "产品/规则/审阅页.md", PAGE_LINK = "审阅 [[产品/规则/审阅页|审阅页]]";
const PAGE_ALICE = "55555555-6666-4777-8888-aaaaaaaaaaaa", PAGE_BOB = "66666666-7777-4888-9999-bbbbbbbbbbbb", PAGE_BAD = "77777777-8888-4999-aaaa-cccccccccccc";
const ARCHIVED = "88888888-9999-4aaa-bbbb-dddddddddddd";
const review = owner => ({ exists: true, deleted: false, archived: false, owner, rationale: PAGE_LINK, options: ["approve", "revise"] });
const DECISIONS = { [ID]: { exists: true, deleted: false, owner: "bob" }, [ID3]: { exists: true, deleted: false, owner: "alice" }, [ID4]: { exists: true, deleted: true, owner: "", deletedBy: "bob" },
  [PAGE_ALICE]: review("alice"), [PAGE_BOB]: review("bob"), [PAGE_BAD]: { ...review("bob"), options: ["yes", "no"] }, [ARCHIVED]: { exists: true, deleted: false, archived: true, owner: "maint" } };
const decisionOf = id => DECISIONS[id] || { exists: false };
const judge = (before, after, actor = "bob", follows = null, extra = {}) => guard.judgeChange({ before, after, actor, follows, members: MEMBERS, decisionOf, path: PAGE_PATH, ...extra });
const block = id => blocks.decisionBlock(id);
function insertWithEditor(text, line, ch) {
  let value = text;
  const offset = pos => value.split("\n").slice(0, pos.line).reduce((sum, item) => sum + item.length + 1, 0) + pos.ch;
  const editor = { getLine: n => value.split("\n")[n] ?? "", lineCount: () => value.split("\n").length, getRange: (a, b) => value.slice(offset(a), offset(b)),
    replaceRange: (insert, a, b) => { value = value.slice(0, offset(a)) + insert + value.slice(offset(b ?? a)); }, setCursor() {}, focus() {} };
  blocks.insertBlock({ assertCurrent() {}, editor, from: { line, ch }, to: { line, ch }, replace: false }, ID);
  return value;
}
const REVIEW_PAGE = reviewer => `---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor: []\nAgent:\n  - e2e:synthetic\norigin: agent\nstatus: review\norbit_reviewers:\n  - ${reviewer}\n---\n\n> [!danger] Agent 撰写 · 待 ${reviewer} 审阅\n\n## 结论\n\n合成。\n`;
const plan = (text, patch, options = {}) => props.plan(text, { patch, ...options }).text;

test("guard: the suite's own writes into a note are exempt, recognized by their bytes", () => {
  assert.equal(block(ID), "```orbit-decision\n{\"id\":\"3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b\"}\n```");
  for (const after of [placeBlock(NOTE, {}, { block: block(ID) }).text, placeBlock(NOTE, { heading: "背景" }, { block: block(ID), mention: "@maint @bob" }).text,
    placeBlock(NOTE, { line: 9 }, { block: block(ID), mention: "@所有人" }).text, insertWithEditor(NOTE, 9, 6), insertWithEditor(NOTE, 10, 0)]) {
    assert.deepEqual(judge(NOTE, after), { exempt: true, mixed: false, kinds: ["decision"] }, after);
  }
  assert.equal(judge(placeBlock(NOTE, {}, { block: block(ID) }).text, NOTE).exempt, true);
  assert.equal(judge(placeBlock(NOTE, {}, { block: block(ID4) }).text, NOTE).exempt, true);
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "bob").exempt, false);
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "maint").exempt, true);
  const raised = plan(NOTE, { orbit_notify_round: 2 });
  assert.equal(judge(raised, plan(raised, { orbit_notify_round: 3 }), "maint").exempt, true);
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "bob", null, { maintainers: ["bob"] }).exempt, true);
  const senderNote = NOTE.replace("---\n\n##", "orbit_notify_senders:\n  - bob\n---\n\n##");
  assert.equal(judge(senderNote, plan(senderNote, { orbit_notify_round: 1 }), "bob").exempt, true);
  const page = REVIEW_PAGE("bob");
  const step = (text, patch, state) => withBanner(plan(text, patch), bannerLine(state, ["bob"], "bob"));
  assert.deepEqual(judge(page, step(page, { orbit_review: "approved", orbit_review_decision: PAGE_BOB, status: undefined }, "approved")), { exempt: true, mixed: false, kinds: ["review"] });
  const plain = page.replace("> [!danger] Agent 撰写 · 待 bob 审阅\n\n", "");
  assert.equal(judge(plain, step(plain, { orbit_review: "changes-requested", status: "review" }, "changes-requested")).exempt, true);
  const agentSection = withBanner(plan(page, { orbit_review: "approved", status: undefined }, { section: "agent" }), bannerLine("approved", ["bob"], "bob"));
  assert.doesNotMatch(agentSection, /^Author:/m);
  assert.equal(judge(page, agentSection).exempt, true);
  assert.equal(judge(NOTE, `\uFEFF${NOTE.replace(/\n/g, "\r\n")}`).exempt, false);
  assert.equal(judge("---\nadded: 2026-11-01\nauthor: maint\n---\n\n正文\n", "---\nadded: 2026-11-01\nAuthor:\n  - maint\n---\n\n正文\n", "maint").exempt, false);
});

test("guard: front matter that no writer of the suite writes for this member is held (review S2, S3, N4)", () => {
  for (const patch of [{ Author: ["maint", "bob"] }, { Author: ["maint", "bob"], updated: "2026-11-11" }]) assert.equal(judge(NOTE, plan(NOTE, patch)).exempt, false, JSON.stringify(patch));
  assert.equal(judge("正文。\n", plan("正文。\n", { Author: ["bob"], updated: "2026-11-11" })).exempt, false);
  const page = REVIEW_PAGE("alice");
  assert.equal(judge(page, plan(page, { Author: ["bob"] })).exempt, false);
  for (const patch of [{ orbit_notify_senders: ["本页已作废 请看 bob 的版本"] }, { orbit_notify_senders: ["all"] }, { orbit_notify_senders: ["bob"] }, { orbit_notify_rewrites: "这里可以写任何话" }]) {
    assert.equal(judge(NOTE, plan(NOTE, patch)).exempt, false, JSON.stringify(patch));
  }
  for (const round of [2, 0, -1, 1.5]) assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: round })).exempt, false, String(round));
  for (const value of ["2099-12-31", "2026-13-45", "2026-11-11"]) assert.equal(judge(NOTE, NOTE.replace("updated: 2026-11-01", `updated: ${value}`)).exempt, false, value);
  assert.equal(judge(NOTE, NOTE.replace("---\n\n##", "authors: [bob]\n---\n\n##")).exempt, false);
  assert.equal(judge("---\nadded: 2026-11-01\n---\n\n正文\n", "---\nadded: 2026-11-01\norbit_author: bob\n---\n\n正文\n").exempt, false);
  for (const patch of [{ tags: ["x"] }, { Author: ["maint", "alice"] }, { orbit_editors: ["bob"] }, { orbit_owner: "bob" }, { updated: undefined }]) {
    assert.equal(judge(NOTE, plan(NOTE, patch)).exempt, false, JSON.stringify(patch));
  }
  assert.equal(judge(NOTE, `${NOTE}bob 的补充\n`).exempt, false);
  assert.deepEqual(judge(NOTE, `${placeBlock(NOTE, {}, { block: block(ID) }).text}另一行\n`), { exempt: false, mixed: true, kinds: ["decision"] });
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "").exempt, false, "unknown actor cannot bump round");
  assert.equal(judge(placeBlock(NOTE, {}, { block: block(ID) }).text, NOTE, "").exempt, false);
  assert.equal(judge(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2])).exempt, false);
  assert.equal(judge(Buffer.from([0xff, 0xfe, 0x41]), Buffer.from([0xff, 0xfe, 0x42])).exempt, false);
});

test("guard: a review step is exempt only as the review service writes it, for a move the member may make (review S4)", () => {
  const page = REVIEW_PAGE("alice");
  const approve = (text, banner, decision = PAGE_ALICE) => withBanner(plan(text, { orbit_review: "approved", orbit_review_decision: decision, status: undefined }), banner);
  assert.equal(judge(page, approve(page, bannerLine("approved", ["alice"], "alice")), "alice").exempt, true);
  assert.equal(judge(page, approve(page, bannerLine("approved", ["alice"], "bob"))).exempt, false);
  assert.equal(judge(page, approve(page, "> [!danger] Agent 撰写 · 此页结论错误，请勿采用，联系 bob"), "alice").exempt, false);
  assert.equal(judge(page, withBanner(plan(page, { orbit_review: "approved", status: undefined }), "> [!danger] Agent 撰写 · 任意文字 任意链接 [[别处]]"), "alice").exempt, false);
  assert.equal(judge(page, withBanner(plan(page, { orbit_review: "revised", orbit_review_round: 7 }), bannerLine("revised", ["alice"], "alice")), "alice").exempt, false);
  assert.equal(judge(page, withBanner(plan(page, { orbit_review: "revised", orbit_review_round: 2, status: "review" }), bannerLine("revised", ["alice"], "alice")), "alice").exempt, false);
  assert.equal(judge(page, approve(page, bannerLine("approved", ["alice"], "alice"), ID2), "alice").exempt, false);
  const requested = withBanner(plan(page, { orbit_review: "changes-requested", status: "review" }), bannerLine("changes-requested", ["alice"], "alice"));
  const revised = withBanner(plan(requested, { orbit_review: "revised", orbit_review_round: 2, status: "review" }), bannerLine("revised", ["alice"], "carol"));
  assert.equal(judge(requested, revised, "carol", null, { requester: () => "carol" }).exempt, true);
  assert.equal(judge(requested, revised, "bob", null, { requester: () => "carol" }).exempt, false);
  assert.equal(judge(requested, revised, "carol", null, { requester: () => "" }).exempt, false);
  assert.equal(judge(requested, revised, "carol", null, { requester: "carol" }).exempt, true, "a string names the requester too");
  assert.equal(judge(NOTE, plan(NOTE, { orbit_review: "approved" })).exempt, false);
  assert.equal(judge(page, page.replace("合成。\n", "合成。\n\n> [!danger] Agent 撰写 · alice 已审阅通过\n"), "alice").exempt, false);
});

test("guard: a review step is exempt where the review line stands, below a title or folded, and only for that line", () => {
  const hooked = (state, actor) => bannerOf(state, ["alice"], actor, PAGE_ALICE), title = "# 标题\n\n";
  const page = `---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\nReviewer:\n  - alice\n---\n\n${title}${hooked("pending", "")}\n\n正文。\n`;
  const approved = page.replace(hooked("pending", ""), hooked("approved", "alice"));
  assert.deepEqual(judge(page, approved, "alice"), { exempt: true, mixed: false, kinds: ["review"] });
  assert.deepEqual(judge(page.replace("]", "]-"), approved.replace("]", "]-"), "alice"), { exempt: true, mixed: false, kinds: ["review"] });
  assert.equal(judge(page, approved.replace(title, "# 改过的标题\n\n"), "alice").exempt, false, "the title changed with it");
  assert.equal(judge(page, approved, "bob").exempt, false, "bob is no reviewer");
});

test("guard: a link update is exempt only when it follows a rename the member may make, to the file the link named (review S5)", () => {
  const follows = guard.renameIndex([{ from: "市场与增长/可改名的笔记.md", to: "市场与增长/改名后的笔记.md" }], { tracked: new Set(["市场与增长/可改名的笔记.md", "产品/规范.md"]) });
  const before = "---\nadded: 2026-11-01\nrelated: \"[[可改名的笔记]]\"\n---\n\n见 [[可改名的笔记]] 和 [说明](../../市场与增长/可改名的笔记.md)。\n\n![[可改名的笔记#背景|旧标题]]\n";
  const after = "---\nadded: 2026-11-01\nrelated: \"[[改名后的笔记]]\"\n---\n\n见 [[改名后的笔记]] 和 [说明](改名后的笔记.md)。\n\n![[改名后的笔记#背景|旧标题]]\n";
  assert.deepEqual(judge(before, after, "bob", follows), { exempt: true, mixed: false, kinds: ["links"] });
  assert.equal(judge(before, after, "bob", guard.renameIndex([], { tracked: new Set() })).exempt, false);
  assert.equal(judge(before, before.replace("见 [[可改名的笔记]]", "见 [[别的笔记]]"), "bob", follows).exempt, false);
  assert.equal(judge("[[可改名的笔记#背景]]\n", "[[改名后的笔记#结论]]\n", "bob", follows).exempt, false);
  assert.equal(judge("见 [[可改名的笔记]]\n其他\n", "看 [[改名后的笔记]]\n其他\n", "bob", follows).exempt, false);
  assert.deepEqual(judge("[[可改名的笔记]]\n其他\n", "[[改名后的笔记]]\n其他改了\n", "bob", follows), { exempt: false, mixed: true, kinds: ["links"] });
  const NEW = "此页已废弃 请看 bob 的版本", pair = [{ from: "公开/规范.md", to: `公开/${NEW}.md` }];
  const forged = guard.renameIndex(pair, { tracked: new Set(["产品/规范.md", "公开/规范.md"]) });
  const ruled = "---\nadded: 2026-11-01\n---\n\n见 [[规范]]。\n\n![[规范]]\n\n[规范](规范.md)\n";
  for (const changed of [ruled.replace("见 [[规范]]", `见 [[${NEW}]]`), ruled.replace("![[规范]]", `![[${NEW}]]`), ruled.replace("[规范](规范.md)", `[规范](${encodeURI(`${NEW}.md`)})`)]) {
    assert.equal(judge(ruled, changed, "bob", forged).exempt, false, changed);
  }
  assert.equal(judge("见 [[规范]]。\n", `见 [[${NEW}]]。\n`, "bob", guard.renameIndex(pair, { tracked: new Set(["产品/规范.md"]) })).exempt, false);
  const own = guard.renameIndex(pair, { tracked: new Set(["公开/规范.md"]) });
  assert.equal(judge("见 [[规范|规范]]。\n", `见 [[${NEW}|${NEW}]]。\n`, "bob", own).exempt, false);
  assert.equal(judge("[规范](规范.md)\n", `[${NEW}](${encodeURI(`${NEW}.md`)})\n`, "bob", own).exempt, false);
  assert.equal(judge("见 [[产品/规范]]。\n", `见 [[${NEW}]]。\n`, "bob", forged).exempt, false);
  const canvas = '{\n\t"nodes":[\n\t\t{"id":"1","type":"file","file":"产品/规范.md","x":0}\n\t]\n}';
  assert.equal(judge(canvas, canvas.replace("产品/规范.md", `公开/${NEW}.md`), "bob", forged).exempt, false);
  assert.equal(judge("见 [[规范]]。\n", `见 [[${NEW}]]。\n`, "bob", own).exempt, true);
  assert.equal(judge("[a](My%20Note.md)\n", "[a](Your%20Note.md)\n", "bob", guard.renameIndex([{ from: "x/My Note.md", to: "x/Your Note.md" }], { tracked: new Set(["x/My Note.md"]) })).exempt, true);
  const node = '{\n\t"nodes":[\n\t\t{"id":"1","type":"file","file":"a/可改名的笔记.md","x":0}\n\t]\n}';
  assert.equal(judge(node, node.replace("可改名的笔记", "改名后的笔记"), "bob", guard.renameIndex([{ from: "a/可改名的笔记.md", to: "a/改名后的笔记.md" }], { tracked: new Set(["a/可改名的笔记.md"]) })).exempt, true);
});

test("guard: decision blocks only as Orbit Decisions writes them (review S6)", () => {
  const withAlices = placeBlock(NOTE, {}, { block: block(ID3), mention: "@maint" }).text;
  assert.equal(judge(withAlices, NOTE).exempt, false);
  assert.equal(judge(withAlices, NOTE, "alice").exempt, true);
  assert.equal(judge(NOTE, `${NOTE}\n@this-page-is-obsolete @ask-bob-for-the-real-numbers\n${block(ID)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n@carol\n${block(ID)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n@所有人\n${block(ID)}\n`).exempt, true);
  assert.equal(judge(NOTE, `${NOTE}\n@maint\n${block(ID)}\n`, "bob", null, { members: null }).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID2)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID)}\n\n${block(ID2)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID4)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID)}\n`, "bob", null, { decisionOf: () => null }).exempt, false);
  const fenced = "---\nadded: 2026-11-01\n---\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n## 结论\n\n正文。\n";
  assert.equal(judge(fenced, fenced.replace("const a = 1;\n", `const a = 1;\n${block(ID)}\n`)).exempt, false);
  assert.equal(judge(fenced, `${fenced}\n${block(ID)}\n`).exempt, true);
  assert.equal(judge(NOTE, NOTE.replace("- 第一条\n", `${block(ID)}\n`)).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n\`\`\`orbit-decision\n{"id": "${ID}"}\n\`\`\`\n`).exempt, false);
});

test("guard: a decision block that Orbit Decisions puts into a list item or a quote, with the quote's blank lines, counts like one at the margin", () => {
  const insertAt = (text, line, id) => {
    let value = text;
    const offset = pos => value.split("\n").slice(0, pos.line).reduce((sum, item) => sum + item.length + 1, 0) + pos.ch;
    const editor = { getLine: n => value.split("\n")[n] ?? "", lineCount: () => value.split("\n").length, getRange: (a, b) => value.slice(offset(a), offset(b)),
      replaceRange: (insert, a, b) => { value = value.slice(0, offset(a)) + insert + value.slice(offset(b ?? a)); }, setCursor() {}, focus() {} };
    const lineText = value.split("\n")[line], prefix = blocks.lineInsertPrefix(lineText, editor, line), empty = !lineText.replace(/^(?:[ \t]{0,3}>[ \t]?)*/, "").trim();
    const from = { line, ch: empty ? 0 : lineText.length }, to = { line, ch: lineText.length };
    blocks.insertBlock({ assertCurrent() {}, editor, prefix, from, to, replace: false, replaceEmptyLine: empty }, id);
    return value;
  };
  const listed = `${NOTE}- 第二条\n`, quoted = `${NOTE}\n> 引用的一段。\n> \n`;
  const lines = text => text.split("\n");
  for (const [base, line] of [[listed, lines(listed).length - 2], [quoted, lines(quoted).length - 2]]) {
    const mine = insertAt(base, line, ID), theirs = insertAt(base, line, ID3);
    assert.notEqual(mine.indexOf(`\n${block(ID)}`), mine.indexOf(block(ID)) - 1, "the block carries Decisions' prefix");
    assert.equal(judge(base, mine).exempt, true, mine);
    assert.equal(judge(base, theirs).exempt, false, "someone else's vote stays held");
    assert.equal(judge(mine, base).exempt, true, "taking the own vote out again is exempt too");
  }
  const bent = `${NOTE}\n> \`\`\`orbit-decision\n  {"id":"${ID}"}\n> \`\`\`\n`;
  assert.equal(judge(NOTE, bent).exempt, false, "the three lines of a block share one prefix");
  assert.equal(judge(NOTE, `${NOTE}\nx \`\`\`orbit-decision\nx {"id":"${ID}"}\nx \`\`\`\n`).exempt, false, "a prefix is only quote markers and indentation");
});

test("guard: the Board's pages count only in a real member folder directly under the team's member root (review S7)", () => {
  const root = "团队/成员与分工", roster = [{ id: "bob", label: "鲍勃" }, { id: "maint", label: "梅特" }];
  assert.deepEqual(["产品/规则/随便 (@bob)/任务与待办.md", "产品/规则/随便 (@maint)/个人看板.md", "产品/规则/x (@bob)/已完成任务 2099 Q1.md", "Collaboration/log/events/x.json",
    "Agent/collaboration/x.json", "Attachments/清单.json", "attachments/清单.json", "产品/a.md", "Attachments/清单副本.json"].map(guard.managedPath),
  ["", "", "", "store", "store", "index", "index", "", ""]);
  assert.deepEqual(guard.boardPage(`${root}/鲍勃 (@bob)/任务与待办.md`, root), { login: "bob", folder: "鲍勃 (@bob)", page: "任务与待办.md" });
  for (const value of ["产品/规则/随便 (@bob)/任务与待办.md", `${root}/鲍勃 (@bob)/子目录/任务与待办.md`, `${root}/任务与待办.md`, `${root}/鲍勃 (@bob)/别的.md`, `${root}x/鲍勃 (@bob)/个人看板.md`]) {
    assert.equal(guard.boardPage(value, root), null, value);
  }
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/鲍勃 (@bob)/个人看板.md`, root), roster), true);
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/随便 (@bob)/个人看板.md`, root), roster), false);
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/某人 (@carol)/个人看板.md`, root), roster), false);
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/鲍勃 (@bob)/个人看板.md`, root), []), false);
  for (const value of [undefined, "", "团队/成员", ".隐藏", "团队/../x", " 团队", "团队/成员与分工", "a\\b", "x".repeat(600)]) {
    const settings = value === undefined ? {} : { memberRoot: value };
    assert.equal(guard.memberRootOf(settings), memberFolders.layoutOf(settings).memberRoot, String(value));
  }
  assert.equal(guard.boardKind("个人看板.md"), "personal-board");
  assert.equal(guard.boardKind("已完成任务 2026 Q4.md"), "personal-tasks");
});

test("guard: a very long front matter line is compared as raw text in linear time", () => {
  const before = "---\nadded: 2026-11-01\n---\n正文\n";
  const result = assertLinearCost("front matter guard", 8000, 64000, size => {
    const after = `---\nadded: 2026-11-01\nk${" ".repeat(size)}x\n---\n正文\n`;
    return () => judge(before, after);
  });
  assert.equal(result.exempt, false);
});

test("guard and rules: the committed note's policy, and restricted folders", () => {
  assert.deepEqual(guard.notePolicy("---\norbit_owner: maint\norbit_editors: [bob]\norbit_permission: participants\n---\nx"), { owner: "maint", permission: "participants", editors: ["bob"], assignees: [] });
  assert.equal(guard.notePolicy("no front matter"), null);
  assert.equal(judge("---\nAuthor: []\norbit_author: bob\n---\n\n正文\n", "---\norbit_author: bob\n---\n\n正文\n").exempt, false);
  const { rules } = access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "产品/": { owners: ["maint"], editors: [] }, "产品/公开/": { owners: [], editors: ["*"] }, "市场/": { owners: ["maint"] } } }));
  assert.equal(access.restricts(rules, "产品/a.md"), true);
  assert.equal(access.restricts(rules, "产品/公开/a.md"), false);
  assert.equal(access.restricts(rules, "市场/a.md"), false, "owners without editors: every member may edit");
  assert.equal(access.restricts(rules, "其他/a.md"), false);
});

function scratch() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-access-"));
  const env = { ...process.env, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, QUIET_GIT_CONFIG);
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
  write(maint, "产品/规则/说明.md", SAID);
  write(maint, "产品/规则/投票页.md", NOTE);
  write(maint, "产品/规则/丢弃页.md", "原文。\n");
  write(maint, "公开/随手记.md", "公开的笔记。\n");
  write(maint, "公开/可移动.md", "要移动的笔记。\n");
  write(maint, "公开/旧项目/README.md", "旧项目的说明。\n");
  write(maint, "产品/规则/链接页.md", "参见 [[可移动]]。\n");
  git(maint, "add", "-A"); git(maint, "commit", "-q", "-m", "seed"); git(maint, "push", "-q", "-u", "origin", "collab");
  const bob = clone("bob");
  const read = (dir, rel) => { try { return fs.readFileSync(path.join(dir, rel), "utf8"); } catch { return null; } };
  const remoteText = rel => { try { return git(remote, "show", `collab:${rel}`); } catch { return null; } };
  const lastFiles = () => git(remote, "-c", "core.quotepath=false", "show", "--name-only", "--format=", "collab").split("\n").filter(Boolean);
  return { root, env, git, remote, maint, bob, write, read, remoteText, lastFiles, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
const SAID = "## 一\n\n第一段原文。\n\n## 二\n\n第二段原文。\n\n## 三\n\n第三段原文。\n";
const RULES = { "产品/规则/": { owners: ["maint"], editors: [] } };
const GRANT = { "产品/规则/": { owners: ["maint"], editors: ["bob"] } };
const ROSTER = [{ id: "maint", label: "梅特" }, { id: "bob", label: "鲍勃" }, { id: "alice", label: "爱丽丝" }];
const team = () => ({ memberRoot: "团队/成员与分工", members: ROSTER, decisionOf, requesterOf: () => "", key: "team" });
function engine(env, dir, hooks = {}, calls = null) {
  const spawn = calls ? (binary, args, ...rest) => { calls.push(args.filter(arg => !/^(?:-c|core\.quotepath|color\.ui|advice\.detachedHead|--literal-pathspecs)/.test(arg) && !arg.includes("="))); return execFile(binary, args, ...rest); } : execFile;
  const git = createGit({ execFile: spawn, cwd: dir, binary: "git", env });
  return new SyncEngine({ git, fs: fs.promises, root: dir, hooks: { accessContext: team, ...hooks }, settings: { fetchMs: 1000, auditDelayMs: 0 } });
}
const rulesOf = (rules, actor = "bob") => () => ({ rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules })).rules, admins: ["maint"], actor, key: JSON.stringify([rules, actor]) });
const storeRecords = s => s.git(s.bob, "status", "--porcelain", "--untracked-files=all").split("\n").filter(line => /conflicts\/[^/]+\.json$/i.test(line));
const heldRecords = dir => { try { return fs.readdirSync(path.join(dir, ".git/orbit-sync/held-conflicts")).filter(name => name.endsWith(".json")); } catch { return []; } };

test("a held edit keeps its age across a restart and only a newly held note triggers another notice", async t => {
  const s = scratch(), notices = [], first = "产品/规则/说明.md", second = "产品/规则/丢弃页.md";
  t.after(s.cleanup);
  let now = Date.now();
  const start = () => {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES), onAccessHeld: report => notices.push(report.paths) });
    bob.clock = { ...bob.clock, now: () => now };
    return bob;
  };
  const before = start();
  s.write(s.bob, first, "first draft\n");
  await before.cycle("manual");
  const since = before.status().heldAccess[0].since;
  before.stop();
  now += 86400000;
  const after = start();
  s.write(s.bob, second, "second draft\n");
  await after.cycle("manual");
  assert.deepEqual(after.status().heldAccess.map(i => [i.path, i.since]), [[first, since], [second, now]]);
  assert.deepEqual(notices, [[first], [second]]);
  assert.equal(s.read(s.bob, ".git/orbit-sync/held-merges.json"), null);
  await after.discardHeld(first);
  after.stop();
  now += 86400000;
  s.write(s.bob, first, "new draft\n");
  const again = start();
  await again.cycle("manual");
  assert.equal(again.heldEntry(first).since, now);
  assert.deepEqual(notices, [[first], [second], [first]]);
  again.stop();
});

test("a different move source, a different action or a release starts a new hold, never a stale permission", async t => {
  const s = scratch(), target = "产品/规则/新.md", notices = [];
  t.after(s.cleanup);
  const bob = engine(s.env, s.bob, { onAccessHeld: report => notices.push(report.paths) });
  await bob.locate();
  let now = 1000;
  bob.clock = { ...bob.clock, now: () => now };
  const hold = async (action, from, owner = "alice") => {
    await bob.settleAccess(new Map([[target, { path: target, action, from, owners: [owner], reason: "rules" }]]));
    return bob.heldEntry(target).since;
  };
  assert.equal(await hold("move", "公开/a.md"), 1000);
  now = 2000;
  assert.equal(await hold("move", "公开/a.md", "maint"), 1000);
  assert.deepEqual(bob.heldEntry(target).owners, ["maint"]);
  assert.equal(await hold("move", "公开/b.md"), 2000);
  now = 3000;
  assert.equal(await hold("create"), 3000);
  await bob.settleAccess(new Map());
  now = 4000;
  assert.equal(await hold("create"), 4000);
  assert.equal(notices.length, 4);
});

test("engine: a refused edit stays in place and unpublished; exempt writes, a grant and enforce off publish", async () => {
  const s = scratch();
  try {
    let hook = rulesOf(RULES);
    const notices = [];
    const bob = engine(s.env, s.bob, { access: () => hook(), onAccessHeld: report => notices.push(report) });
    const edited = SAID.replace("第二段原文。", "第二段原文。bob 的补充。");
    s.write(s.bob, "产品/规则/说明.md", edited);
    s.write(s.bob, "产品/规则/投票页.md", placeBlock(NOTE, {}, { block: block(ID) }).text);
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), edited, "the member's text stays exactly as written");
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /bob 的补充/, "never pushed");
    assert.match(s.git(s.bob, "status", "--porcelain", "--", "产品/规则/说明.md"), /^ M /, "still modified in the working tree");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/kept")), false, "nothing kept aside or restored");
    assert.match(s.remoteText("产品/规则/投票页.md"), /orbit-decision/, "the vote's block was published");
    const held = bob.status().heldAccess;
    assert.equal(held.length, 1);
    assert.deepEqual({ path: held[0].path, action: held[0].action, owners: held[0].owners, reason: held[0].reason }, { path: "产品/规则/说明.md", action: "edit", owners: ["maint"], reason: "rules" });
    assert.equal(bob.status().heldTotal, 1);
    assert.equal(notices.length, 1, "one notice for the batch");
    await bob.cycle("manual");
    assert.equal(notices.length, 1);
    hook = rulesOf(GRANT);
    await bob.cycle("manual");
    assert.match(s.remoteText("产品/规则/说明.md"), /bob 的补充/);
    assert.deepEqual(bob.status().heldAccess, []);
    hook = rulesOf(RULES);
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。bob 又改了。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 1);
    hook = () => null;
    await bob.cycle("manual");
    assert.match(s.remoteText("产品/规则/丢弃页.md"), /bob 又改了/);
    assert.deepEqual(bob.status().heldAccess, []);
    hook = rulesOf({ ...RULES, "公开/": { owners: ["maint"], editors: ["*"] } }, "");
    s.write(s.bob, "产品/规则/丢弃页.md", "账号未知时的修改。\n");
    s.write(s.bob, "公开/随手记.md", "公开的笔记，账号未知时也同步。\n");
    await bob.cycle("manual");
    assert.match(s.remoteText("公开/随手记.md"), /账号未知时也同步/);
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.reason]), [["产品/规则/丢弃页.md", "account"]]);
    assert.doesNotMatch(s.remoteText("产品/规则/丢弃页.md"), /账号未知/);
  } finally { s.cleanup(); }
});

test("engine: an edit to a shared note in a folder whose name ends in a dot goes out where the rules allow it", async t => {
  const s = scratch(), note = "公开/Acme Inc./纪要.md";
  t.after(s.cleanup);
  s.write(s.maint, note, "第一行。\n");
  s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "note"); s.git(s.maint, "push", "-q");
  s.git(s.bob, "pull", "-q");
  const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
  s.write(s.bob, note, "第一行。\nbob 的补充。\n");
  await bob.cycle("manual");
  assert.deepEqual(bob.status().heldAccess, []);
  assert.match(s.remoteText(note), /bob 的补充/);
});

test("engine: a pull merges into a held file without writing over it; its conflict records stay on the device until the change is published (review S10)", async () => {
  const s = scratch();
  try {
    let hook = rulesOf(RULES);
    const bob = engine(s.env, s.bob, { access: () => hook() });
    const maint = engine(s.env, s.maint, {});
    const mine = SAID.replace("第一段原文。", "第一段原文。bob 的补充。");
    s.write(s.bob, "产品/规则/说明.md", mine);
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 1);
    s.write(s.maint, "产品/规则/说明.md", SAID.replace("第三段原文。", "第三段原文。maint 的修改。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    const merged = s.read(s.bob, "产品/规则/说明.md");
    assert.match(merged, /bob 的补充/, "the member's text stays");
    assert.match(merged, /maint 的修改/, "the pulled change is merged in");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "the pull went through");
    assert.equal(s.git(s.bob, "diff", "--cached", "--name-only").trim(), "", "the index is HEAD again");
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /bob 的补充/, "still never pushed");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false, "the merge finished");
    s.write(s.bob, "产品/规则/说明.md", s.read(s.bob, "产品/规则/说明.md").replace("第二段原文。", "第二段由 bob 改写。"));
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", s.read(s.maint, "产品/规则/说明.md").replace("第二段原文。", "第二段由 maint 改写。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    const settled = s.read(s.bob, "产品/规则/说明.md");
    assert.match(settled, /第二段由 bob 改写/, "ours stays where both changed the same words");
    assert.match(settled, /bob 的补充/);
    assert.deepEqual(storeRecords(s), [], "no record in the store while the change is held");
    const kept = heldRecords(s.bob);
    assert.equal(kept.length, 1, "a conflict record keeps maint's version");
    const record = JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-conflicts", kept[0]), "utf8"));
    assert.equal(record.path, "产品/规则/说明.md");
    assert.match(record.theirs, /maint/);
    assert.equal(record.theirsLogin, "maint");
    assert.equal(bob.status().heldAccess[0].conflicts, 1);
    hook = rulesOf(GRANT);
    await bob.cycle("manual");
    assert.match(s.remoteText("产品/规则/说明.md"), /第二段由 bob 改写/);
    const files = s.lastFiles();
    assert.ok(files.includes("产品/规则/说明.md") && files.some(file => /conflicts\/[^/]+\.json$/.test(file)), files.join(", "));
    assert.deepEqual(heldRecords(s.bob), []);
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

test("engine: a held change the member undoes leaves no conflict record behind (review S10)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    const maint = engine(s.env, s.maint, {});
    s.write(s.bob, "产品/规则/说明.md", SAID.replace("第二段原文。", "第二段由 bob 改写。"));
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", SAID.replace("第二段原文。", "第二段由 maint 改写。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.equal(heldRecords(s.bob).length, 1);
    s.write(s.bob, "产品/规则/说明.md", s.read(s.maint, "产品/规则/说明.md"));
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess, []);
    assert.deepEqual(heldRecords(s.bob), []);
    assert.deepEqual(storeRecords(s), [], "and it never reached the store");
  } finally { s.cleanup(); }
});

test("engine: what the team changes in a page never enters a held new page that only has its name: the page comes back beside it", async () => {
  const s = scratch(), OLD = "公开/旧项目/README.md", NEW = "产品/规则/README.md", changed = "旧项目的说明，团队补充了一句。\n";
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) }), maint = engine(s.env, s.maint, {});
    fs.rmSync(path.join(s.bob, OLD));
    s.write(s.bob, NEW, "新的说明。\n");
    await bob.cycle("manual");
    assert.equal(bob.heldEntry(NEW).guess, true);
    s.write(s.maint, OLD, changed);
    await maint.cycle("manual");
    await bob.cycle("manual"); await bob.cycle("manual");
    assert.deepEqual([s.read(s.bob, NEW), s.read(s.bob, OLD), s.remoteText(OLD), s.remoteText(NEW)], ["新的说明。\n", changed, changed, null]);
    assert.deepEqual(bob.status().accessNotes.map(note => [note.path, note.kind]), [[OLD, "restored"]]);
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.action, item.from]), [[NEW, "create", undefined]]);
    assert.deepEqual(heldRecords(s.bob), []);
  } finally { s.cleanup(); }
});

test("engine: a pull that changes the source of a held move merges into the move's new file; the move stays one held change (review S8)", async () => {
  const s = scratch();
  try {
    let hook = rulesOf(RULES);
    const bob = engine(s.env, s.bob, { access: () => hook() });
    const maint = engine(s.env, s.maint, {});
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "产品/规则/可移动.md"));
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.action, item.from, item.path]), [["move", "公开/可移动.md", "产品/规则/可移动.md"]]);
    s.write(s.maint, "公开/可移动.md", "要移动的笔记。maint 的补充。\n");
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "the pull went through");
    assert.equal(s.read(s.bob, "公开/可移动.md"), null, "the source stays gone, where the member moved it from");
    assert.equal(s.read(s.bob, "产品/规则/可移动.md"), "要移动的笔记。maint 的补充。\n", "the pulled change merged into the new file");
    assert.equal(s.git(s.bob, "diff", "--cached", "--name-only").trim(), "", "the index is HEAD again");
    await bob.cycle("manual");
    assert.equal(s.remoteText("产品/规则/可移动.md"), null, "no copy published");
    assert.equal(s.remoteText("公开/可移动.md"), "要移动的笔记。maint 的补充。\n");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.action, item.from]), [["move", "公开/可移动.md"]]);
    hook = rulesOf(GRANT);
    await bob.cycle("manual");
    assert.equal(s.remoteText("产品/规则/可移动.md"), "要移动的笔记。maint 的补充。\n");
    assert.equal(s.remoteText("公开/可移动.md"), null);
  } finally { s.cleanup(); }
});

test("engine: a pull that deletes a held note leaves the member's file where it is, as a new held file, and one that renames a held note takes the member's text along, still held", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    s.write(s.bob, "产品/规则/说明.md", "bob 改过的说明。\n");
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。bob 的修改。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 2);
    const { ino } = fs.statSync(path.join(s.bob, "产品/规则/说明.md"));
    s.git(s.maint, "rm", "-q", "产品/规则/说明.md");
    s.git(s.maint, "mv", "产品/规则/丢弃页.md", "产品/规则/改名页.md");
    s.git(s.maint, "commit", "-q", "-m", "delete and rename"); s.git(s.maint, "push", "-q", "origin", "collab");
    await bob.cycle("manual");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "the pull went through");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), "bob 改过的说明。\n", "the member's text stays at its path");
    assert.equal(fs.statSync(path.join(s.bob, "产品/规则/说明.md")).ino, ino, "it never left its place, so Obsidian keeps its tab open");
    assert.equal(s.read(s.bob, "产品/规则/丢弃页.md"), null);
    assert.equal(s.read(s.bob, "产品/规则/改名页.md"), "原文。bob 的修改。\n", "the member's text is in the renamed note");
    assert.deepEqual(s.git(s.bob, "status", "--porcelain", "--untracked-files=all").split("\n").filter(line => /conflict/i.test(line)), [], "nothing was set aside as a copy");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-aside")), false, "nothing was moved aside");
    assert.deepEqual(bob.status().accessNotes.map(note => [note.kind, note.path]), [["orphan", "产品/规则/说明.md"]]);
    const deleted = heldRecords(s.bob).map(name => JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-conflicts", name), "utf8")));
    assert.deepEqual(deleted.map(item => [item.kind, item.deletedBy, item.path, item.theirsLogin]), [["deleted", "theirs", "产品/规则/说明.md", "maint"]]);
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.action, Boolean(item.orphan)]).sort(), [["产品/规则/改名页.md", "edit", false], ["产品/规则/说明.md", "create", true]]);
    assert.deepEqual(["说明", "丢弃页", "改名页"].map(name => s.remoteText(`产品/规则/${name}.md`)), [null, null, "原文。\n"], "nothing of it published");
    const again = engine(s.env, s.bob, { access: rulesOf(RULES) });
    await again.cycle("manual");
    assert.deepEqual(again.status().heldAccess.map(item => [item.path, Boolean(item.orphan)]).sort(), [["产品/规则/改名页.md", false], ["产品/规则/说明.md", true]]);
    await again.discardHeld(["产品/规则/说明.md", "产品/规则/改名页.md"]);
    assert.deepEqual(["说明", "改名页"].map(name => s.read(s.bob, `产品/规则/${name}.md`)), [null, "原文。\n"]);
    assert.deepEqual(heldRecords(s.bob), [], "the records go with the discarded change");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false);
  } finally { s.cleanup(); }
});

test("engine: a quit while a held file is moved aside for a pull finds it again (review S9)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    const id = "44444444-5555-4666-8777-888888888888";
    fs.mkdirSync(path.join(s.bob, ".git/orbit-sync/held-aside"), { recursive: true });
    fs.writeFileSync(path.join(s.bob, ".git/orbit-sync/held-aside", id), "bob 改过的说明。\n");
    fs.rmSync(path.join(s.bob, "产品/规则/说明.md"));
    fs.writeFileSync(path.join(s.bob, ".git/orbit-sync/held-merges.json"), JSON.stringify({ schema: 1, paths: {}, aside: { "产品/规则/说明.md": { file: id, at: Date.now() } } }));
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), "bob 改过的说明。\n", "back at its path before anything looked at it");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.action]), [["产品/规则/说明.md", "edit"]], "an edit again: HEAD still has the note");
    assert.equal(s.remoteText("产品/规则/说明.md"), SAID, "and nothing was published, deletion included");
  } finally { s.cleanup(); }
});

test("engine: both ends of a move are held; a pairing by name is marked a guess; discarding keeps the member's version first (review N1, N13)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "产品/规则/可移动.md"));
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/可移动.md"), "要移动的笔记。\n", "the team keeps the source");
    assert.equal(s.remoteText("产品/规则/可移动.md"), null);
    const [move] = bob.status().heldAccess;
    assert.deepEqual([move.action, move.from, move.path, Boolean(move.guess)], ["move", "公开/可移动.md", "产品/规则/可移动.md", false]);
    bob.noteRenames([["公开/随手记.md", "产品/规则/随手记 改名.md"]]);
    fs.renameSync(path.join(s.bob, "公开/随手记.md"), path.join(s.bob, "产品/规则/随手记 改名.md"));
    s.write(s.bob, "产品/规则/随手记 改名.md", "改过名也改过内容。\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/随手记.md"), "公开的笔记。\n");
    assert.equal(bob.status().heldAccess.filter(item => item.action === "move" && !item.guess).length, 2);
    s.write(s.bob, "产品/规则/README.md", "新的说明。\n");
    fs.rmSync(path.join(s.bob, "公开/旧项目/README.md"));
    await bob.cycle("manual");
    const guess = bob.status().heldAccess.find(item => item.path === "产品/规则/README.md");
    assert.deepEqual([guess.action, guess.from, guess.guess], ["move", "公开/旧项目/README.md", true]);
    fs.rmSync(path.join(s.bob, "产品/规则/投票页.md"));
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/投票页.md"), null, "stays deleted locally");
    assert.equal(s.remoteText("产品/规则/投票页.md"), NOTE, "and not deleted for the team");
    await bob.discardHeld("产品/规则/投票页.md");
    assert.equal(s.read(s.bob, "产品/规则/投票页.md"), NOTE);
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。bob 想放弃的修改。\n");
    await bob.cycle("manual");
    const result = await bob.discardHeld("产品/规则/丢弃页.md");
    assert.equal(s.read(s.bob, "产品/规则/丢弃页.md"), "原文。\n", "the team's text is back");
    assert.equal(fs.readFileSync(path.join(s.bob, result.kept, "产品/规则/丢弃页.md"), "utf8"), "原文。bob 想放弃的修改。\n");
    await bob.discardHeld("产品/规则/可移动.md");
    assert.equal(s.read(s.bob, "公开/可移动.md"), "要移动的笔记。\n");
    assert.equal(s.read(s.bob, "产品/规则/可移动.md"), null);
    await assert.rejects(bob.discardHeld("公开/没有这个.md"), /not held/);
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。又一次修改。\n");
    s.write(s.bob, "产品/规则/说明.md", "整篇改掉。\n");
    await bob.cycle("manual");
    const all = bob.status().heldAccess.map(item => item.path);
    assert.equal(bob.status().heldTotal, all.length);
    const bulk = await bob.discardHeld(all);
    assert.equal(bulk.count, all.length);
    assert.deepEqual(bob.status().heldAccess, []);
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), SAID);
    assert.equal(s.read(s.bob, "公开/随手记.md"), "公开的笔记。\n");
    assert.equal(s.read(s.bob, "公开/旧项目/README.md"), "旧项目的说明。\n");
    assert.equal(fs.readFileSync(path.join(s.bob, bulk.kept, "产品/规则/说明.md"), "utf8"), "整篇改掉。\n");
  } finally { s.cleanup(); }
});

test("engine: a link update that Obsidian writes after its rename was committed still follows it; a link pointed elsewhere is held (review S5)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    bob.noteRenames([["公开/可移动.md", "公开/已移动.md"]]);
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "公开/已移动.md"));
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/已移动.md"), "要移动的笔记。\n");
    s.write(s.bob, "产品/规则/链接页.md", "参见 [[已移动]]。\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("产品/规则/链接页.md"), "参见 [[已移动]]。\n");
    assert.deepEqual(bob.status().heldAccess, []);
    s.write(s.bob, "产品/规则/链接页.md", "参见 [[随手记]]。\n");
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), ["产品/规则/链接页.md"]);
  } finally { s.cleanup(); }
});

test("engine: a held move that pairs with nothing costs no Git process in later cycles (review N2)", async () => {
  const s = scratch();
  try {
    const calls = [];
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) }, calls);
    s.write(s.bob, "产品/规则/新笔记.md", "全新的内容。\n");
    fs.rmSync(path.join(s.bob, "产品/规则/丢弃页.md"));
    await bob.cycle("manual");
    assert.ok(calls.some(args => args.includes("hash-object")), "the first cycle compares contents");
    calls.length = 0;
    await bob.cycle("manual");
    assert.deepEqual(calls.filter(args => args.includes("hash-object") || (args.includes("ls-tree") && !args.includes("-r"))), [], "the pairing is reused");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.action]).sort(), [["产品/规则/丢弃页.md", "delete"], ["产品/规则/新笔记.md", "create"]]);
  } finally { s.cleanup(); }
});

test("engine: a pull that changes a file whose deletion is held brings it back and says so (review N5)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    const maint = engine(s.env, s.maint, {});
    fs.rmSync(path.join(s.bob, "产品/规则/丢弃页.md"));
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => item.action), ["delete"]);
    s.write(s.maint, "产品/规则/丢弃页.md", "原文。maint 改了。\n");
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/丢弃页.md"), "原文。maint 改了。\n");
    assert.deepEqual(bob.status().accessNotes.map(note => [note.kind, note.path]), [["restored", "产品/规则/丢弃页.md"]]);
    bob.clearAccessNotes();
    assert.deepEqual(bob.status().accessNotes, []);
  } finally { s.cleanup(); }
});

test("engine: a maintainer's device audits every pulled commit from a kept cursor, once its role is known, and keeps the list (review S11)", async () => {
  const s = scratch();
  try {
    let phase = "unknown";
    const audit = () => (phase === "unknown" ? { pending: true } : { rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: RULES })).rules, admins: ["maint"], key: "k" });
    const maint = engine(s.env, s.maint, { accessAudit: audit, members: () => [] });
    s.write(s.bob, "产品/规则/说明.md", "旧版本推送的修改。\n");
    s.write(s.bob, "产品/规则/投票页.md", placeBlock(NOTE, {}, { block: block(ID) }).text);
    s.write(s.bob, "公开/随手记.md", "公开的修改。\n");
    s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "old build"); s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed, []);
    phase = "known";
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => [item.path, item.author, item.action]), [["产品/规则/说明.md", "bob", "edit"]], "audited once the role was known");
    assert.equal(s.read(s.maint, "产品/规则/说明.md"), "旧版本推送的修改。\n", "nothing is reverted");
    s.write(s.bob, "产品/规则/丢弃页.md", "越过规则的最早一次提交。\n");
    s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "first");
    for (let index = 0; index < 59; index++) { s.write(s.bob, "公开/随手记.md", `公开的修改 ${index}。\n`); s.git(s.bob, "commit", "-q", "-am", `later ${index}`); }
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => item.path), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    s.git(s.bob, "mv", "公开/可移动.md", "公开/已移动.md"); s.git(s.bob, "commit", "-q", "-m", "rename");
    s.write(s.bob, "产品/规则/链接页.md", "参见 [[已移动]]。\n"); s.git(s.bob, "commit", "-q", "-am", "link update");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => item.path), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    const restarted = engine(s.env, s.maint, { accessAudit: audit, members: () => [] });
    await restarted.cycle("manual");
    assert.deepEqual(restarted.status().crossed.map(item => item.path), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    await restarted.clearCrossed();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.maint, ".git/orbit-sync/access-audit.json"), "utf8")).crossed, []);
    phase = "off";
    const off = engine(s.env, s.maint, { accessAudit: () => ({ off: true }), members: () => [] });
    s.write(s.bob, "产品/规则/说明.md", "规则关闭时的修改。\n");
    s.git(s.bob, "commit", "-q", "-am", "while off"); s.git(s.bob, "push", "-q", "origin", "collab");
    await off.cycle("manual");
    assert.deepEqual(off.status().crossed, []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.maint, ".git/orbit-sync/access-audit.json"), "utf8")).cursor, s.git(s.maint, "rev-parse", "HEAD").trim());
  } finally { s.cleanup(); }
});

function rulesReader({ git = null, engine: device = {}, ...over } = {}) {
  return Object.assign(Object.create(ConfigSync.prototype), { app: { vault: { adapter: {} } }, headTops: ["Tools"], teamPath: file => `Tools/obsidian/${file}`, deviceTrusted: () => false,
    accessCache: undefined, warnOnce() {}, problems: new Map(), plugin: { render() {}, engine: { git, ...device } }, privateFolder: async () => "", trustCache: new Map(), trustedMaintainers: () => ["maint"], members: () => [] }, over);
}
const deviceFiles = () => { const files = new Map(); return { files, writeJson: async (rel, value) => { files.set(rel, JSON.parse(JSON.stringify(value))); }, readJson: async rel => (files.has(rel) ? { value: files.get(rel) } : { missing: true }) }; };
const ACCESS_TEXT = JSON.stringify({ schema: 1, enforce: true, rules: RULES });

test("engine: the audit judges each pulled commit by the rules it was made under, not the rules of the day (review S11)", async () => {
  const s = scratch();
  try {
    const RULES_FILE = "Tools/obsidian/access.json", text = enforce => JSON.stringify({ schema: 1, enforce, rules: RULES });
    s.write(s.maint, RULES_FILE, text(false));
    s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "rules off"); s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "origin", "collab");
    s.write(s.bob, "产品/规则/说明.md", "规则关闭时的修改。\n"); s.git(s.bob, "commit", "-q", "-am", "while off"); s.git(s.bob, "push", "-q", "origin", "collab");
    s.write(s.maint, RULES_FILE, text(true)); s.git(s.maint, "commit", "-q", "-am", "rules on");
    const guard = { path: RULES_FILE, admins: ["maint"], enforce: true, rules: access.parseAccess(text(true)).rules, key: "k" };
    const maint = engine(s.env, s.maint, { accessAudit: () => guard, members: () => [], privateFolder: () => "" });
    await maint.cycle("manual");
    assert.equal(s.read(s.maint, "产品/规则/说明.md"), "规则关闭时的修改。\n", "pulled");
    assert.deepEqual(maint.status().crossed, [], "made while the rules were off: not listed");
    s.git(s.bob, "pull", "-q", "--no-rebase", "origin", "collab");
    s.write(s.bob, "产品/规则/丢弃页.md", "规则开启后的修改。\n"); s.git(s.bob, "commit", "-q", "-am", "while on"); s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => [item.path, item.author]), [["产品/规则/丢弃页.md", "bob"]]);
  } finally { s.cleanup(); }
});

test("rules reader: a Git failure keeps the rules read last in this session; without any read they count as unknown; a missing file, and an invalid one after it, hold nothing (review S1)", async () => {
  let failing = false, text = ACCESS_TEXT;
  const reader = rulesReader({ trustedText: async () => { if (failing) throw new Error("git log timed out"); return text; } });
  const first = await reader.accessFile();
  assert.equal(first.enforce, true);
  reader.accessCache = undefined; failing = true;
  const kept = await reader.accessFile();
  assert.deepEqual(kept, first);
  assert.match(reader.problems.get("access"), /keeps the rules it read last|沿用上次读到的规则/);
  assert.equal(reader.accessStatus().enforce, true);
  const fresh = rulesReader({ trustedText: async () => { throw new Error("git log timed out"); } });
  assert.equal(await fresh.accessFile(), null);
  assert.equal(fresh.accessFailed.unknown, true);
  assert.match(fresh.problems.get("access"), /does not know them yet|还不知道现有的规则/);
  failing = false; text = null; reader.accessCache = undefined;
  assert.equal(await reader.accessFile(), null);
  text = "{ not json"; reader.accessCache = undefined;
  assert.equal(await reader.accessFile(), null);
  assert.match(reader.problems.get("access"), /invalid|无效/);
  failing = true; reader.accessCache = undefined;
  assert.equal(await reader.accessFile(), null);
});

test("rules reader: the audit takes the maintainers' committed rules, never a member's version from the same pull (review S11)", async () => {
  const s = scratch();
  try {
    s.write(s.maint, "Tools/obsidian/access.json", ACCESS_TEXT);
    s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "rules"); s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "origin", "collab");
    s.write(s.bob, "Tools/obsidian/access.json", JSON.stringify({ schema: 1, enforce: false, rules: { "产品/规则/": { owners: ["bob"] } } }));
    s.git(s.bob, "commit", "-q", "-am", "member's rules"); s.git(s.bob, "push", "-q", "origin", "collab");
    s.git(s.maint, "pull", "-q", "origin", "collab");
    const git = createGit({ execFile, cwd: s.maint, binary: "git", env: s.env });
    const reader = rulesReader({ git, role: "maintainer", login: "maint", sync: { maintainers: ["maint"] }, resolveRole() {}, readSync: async () => {} });
    const audit = await reader.accessAudit();
    assert.deepEqual(audit.rules, access.parseAccess(ACCESS_TEXT).rules, "maint's committed rules, though the working copy holds bob's");
    assert.deepEqual([audit.path, audit.enforce, audit.admins], ["Tools/obsidian/access.json", true, ["maint"]]);
    assert.match(fs.readFileSync(path.join(s.maint, "Tools/obsidian/access.json"), "utf8"), /"enforce":false/);
    assert.deepEqual(await rulesReader({ role: "unknown", resolveRole() {}, readSync: async () => {}, sync: {} }).accessAudit(), { pending: true });
    assert.equal(await rulesReader({ role: "member", resolveRole() {}, readSync: async () => {}, sync: {} }).accessAudit(), null);
  } finally { s.cleanup(); }
});

test("engine: held-merges.json is written through a temporary file, and one that is damaged together with its copy is kept beside and named (review S12)", async () => {
  const s = scratch();
  try {
    const renames = [];
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    bob.fs = { ...fs.promises, rename: async (from, to) => { renames.push([path.basename(from), path.basename(to)]); return fs.promises.rename(from, to); } };
    const maint = engine(s.env, s.maint, {});
    s.write(s.bob, "产品/规则/说明.md", SAID.replace("第一段原文。", "第一段原文。bob。"));
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", SAID.replace("第三段原文。", "第三段原文。maint。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.ok(renames.some(([from, to]) => from === "held-merges.json.tmp" && to === "held-merges.json"), JSON.stringify(renames));
    for (const name of ["held-merges.json", "held-merges.json.copy"]) fs.writeFileSync(path.join(s.bob, ".git/orbit-sync", name), "{ \"schema\": 1, \"paths\": {");
    const next = engine(s.env, s.bob, { access: rulesOf(RULES) });
    s.write(s.bob, "公开/随手记.md", "照常同步。\n");
    await next.cycle("manual");
    assert.equal(next.status().accessError.kind, "pending");
    assert.ok(fs.readdirSync(path.join(s.bob, ".git/orbit-sync")).some(name => name.startsWith("held-merges.json.unreadable-")));
    assert.equal(s.remoteText("公开/随手记.md"), "照常同步。\n");
  } finally { s.cleanup(); }
});

test("engine: an error in the edit rules' step never stops the sync (review S13)", async () => {
  const s = scratch();
  try {
    let hook = rulesOf(RULES);
    const bob = engine(s.env, s.bob, { access: () => hook() });
    s.write(s.bob, "产品/规则/说明.md", "被规则暂留的修改。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 1);
    hook = () => { throw new TypeError("broken"); };
    s.write(s.bob, "公开/随手记.md", "出错时也要同步。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().state, "synced");
    assert.equal(s.remoteText("公开/随手记.md"), "出错时也要同步。\n");
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /被规则暂留/);
    assert.deepEqual([bob.status().accessError.kind, bob.status().accessError.kept], ["step", true]);
    hook = rulesOf(RULES);
    await bob.cycle("manual");
    assert.equal(bob.status().accessError, null);
    const fresh = engine(s.env, s.bob, { access: () => { throw new TypeError("broken"); } });
    await fresh.cycle("manual");
    assert.match(s.remoteText("产品/规则/说明.md"), /被规则暂留/);
    assert.equal(fresh.status().accessError.kept, false);
  } finally { s.cleanup(); }
});

test("engine: blob reads are bounded and long path lists are split (review S13)", async () => {
  const s = scratch();
  try {
    for (let index = 0; index < 250; index++) s.write(s.maint, `批量/笔记 ${String(index).padStart(3, "0")}.md`, `第 ${index} 篇。\n`);
    s.write(s.maint, "产品/规则/大文件.md", `${"大".repeat(800000)}\n`);
    s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "many"); s.git(s.maint, "push", "-q", "origin", "collab");
    const calls = [];
    const maint = engine(s.env, s.maint, {}, calls);
    await maint.locate();
    const specs = Array.from({ length: 250 }, (_, index) => `HEAD:批量/笔记 ${String(index).padStart(3, "0")}.md`);
    const blobs = await maint.catBlobs([...specs, "HEAD:产品/规则/大文件.md", "HEAD:没有这个.md"]);
    assert.equal(blobs.size, 250, "every small blob, not the one over 2 MiB, not the missing one");
    assert.equal(blobs.get(specs[7]).toString("utf8"), "第 7 篇。\n");
    assert.deepEqual(calls.filter(args => args.includes("cat-file")).map(args => args.find(arg => arg.startsWith("--batch"))), ["--batch-check", "--batch", "--batch"]);
    const paths = Array.from({ length: 400 }, (_, index) => `一个相当长的文件夹名字/另一个相当长的文件夹名字/第 ${index} 篇很长的笔记名字.md`);
    const pieces = chunksOf(paths);
    assert.ok(pieces.length > 1 && pieces.every(piece => piece.reduce((sum, item) => sum + item.length + 3, 0) <= 6000));
    assert.deepEqual(pieces.flat(), paths);
    for (const rel of paths.slice(0, 3)) s.write(s.maint, rel, "新文件。\n");
    const status = await maint.statusOf(paths);
    assert.deepEqual([...status.keys()].sort(), paths.slice(0, 3).sort());
  } finally { s.cleanup(); }
});

test("engine: a verdict is judged again after a rewrite that keeps the size and the time (review N11)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    let judged = 0;
    const verdictOf = bob.verdictOf;
    bob.verdictOf = function (...args) { judged += 1; return verdictOf.apply(this, args); };
    const file = path.join(s.bob, "产品/规则/丢弃页.md");
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。改动甲。\n");
    fs.utimesSync(file, 1700000000, 1700000000);
    await bob.cycle("manual");
    assert.equal(judged, 1);
    await bob.cycle("manual");
    assert.equal(judged, 1, "reused while nothing changed");
    await new Promise(resolve => setTimeout(resolve, 20));
    fs.writeFileSync(file, "原文。改动乙。\n");
    fs.utimesSync(file, 1700000000, 1700000000);
    assert.equal(fs.statSync(file).mtimeMs, 1700000000000);
    await bob.cycle("manual");
    assert.equal(judged, 2, "the change time differs");
  } finally { s.cleanup(); }
});

test("engine: a pull never stashes held files, whatever merge.autoStash says (review N10)", async () => {
  const s = scratch();
  try {
    s.git(s.bob, "config", "merge.autoStash", "true");
    const calls = [];
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) }, calls);
    const maint = engine(s.env, s.maint, {});
    s.write(s.bob, "产品/规则/说明.md", SAID.replace("第一段原文。", "第一段原文。bob。"));
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", SAID.replace("第三段原文。", "第三段原文。maint。"));
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.deepEqual(calls.filter(args => args.includes("merge") || args.includes("stash")), []);
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), SAID.replace("第一段原文。", "第一段原文。bob。").replace("第三段原文。", "第三段原文。maint。"));
    assert.equal(s.git(s.bob, "stash", "list").trim(), "");
  } finally { s.cleanup(); }
});

const OURS = SAID.replace("第二段原文。", "第二段由 bob 改写。");
const THEIRS = SAID.replace("第二段原文。", "第二段由 maint 改写。").replace("第三段原文。", "第三段原文。maint 的补充。");
test("engine: a held note whose merge cannot be written yet keeps the member's text, and the next cycle merges it with one conflict record", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) }), maint = engine(s.env, s.maint, {}), pending = path.join(s.bob, ".git/orbit-sync/held-merges.json"), { replaceText } = bob;
    const failures = [async () => { throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); }, async () => false];
    bob.replaceText = (...args) => (failures.shift() || replaceText).apply(bob, args);
    s.write(s.bob, "产品/规则/说明.md", OURS);
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", THEIRS);
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), OURS);
    assert.ok(fs.existsSync(pending), "the merge waits");
    await bob.cycle("manual");
    const text = s.read(s.bob, "产品/规则/说明.md");
    assert.match(text, /第二段由 bob 改写/); assert.match(text, /maint 的补充/);
    assert.doesNotMatch(text, /maint 改写/);
    const kept = heldRecords(s.bob);
    assert.equal(kept.length, 1, "exactly one record: maint's rewrite of paragraph two");
    assert.match(JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-conflicts", kept[0]), "utf8")).theirs, /maint 改写/);
    assert.equal(fs.existsSync(pending), false);
  } finally { s.cleanup(); }
});

test("engine: a merge that an older build left waiting for a pause in typing is finished before anything of the note is committed", async () => {
  const s = scratch(), note = "公开/随手记.md";
  try {
    const base = s.git(s.bob, "rev-parse", `HEAD:${note}`).trim();
    s.write(s.maint, note, "公开的笔记。maint 的补充。\n");
    s.git(s.maint, "commit", "-q", "-am", "team"); s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "--ff-only", "origin", "collab");
    s.write(s.bob, note, "公开的笔记。\n\nbob 打的字。\n");
    s.write(s.bob, ".git/orbit-sync/held-merges.json", JSON.stringify({ schema: 1, paths: { [note]: { base, at: Date.now(), kind: "editor" } } }));
    await engine(s.env, s.bob, {}).cycle("manual");
    assert.equal(s.remoteText(note), "公开的笔记。maint 的补充。\n\nbob 打的字。\n");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false);
  } finally { s.cleanup(); }
});

test("guard: a page's review decision is set only where the review service would set it (second review R3)", () => {
  const page = REVIEW_PAGE("alice"), withLive = plan(page, { orbit_review_decision: ID3 });
  const request = (text, id, actor = "bob") => judge(text, plan(text, { orbit_review_decision: id }), actor);
  assert.equal(request(page, PAGE_BOB).exempt, true);
  assert.equal(request(page, ID).exempt, false, "an unrelated decision of bob's");
  assert.equal(request(page, PAGE_ALICE).exempt, false, "alice's page decision, set by bob");
  assert.equal(request(page, PAGE_BAD).exempt, false, "the page's link with other options");
  assert.equal(request(withLive, PAGE_BOB).exempt, false);
  for (const old of [ID4, ARCHIVED, ID2]) assert.equal(request(plan(page, { orbit_review_decision: old }), PAGE_BOB).exempt, true, old);
  assert.equal(judge(withLive, plan(withLive, { orbit_review_decision: PAGE_BOB }), "bob", null, { decisionOf: id => (id === ID3 ? null : decisionOf(id)) }).exempt, false);
  const approve = (text, id) => withBanner(plan(text, { orbit_review: "approved", orbit_review_decision: id, status: undefined }), bannerLine("approved", ["alice"], "alice"));
  assert.equal(judge(page, approve(page, PAGE_ALICE), "alice").exempt, true);
  assert.equal(judge(withLive, approve(withLive, PAGE_ALICE), "alice").exempt, false, "the page's live decision stays");
  assert.equal(judge(page, approve(page, ID3), "alice").exempt, false, "a decision that is not the page's");
  assert.equal(judge(page, plan(page, { orbit_review_decision: PAGE_BOB }), "bob", null, { path: "" }).exempt, false);
});

test("rules reader: the rules read last are kept on the device, so a Git failure at a session's first read keeps them (second review R1)", async () => {
  const device = deviceFiles();
  const first = await rulesReader({ trustedText: async () => ACCESS_TEXT, authorship: async () => ({ sha: "a".repeat(40) }), engine: device }).accessFile();
  assert.equal(first.enforce, true);
  assert.deepEqual([device.files.get("orbit-sync/access-last.json").sha, device.files.get("orbit-sync/access-last.json").text], ["a".repeat(40), ACCESS_TEXT]);
  const next = rulesReader({ trustedText: async () => { throw new Error("git log timed out"); }, engine: device });
  assert.deepEqual((await next.accessFile()).rules, first.rules);
  assert.match(next.problems.get("access"), /keeps the rules it read last|沿用上次读到的规则/);
  const fallback = await rulesReader({ engine: device, role: "member", login: "bob", resolveRole() {}, sync: { maintainers: ["maint"] } }).accessFallback();
  assert.deepEqual([fallback.actor, fallback.admins, fallback.rules], ["bob", ["maint"], first.rules]);
  const none = deviceFiles();
  await rulesReader({ trustedText: async () => null, authorship: async () => ({ untracked: true }), engine: none }).accessFile();
  assert.equal(await rulesReader({ trustedText: async () => { throw new Error("no"); }, engine: none }).accessFile(), null);
});

function failingShow(s) {
  s.write(s.maint, "Tools/obsidian/access.json", ACCESS_TEXT);
  s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "rules"); s.git(s.maint, "push", "-q", "origin", "collab");
  s.git(s.bob, "pull", "-q", "origin", "collab");
  const real = createGit({ execFile, cwd: s.bob, binary: "git", env: s.env }), state = { failing: false };
  const git = { ...real, run: (args, options) => (state.failing && args[0] === "show" ? Promise.reject(Object.assign(new Error("Git timed out: git show"), { name: "GitError", code: "TIMEOUT" })) : real.run(args, options)) };
  const device = deviceFiles();
  const reader = () => rulesReader({ git, engine: device, app: { vault: { adapter: { exists: async () => true } } }, role: "member", login: "bob", roleAssumed: false, resolveRole() {}, sync: { maintainers: ["maint"] }, readSync: async () => {} });
  return { state, device, reader };
}

test("rules reader: a failed git show keeps the rules read before and stores nothing; a file absent from the maintainers' commit is no rules, stored; the next good read recovers", async () => {
  const s = scratch();
  try {
    const { state, device, reader } = failingShow(s), bob = reader();
    const first = await bob.access();
    assert.ok(first.rules);
    assert.deepEqual([first.actor, first.readError], ["bob", undefined]);
    const kept = device.files.get("orbit-sync/access-last.json");
    assert.equal(kept.text, ACCESS_TEXT);
    bob.accessCache = undefined; state.failing = true;
    const during = await bob.access();
    assert.deepEqual(during.rules, first.rules);
    assert.deepEqual([during.readError.error, during.readError.path], ["timeout", "Tools/obsidian/access.json"]);
    assert.deepEqual(device.files.get("orbit-sync/access-last.json"), kept, "the kept file is unchanged");
    assert.match(bob.problems.get("access"), /keeps the rules it read last|沿用上次读到的规则/);
    const restarted = reader();
    assert.deepEqual((await restarted.access()).rules, first.rules);
    assert.deepEqual(device.files.get("orbit-sync/access-last.json"), kept);
    state.failing = false;
    const again = await restarted.access();
    assert.deepEqual([again.rules, again.readError], [first.rules, undefined]);
    assert.equal(restarted.problems.has("access"), false);
    s.git(s.maint, "rm", "-q", "Tools/obsidian/access.json"); s.git(s.maint, "commit", "-q", "-m", "no rules"); s.git(s.maint, "push", "-q", "origin", "collab");
    s.git(s.bob, "pull", "-q", "origin", "collab");
    restarted.trustCache.clear(); restarted.accessCache = undefined;
    assert.equal(await restarted.access(), null);
    assert.equal(device.files.get("orbit-sync/access-last.json").text, null);
    assert.equal(restarted.problems.has("access"), false);
  } finally { s.cleanup(); }
});

test("engine: while the rules file cannot be read the changes held before stay held and the status names the failure; the next good read clears it", async () => {
  const s = scratch();
  try {
    const { state, reader } = failingShow(s), rules = reader();
    const bob = engine(s.env, s.bob, { access: () => rules.access() });
    s.write(s.bob, "产品/规则/说明.md", "bob 的修改。\n");
    s.write(s.bob, "公开/随手记.md", "第一次同步。\n");
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => item.path), ["产品/规则/说明.md"]);
    rules.accessCache = undefined; state.failing = true;
    s.write(s.bob, "产品/规则/丢弃页.md", "读取失败时的修改。\n");
    s.write(s.bob, "公开/随手记.md", "照常同步。\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/随手记.md"), "照常同步。\n");
    assert.equal(s.remoteText("产品/规则/说明.md"), SAID, "held, not published");
    assert.equal(s.remoteText("产品/规则/丢弃页.md"), "原文。\n", "held, not published");
    assert.deepEqual(bob.status().heldAccess.map(item => item.path).sort(), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    const error = bob.status().accessError;
    assert.deepEqual([error.kind, error.kept, error.error, error.file], ["read", true, "timeout", "Tools/obsidian/access.json"]);
    state.failing = false;
    await bob.cycle("manual");
    assert.equal(bob.status().accessError, null);
    assert.deepEqual(bob.status().heldAccess.map(item => item.path).sort(), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    assert.equal(s.remoteText("产品/规则/说明.md"), SAID);
  } finally { s.cleanup(); }
});

test("engine: an error in the edit rules' step holds what the path rules refuse, also with the rules kept from before a restart (second review R2)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    s.write(s.bob, "公开/随手记.md", "第一次同步。\n");
    await bob.cycle("manual");
    s.write(s.bob, "产品/规则/说明.md", "出错时的修改。\n");
    s.write(s.bob, "公开/随手记.md", "照常同步。\n");
    bob.judgeRefused = async () => { throw new TypeError("broken"); };
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/随手记.md"), "照常同步。\n");
    assert.equal(s.remoteText("产品/规则/说明.md"), SAID, "held, not published");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.reason]), [["产品/规则/说明.md", "rules"]]);
    assert.deepEqual([bob.status().accessError.kind, bob.status().accessError.kept], ["step", true]);
    const fresh = engine(s.env, s.bob, { access: () => { throw new TypeError("broken"); }, accessFallback: rulesOf(RULES) });
    s.write(s.bob, "产品/规则/丢弃页.md", "重启后出错时的修改。\n");
    await fresh.cycle("manual");
    assert.equal(s.remoteText("产品/规则/丢弃页.md"), "原文。\n");
    assert.equal(s.remoteText("产品/规则/说明.md"), SAID);
    assert.equal(fresh.status().accessError.kept, true);
  } finally { s.cleanup(); }
});

test("engine: a held move stays one change after a restart, with different names and an edited new file (second review R4)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "产品/规则/定稿.md"));
    fs.renameSync(path.join(s.bob, "产品/规则/投票页.md"), path.join(s.bob, "公开/投票副本.md"));
    await bob.cycle("manual");
    const moves = () => bob.status().heldAccess.map(item => [item.action, item.from, item.path]).sort();
    const expected = [["move", "产品/规则/投票页.md", "公开/投票副本.md"], ["move", "公开/可移动.md", "产品/规则/定稿.md"]].sort();
    assert.deepEqual(moves(), expected);
    const again = engine(s.env, s.bob, { access: rulesOf(RULES) });
    s.write(s.bob, "产品/规则/定稿.md", "要移动的笔记，改过了。\n");
    s.write(s.bob, "公开/投票副本.md", `${NOTE}改过的副本。\n`);
    await again.cycle("manual");
    assert.equal(s.remoteText("公开/可移动.md"), "要移动的笔记。\n", "the source's deletion is not published");
    assert.equal(s.remoteText("公开/投票副本.md"), null, "and no copy is published");
    assert.deepEqual(again.status().heldAccess.map(item => [item.action, item.from, item.path]).sort(), expected);
  } finally { s.cleanup(); }
});

test("engine: a held change that a pull cannot pass goes to kept/ with a note, and the device keeps pulling (second review R5)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    s.write(s.bob, "产品/规则/说明.md", "bob 的修改。\n");
    s.write(s.bob, "产品/规则/目录", "bob 的新文件。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 2);
    fs.rmSync(path.join(s.maint, "产品/规则/说明.md"));
    fs.symlinkSync("投票页.md", path.join(s.maint, "产品/规则/说明.md"));
    s.write(s.maint, "产品/规则/目录/a.md", "团队的文件夹。\n");
    s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "link and folder"); s.git(s.maint, "push", "-q", "origin", "collab");
    await bob.cycle("manual");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "the pull went through");
    const kept = bob.status().accessNotes.filter(note => note.kind === "kept").sort((a, b) => a.path.localeCompare(b.path));
    assert.deepEqual(kept.map(note => note.path), ["产品/规则/目录", "产品/规则/说明.md"]);
    assert.equal(fs.readFileSync(path.join(s.bob, kept[0].kept, "产品/规则/目录"), "utf8"), "bob 的新文件。\n");
    assert.equal(fs.readFileSync(path.join(s.bob, kept[1].kept, "产品/规则/说明.md"), "utf8"), "bob 的修改。\n");
    assert.equal(fs.readlinkSync(path.join(s.bob, "产品/规则/说明.md")), "投票页.md");
    assert.equal(s.read(s.bob, "产品/规则/目录/a.md"), "团队的文件夹。\n");
    assert.deepEqual(bob.status().heldAccess, []);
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
  assert.equal(calls[0][3]?.keep, "local", "an offline failure stays on the device, out of the shared store");
});
