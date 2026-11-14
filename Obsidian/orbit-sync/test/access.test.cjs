"use strict";
// Commit-time edit rules (Orbit Collab 0.1.0-dev.6). Safety code: a wrong refusal must never lose or hide a member's
// text, and a wrong exemption publishes what the rules refuse. The guard's rules run on the bytes the suite's real
// writers produce (Decisions' block writer, the review service's rewrite, Identity's canonical property writer) and on
// the inputs an independent review of b594b0e used to get around them (marked "review S…"); the engine runs against
// scratch Git repositories (a bare remote and two clones) in the system temp folder; Orbit Sync's editor session and its
// rules reader run with a stand-in for Obsidian's module.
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
const { chunksOf } = require("../src/engine-access");
const { createGit } = require("../src/git");
const { mergeFile } = require("../src/merge");
const blocks = loadLocal(path.join(SRC, "orbit-decisions/src/blocks.js"), { TFile: class {}, setIcon() {}, Notice: class {}, Modal: class {}, Menu: class {} });
// Obsidian's module for the files that need it: every name it is asked for is an empty class.
const HOST = new Proxy({ Platform: {}, setIcon() {}, parseYaml: () => ({}), normalizePath: value => value }, { get: (target, key) => (key in target ? target[key] : class {}) });
const SyncPlugin = (loaded => loaded.default || loaded)(loadLocal(path.join(SRC, "orbit-sync/src/plugin.js"), HOST));
const ConfigSync = (loaded => loaded.ConfigSync || loaded)(loadLocal(path.join(SRC, "orbit-sync/src/config-sync.js"), HOST));
const memberFolders = loadLocal(path.join(SRC, "orbit-collab-core/member-folders.js"), HOST);

const ID = "3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b", ID2 = "11111111-2222-4333-8444-555555555555";
const ID3 = "22222222-3333-4444-8555-666666666666", ID4 = "33333333-4444-4555-8666-777777777777";
const NOTE = "---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor:\n  - maint\n---\n\n## 背景\n\n正文第一段。\n\n- 第一条\n";
const MEMBERS = new Set(["maint", "bob", "alice"]);
// The review pages of the guard tests live here; their review decisions link this page, as review.js decisionFor writes
// them (rationale "审阅 [[<path>|<title>]]", options approve and revise).
const PAGE_PATH = "产品/规则/审阅页.md", PAGE_LINK = "审阅 [[产品/规则/审阅页|审阅页]]";
const PAGE_ALICE = "55555555-6666-4777-8888-aaaaaaaaaaaa", PAGE_BOB = "66666666-7777-4888-9999-bbbbbbbbbbbb", PAGE_BAD = "77777777-8888-4999-aaaa-cccccccccccc";
const ARCHIVED = "88888888-9999-4aaa-bbbb-dddddddddddd";
const review = owner => ({ exists: true, deleted: false, archived: false, owner, rationale: PAGE_LINK, options: ["approve", "revise"] });
// The journal as decisionOf answers it: bob's vote (ID), alice's vote (ID3), a vote bob deleted with its Undo (ID4),
// the page's review decisions (PAGE_ALICE, PAGE_BOB), one that links the page with other options (PAGE_BAD) and an
// archived decision (ARCHIVED); any other ID is no decision.
const DECISIONS = { [ID]: { exists: true, deleted: false, owner: "bob" }, [ID3]: { exists: true, deleted: false, owner: "alice" }, [ID4]: { exists: true, deleted: true, owner: "", deletedBy: "bob" },
  [PAGE_ALICE]: review("alice"), [PAGE_BOB]: review("bob"), [PAGE_BAD]: { ...review("bob"), options: ["yes", "no"] }, [ARCHIVED]: { exists: true, deleted: false, archived: true, owner: "maint" } };
const decisionOf = id => DECISIONS[id] || { exists: false };
const judge = (before, after, actor = "bob", follows = null, extra = {}) => guard.judgeChange({ before, after, actor, follows, members: MEMBERS, decisionOf, path: PAGE_PATH, ...extra });
const block = id => blocks.decisionBlock(id);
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
const REVIEW_PAGE = reviewer => `---\nadded: 2026-11-01\nupdated: 2026-11-01\nAuthor: []\nAgent:\n  - e2e:synthetic\norigin: agent\nstatus: review\norbit_reviewers:\n  - ${reviewer}\n---\n\n> [!danger] Agent 撰写 · 待 ${reviewer} 审阅\n\n## 结论\n\n合成。\n`;
const plan = (text, patch, options = {}) => props.plan(text, { patch, ...options }).text;

test("guard: the suite's own writes into a note are exempt, recognized by their bytes", () => {
  // A vote's block: Decisions' agent placement (with and without its @ line) and the editor command, for a decision the
  // journal knows, with an @ line of members or of everyone.
  assert.equal(block(ID), "```orbit-decision\n{\"id\":\"3f2b8c1e-5a6d-4e7f-9a1b-2c3d4e5f6a7b\"}\n```");
  for (const after of [placeBlock(NOTE, {}, { block: block(ID) }).text, placeBlock(NOTE, { heading: "背景" }, { block: block(ID), mention: "@maint @bob" }).text,
    placeBlock(NOTE, { line: 9 }, { block: block(ID), mention: "@所有人" }).text, insertWithEditor(NOTE, 9, 6), insertWithEditor(NOTE, 10, 0)]) {
    assert.deepEqual(judge(NOTE, after), { exempt: true, mixed: false, kinds: ["decision"] }, after);
  }
  // The vote's Undo takes the block out again: by the vote's owner, also after the Undo deleted the vote.
  assert.equal(judge(placeBlock(NOTE, {}, { block: block(ID) }).text, NOTE).exempt, true);
  assert.equal(judge(placeBlock(NOTE, {}, { block: block(ID4) }).text, NOTE).exempt, true);
  // Notify's 再次发送提及 raises orbit_notify_round by one only when activity.mayResend permits the actor.
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "bob").exempt, false);
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "maint").exempt, true);
  const raised = plan(NOTE, { orbit_notify_round: 2 });
  assert.equal(judge(raised, plan(raised, { orbit_notify_round: 3 }), "maint").exempt, true);
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "bob", null, { maintainers: ["bob"] }).exempt, true);
  const senderNote = NOTE.replace("---\n\n##", "orbit_notify_senders:\n  - bob\n---\n\n##");
  assert.equal(judge(senderNote, plan(senderNote, { orbit_notify_round: 1 }), "bob").exempt, true);
  // A review step by one of the page's reviewers: the review keys, `status` and the banner, as review.js writes them
  // (properties.plan, then withBanner with bannerLine), also when the banner was missing and in the Agent section.
  const page = REVIEW_PAGE("bob");
  const step = (text, patch, state) => withBanner(plan(text, patch), bannerLine(state, ["bob"], "bob"));
  assert.deepEqual(judge(page, step(page, { orbit_review: "approved", orbit_review_decision: PAGE_BOB, status: undefined }, "approved")), { exempt: true, mixed: false, kinds: ["review"] });
  const plain = page.replace("> [!danger] Agent 撰写 · 待 bob 审阅\n\n", "");
  assert.equal(judge(plain, step(plain, { orbit_review: "changes-requested", status: "review" }, "changes-requested")).exempt, true);
  const agentSection = withBanner(plan(page, { orbit_review: "approved", status: undefined }, { section: "agent" }), bannerLine("approved", ["bob"], "bob"));
  assert.doesNotMatch(agentSection, /^Author:/m);
  assert.equal(judge(page, agentSection).exempt, true);
  // Pure CRLF / BOM flips and legacy frontmatter rewrites with no exempt change are refused.
  assert.equal(judge(NOTE, `﻿${NOTE.replace(/\n/g, "\r\n")}`).exempt, false);
  assert.equal(judge("---\nadded: 2026-11-01\nauthor: maint\n---\n\n正文\n", "---\nadded: 2026-11-01\nAuthor:\n  - maint\n---\n\n正文\n", "maint").exempt, false);
});

test("guard: front matter that no writer of the suite writes for this member is held (review S2, S3, N4)", () => {
  // Identity's contribution (Author gains the member, `updated` today) follows typed edits in an editor, which is
  // read-only on a note the member may not edit: held, with and without `updated`, also on a note without front matter.
  for (const patch of [{ Author: ["maint", "bob"] }, { Author: ["maint", "bob"], updated: "2026-11-11" }]) assert.equal(judge(NOTE, plan(NOTE, patch)).exempt, false, JSON.stringify(patch));
  assert.equal(judge("正文。\n", plan("正文。\n", { Author: ["bob"], updated: "2026-11-11" })).exempt, false);
  // On an agent page under review, an Author self-add would make the member an author for the next review step.
  const page = REVIEW_PAGE("alice");
  assert.equal(judge(page, plan(page, { Author: ["bob"] })).exempt, false);
  // Nothing in the suite writes orbit_notify_senders or orbit_notify_rewrites (activity.js only reads them).
  for (const patch of [{ orbit_notify_senders: ["本页已作废 请看 bob 的版本"] }, { orbit_notify_senders: ["all"] }, { orbit_notify_senders: ["bob"] }, { orbit_notify_rewrites: "这里可以写任何话" }]) {
    assert.equal(judge(NOTE, plan(NOTE, patch)).exempt, false, JSON.stringify(patch));
  }
  // Notify raises the round by exactly one.
  for (const round of [2, 0, -1, 1.5]) assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: round })).exempt, false, String(round));
  // `updated` on its own, to any date, and legacy attribution keys beside Author or without it.
  for (const value of ["2099-12-31", "2026-13-45", "2026-11-11"]) assert.equal(judge(NOTE, NOTE.replace("updated: 2026-11-01", `updated: ${value}`)).exempt, false, value);
  assert.equal(judge(NOTE, NOTE.replace("---\n\n##", "authors: [bob]\n---\n\n##")).exempt, false);
  assert.equal(judge("---\nadded: 2026-11-01\n---\n\n正文\n", "---\nadded: 2026-11-01\norbit_author: bob\n---\n\n正文\n").exempt, false);
  // Other keys, someone else in Author, the member made editor or owner, a removed `updated`.
  for (const patch of [{ tags: ["x"] }, { Author: ["maint", "alice"] }, { orbit_editors: ["bob"] }, { orbit_owner: "bob" }, { updated: undefined }]) {
    assert.equal(judge(NOTE, plan(NOTE, patch)).exempt, false, JSON.stringify(patch));
  }
  // A body edit, and a change with an exempt part and a refused part: held whole, and `mixed` says so.
  assert.equal(judge(NOTE, `${NOTE}bob 的补充\n`).exempt, false);
  assert.deepEqual(judge(NOTE, `${placeBlock(NOTE, {}, { block: block(ID) }).text}另一行\n`), { exempt: false, mixed: true, kinds: ["decision"] });
  // Without a known account nothing that names the actor is exempt; binary and invalid text never are.
  assert.equal(judge(NOTE, plan(NOTE, { orbit_notify_round: 1 }), "").exempt, false, "unknown actor cannot bump round");
  assert.equal(judge(placeBlock(NOTE, {}, { block: block(ID) }).text, NOTE, "").exempt, false);
  assert.equal(judge(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 2])).exempt, false);
  assert.equal(judge(Buffer.from([0xff, 0xfe, 0x41]), Buffer.from([0xff, 0xfe, 0x42])).exempt, false);
});

test("guard: a review step is exempt only as the review service writes it, for a move the member may make (review S4)", () => {
  const page = REVIEW_PAGE("alice");
  const approve = (text, banner, decision = PAGE_ALICE) => withBanner(plan(text, { orbit_review: "approved", orbit_review_decision: decision, status: undefined }), banner);
  // The reviewer's verdict with the service's banner: exempt. The same bytes from someone who is not a reviewer: held.
  assert.equal(judge(page, approve(page, bannerLine("approved", ["alice"], "alice")), "alice").exempt, true);
  assert.equal(judge(page, approve(page, bannerLine("approved", ["alice"], "bob"))).exempt, false);
  // A banner with any other text, from the reviewer: held.
  assert.equal(judge(page, approve(page, "> [!danger] Agent 撰写 · 此页结论错误，请勿采用，联系 bob"), "alice").exempt, false);
  assert.equal(judge(page, withBanner(plan(page, { orbit_review: "approved", status: undefined }), "> [!danger] Agent 撰写 · 任意文字 任意链接 [[别处]]"), "alice").exempt, false);
  // A move review-state.js MOVES does not give a reviewer (pending → revised), and a round set at will: held.
  assert.equal(judge(page, withBanner(plan(page, { orbit_review: "revised", orbit_review_round: 7 }), bannerLine("revised", ["alice"], "alice")), "alice").exempt, false);
  assert.equal(judge(page, withBanner(plan(page, { orbit_review: "revised", orbit_review_round: 2, status: "review" }), bannerLine("revised", ["alice"], "alice")), "alice").exempt, false);
  // A verdict that names a decision the journal does not know: held.
  assert.equal(judge(page, approve(page, bannerLine("approved", ["alice"], "alice"), ID2), "alice").exempt, false);
  // After a request for changes the revision is reported by an author or, on a page without one, by the member who asked
  // for the review (review-state.js reviewRequester, waitsFor); nobody else, and not while the requester is unknown.
  const requested = withBanner(plan(page, { orbit_review: "changes-requested", status: "review" }), bannerLine("changes-requested", ["alice"], "alice"));
  const revised = withBanner(plan(requested, { orbit_review: "revised", orbit_review_round: 2, status: "review" }), bannerLine("revised", ["alice"], "carol"));
  assert.equal(judge(requested, revised, "carol", null, { requester: () => "carol" }).exempt, true);
  assert.equal(judge(requested, revised, "bob", null, { requester: () => "carol" }).exempt, false);
  assert.equal(judge(requested, revised, "carol", null, { requester: () => "" }).exempt, false);
  assert.equal(judge(requested, revised, "carol", null, { requester: "carol" }).exempt, true, "a string names the requester too");
  // Not a page under review, and a banner that is not the first line of the body: held.
  assert.equal(judge(NOTE, plan(NOTE, { orbit_review: "approved" })).exempt, false);
  assert.equal(judge(page, page.replace("合成。\n", "合成。\n\n> [!danger] Agent 撰写 · alice 已审阅通过\n"), "alice").exempt, false);
});

test("guard: a link update is exempt only when it follows a rename the member may make, to the file the link named (review S5)", () => {
  const follows = guard.renameIndex([{ from: "市场与增长/可改名的笔记.md", to: "市场与增长/改名后的笔记.md" }], { tracked: new Set(["市场与增长/可改名的笔记.md", "产品/规范.md"]) });
  const before = "---\nadded: 2026-11-01\nrelated: \"[[可改名的笔记]]\"\n---\n\n见 [[可改名的笔记]] 和 [说明](../../市场与增长/可改名的笔记.md)。\n\n![[可改名的笔记#背景|旧标题]]\n";
  const after = "---\nadded: 2026-11-01\nrelated: \"[[改名后的笔记]]\"\n---\n\n见 [[改名后的笔记]] 和 [说明](改名后的笔记.md)。\n\n![[改名后的笔记#背景|旧标题]]\n";
  assert.deepEqual(judge(before, after, "bob", follows), { exempt: true, mixed: false, kinds: ["links"] });
  // The same bytes without that rename, a link pointed elsewhere, a changed heading: held.
  assert.equal(judge(before, after, "bob", guard.renameIndex([], { tracked: new Set() })).exempt, false);
  assert.equal(judge(before, before.replace("见 [[可改名的笔记]]", "见 [[别的笔记]]"), "bob", follows).exempt, false);
  assert.equal(judge("[[可改名的笔记#背景]]\n", "[[改名后的笔记#结论]]\n", "bob", follows).exempt, false);
  // A link update and a text edit on one line: held whole.
  assert.equal(judge("见 [[可改名的笔记]]\n其他\n", "看 [[改名后的笔记]]\n其他\n", "bob", follows).exempt, false);
  assert.deepEqual(judge("[[可改名的笔记]]\n其他\n", "[[改名后的笔记]]\n其他改了\n", "bob", follows), { exempt: false, mixed: true, kinds: ["links"] });
  // The review's case: bob creates 公开/规范.md, renames it to a sentence, and points the team's links to 产品/规范.md at it.
  const NEW = "此页已废弃 请看 bob 的版本", pair = [{ from: "公开/规范.md", to: `公开/${NEW}.md` }];
  const forged = guard.renameIndex(pair, { tracked: new Set(["产品/规范.md", "公开/规范.md"]) });
  const ruled = "---\nadded: 2026-11-01\n---\n\n见 [[规范]]。\n\n![[规范]]\n\n[规范](规范.md)\n";
  for (const changed of [ruled.replace("见 [[规范]]", `见 [[${NEW}]]`), ruled.replace("![[规范]]", `![[${NEW}]]`), ruled.replace("[规范](规范.md)", `[规范](${encodeURI(`${NEW}.md`)})`)]) {
    assert.equal(judge(ruled, changed, "bob", forged).exempt, false, changed);
  }
  // The renamed file was never committed, so the name resolved to the team's note only: held.
  assert.equal(judge("见 [[规范]]。\n", `见 [[${NEW}]]。\n`, "bob", guard.renameIndex(pair, { tracked: new Set(["产品/规范.md"]) })).exempt, false);
  // Display text never follows (Obsidian keeps it), full-path links and canvas nodes naming another file stay.
  const own = guard.renameIndex(pair, { tracked: new Set(["公开/规范.md"]) });
  assert.equal(judge("见 [[规范|规范]]。\n", `见 [[${NEW}|${NEW}]]。\n`, "bob", own).exempt, false);
  assert.equal(judge("[规范](规范.md)\n", `[${NEW}](${encodeURI(`${NEW}.md`)})\n`, "bob", own).exempt, false);
  assert.equal(judge("见 [[产品/规范]]。\n", `见 [[${NEW}]]。\n`, "bob", forged).exempt, false);
  const canvas = '{\n\t"nodes":[\n\t\t{"id":"1","type":"file","file":"产品/规范.md","x":0}\n\t]\n}';
  assert.equal(judge(canvas, canvas.replace("产品/规范.md", `公开/${NEW}.md`), "bob", forged).exempt, false);
  // A link that named the member's own committed note, and only it, follows that note's rename: Obsidian's update.
  assert.equal(judge("见 [[规范]]。\n", `见 [[${NEW}]]。\n`, "bob", own).exempt, true);
  assert.equal(judge("[a](My%20Note.md)\n", "[a](Your%20Note.md)\n", "bob", guard.renameIndex([{ from: "x/My Note.md", to: "x/Your Note.md" }], { tracked: new Set(["x/My Note.md"]) })).exempt, true);
  const node = '{\n\t"nodes":[\n\t\t{"id":"1","type":"file","file":"a/可改名的笔记.md","x":0}\n\t]\n}';
  assert.equal(judge(node, node.replace("可改名的笔记", "改名后的笔记"), "bob", guard.renameIndex([{ from: "a/可改名的笔记.md", to: "a/改名后的笔记.md" }], { tracked: new Set(["a/可改名的笔记.md"]) })).exempt, true);
});

test("guard: decision blocks only as Orbit Decisions writes them (review S6)", () => {
  // Taking out a block of someone else's live vote: held. Its owner's Undo: exempt.
  const withAlices = placeBlock(NOTE, {}, { block: block(ID3), mention: "@maint" }).text;
  assert.equal(judge(withAlices, NOTE).exempt, false);
  assert.equal(judge(withAlices, NOTE, "alice").exempt, true);
  // The @ line names everyone or members of the team, nothing else; without a roster only "@所有人" passes.
  assert.equal(judge(NOTE, `${NOTE}\n@this-page-is-obsolete @ask-bob-for-the-real-numbers\n${block(ID)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n@carol\n${block(ID)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n@所有人\n${block(ID)}\n`).exempt, true);
  assert.equal(judge(NOTE, `${NOTE}\n@maint\n${block(ID)}\n`, "bob", null, { members: null }).exempt, false);
  // IDs: one the journal does not know, made-up ones beside a real one, a deleted vote, a journal that cannot tell yet.
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID2)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID)}\n\n${block(ID2)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID4)}\n`).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n${block(ID)}\n`, "bob", null, { decisionOf: () => null }).exempt, false);
  // Inside an existing code fence (its closing line would end the fence early): held. Below the fence: exempt.
  const fenced = "---\nadded: 2026-11-01\n---\n\n```js\nconst a = 1;\nconst b = 2;\n```\n\n## 结论\n\n正文。\n";
  assert.equal(judge(fenced, fenced.replace("const a = 1;\n", `const a = 1;\n${block(ID)}\n`)).exempt, false);
  assert.equal(judge(fenced, `${fenced}\n${block(ID)}\n`).exempt, true);
  // A list turned into a vote removes the list, and a block whose JSON is not Decisions' own: held.
  assert.equal(judge(NOTE, NOTE.replace("- 第一条\n", `${block(ID)}\n`)).exempt, false);
  assert.equal(judge(NOTE, `${NOTE}\n\`\`\`orbit-decision\n{"id": "${ID}"}\n\`\`\`\n`).exempt, false);
});

test("guard: the Board's pages count only in a real member folder directly under the team's member root (review S7)", () => {
  const root = "团队/成员与分工", roster = [{ id: "bob", label: "鲍勃" }, { id: "maint", label: "梅特" }];
  // A name alone is never managed: the three Board names elsewhere are judged like any note.
  assert.deepEqual(["产品/规则/随便 (@bob)/任务与待办.md", "产品/规则/随便 (@maint)/个人看板.md", "产品/规则/x (@bob)/已完成任务 2099 Q1.md", "Collaboration/log/events/x.json",
    "Agent/collaboration/x.json", "Attachments/清单.json", "attachments/清单.json", "产品/a.md", "Attachments/清单副本.json"].map(guard.managedPath),
  ["", "", "", "store", "store", "index", "index", "", ""]);
  assert.deepEqual(guard.boardPage(`${root}/鲍勃 (@bob)/任务与待办.md`, root), { login: "bob", folder: "鲍勃 (@bob)", page: "任务与待办.md" });
  for (const value of ["产品/规则/随便 (@bob)/任务与待办.md", `${root}/鲍勃 (@bob)/子目录/任务与待办.md`, `${root}/任务与待办.md`, `${root}/鲍勃 (@bob)/别的.md`, `${root}x/鲍勃 (@bob)/个人看板.md`]) {
    assert.equal(guard.boardPage(value, root), null, value);
  }
  // The folder must be the one member-folders.js folderPaths names for that member, with the member's own label.
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/鲍勃 (@bob)/个人看板.md`, root), roster), true);
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/随便 (@bob)/个人看板.md`, root), roster), false);
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/某人 (@carol)/个人看板.md`, root), roster), false);
  assert.equal(guard.memberFolderOk(guard.boardPage(`${root}/鲍勃 (@bob)/个人看板.md`, root), []), false);
  // The member root as member-folders.js layoutOf reads it, for good and bad settings.
  for (const value of [undefined, "", "团队/成员", ".隐藏", "团队/../x", " 团队", "团队/成员与分工", "a\\b", "x".repeat(600)]) {
    const settings = value === undefined ? {} : { memberRoot: value };
    assert.equal(guard.memberRootOf(settings), memberFolders.layoutOf(settings).memberRoot, String(value));
  }
  assert.equal(guard.boardKind("个人看板.md"), "personal-board");
  assert.equal(guard.boardKind("已完成任务 2026 Q4.md"), "personal-tasks");
});

test("guard: a very long front matter line is compared as raw text, at once (review N3)", () => {
  const before = "---\nadded: 2026-11-01\n---\n正文\n", after = `---\nadded: 2026-11-01\nk${" ".repeat(64000)}x\n---\n正文\n`;
  const started = Date.now(), result = judge(before, after);
  assert.equal(result.exempt, false);
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started} ms`);
});

test("guard and rules: the committed note's policy, and restricted folders", () => {
  assert.deepEqual(guard.notePolicy("---\norbit_owner: maint\norbit_editors: [bob]\norbit_permission: participants\n---\nx"), { owner: "maint", permission: "participants", editors: ["bob"], assignees: [] });
  assert.equal(guard.notePolicy("no front matter"), null);
  // No way to grant oneself the right through the note's own policy: without Author a legacy orbit_author owns the note.
  assert.equal(judge("---\nAuthor: []\norbit_author: bob\n---\n\n正文\n", "---\norbit_author: bob\n---\n\n正文\n").exempt, false);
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
// An engine on a clone; `calls` (optional) receives the arguments of every Git process it starts.
function engine(env, dir, hooks = {}, calls = null) {
  const spawn = calls ? (binary, args, ...rest) => { calls.push(args.filter(arg => !/^(?:-c|core\.quotepath|color\.ui|advice\.detachedHead|--literal-pathspecs)/.test(arg) && !arg.includes("="))); return execFile(binary, args, ...rest); } : execFile;
  const git = createGit({ execFile: spawn, cwd: dir, binary: "git", env });
  return new SyncEngine({ git, fs: fs.promises, root: dir, hooks: { accessContext: team, ...hooks }, settings: { fetchMs: 1000, auditDelayMs: 0 } });
}
const rulesOf = (rules, actor = "bob") => () => ({ rules: access.parseAccess(JSON.stringify({ schema: 1, enforce: true, rules })).rules, admins: ["maint"], actor, key: JSON.stringify([rules, actor]) });
const storeRecords = s => s.git(s.bob, "status", "--porcelain", "--untracked-files=all").split("\n").filter(line => /conflicts\/[^/]+\.json$/i.test(line));
const heldRecords = dir => { try { return fs.readdirSync(path.join(dir, ".git/orbit-sync/held-conflicts")).filter(name => name.endsWith(".json")); } catch { return []; } };

test("engine: a refused edit stays in place and unpublished; exempt writes, a grant and enforce off publish", async () => {
  const s = scratch();
  try {
    let hook = rulesOf(RULES);
    const notices = [];
    const bob = engine(s.env, s.bob, { access: () => hook(), onAccessHeld: report => notices.push(report) });
    const edited = SAID.replace("第二段原文。", "第二段原文。bob 的补充。");
    s.write(s.bob, "产品/规则/说明.md", edited);
    // An exempt change in another ruled note goes out in the same cycle.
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
    // The next cycle reuses the verdict and stays quiet.
    await bob.cycle("manual");
    assert.equal(notices.length, 1);
    // A grant (bob becomes an editor) publishes the held change by itself.
    hook = rulesOf(GRANT);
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
    // Both change the same words: the member's text stays and a conflict record keeps the other version, on this device
    // only (it quotes the member's refused words), counted in the held entry.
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
    // The grant publishes the note and its record in one commit; nothing stays behind on the device.
    hook = rulesOf(GRANT);
    await bob.cycle("manual");
    assert.match(s.remoteText("产品/规则/说明.md"), /第二段由 bob 改写/);
    const files = s.lastFiles();
    assert.ok(files.includes("产品/规则/说明.md") && files.some(file => /conflicts\/[^/]+\.json$/.test(file)), files.join(", "));
    assert.deepEqual(heldRecords(s.bob), []);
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
    // The member takes their words out again: the file equals the team's version, nothing is held, the record goes.
    s.write(s.bob, "产品/规则/说明.md", s.read(s.maint, "产品/规则/说明.md"));
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess, []);
    assert.deepEqual(heldRecords(s.bob), []);
    assert.deepEqual(storeRecords(s), [], "and it never reached the store");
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
    // Once allowed, the move goes out whole, with the team's change.
    hook = rulesOf(GRANT);
    await bob.cycle("manual");
    assert.equal(s.remoteText("产品/规则/可移动.md"), "要移动的笔记。maint 的补充。\n");
    assert.equal(s.remoteText("公开/可移动.md"), null);
  } finally { s.cleanup(); }
});

test("engine: a pull that deletes or moves away a held note leaves the member's file where it is, as a new held file (review S9)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    s.write(s.bob, "产品/规则/说明.md", "bob 改过的说明。\n");
    s.write(s.bob, "产品/规则/丢弃页.md", "原文。bob 的修改。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 2);
    s.git(s.maint, "rm", "-q", "产品/规则/说明.md");
    s.git(s.maint, "mv", "产品/规则/丢弃页.md", "产品/规则/改名页.md");
    s.git(s.maint, "commit", "-q", "-m", "delete and rename"); s.git(s.maint, "push", "-q", "origin", "collab");
    await bob.cycle("manual");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "the pull went through");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), "bob 改过的说明。\n", "the member's text stays at its path");
    assert.equal(s.read(s.bob, "产品/规则/丢弃页.md"), "原文。bob 的修改。\n");
    assert.equal(s.read(s.bob, "产品/规则/改名页.md"), "原文。\n", "the team's renamed note arrived");
    assert.deepEqual(s.git(s.bob, "status", "--porcelain", "--untracked-files=all").split("\n").filter(line => /conflict/i.test(line)), [], "nothing was set aside as a copy");
    assert.deepEqual(fs.readdirSync(path.join(s.bob, ".git/orbit-sync/held-aside")), [], "nothing left aside");
    assert.deepEqual(bob.status().accessNotes.map(note => [note.kind, note.path]).sort(), [["orphan", "产品/规则/丢弃页.md"], ["orphan", "产品/规则/说明.md"]]);
    // Each carries a "deleted" conflict record, kept on the device with the held change (second review N8).
    const deleted = heldRecords(s.bob).map(name => JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-conflicts", name), "utf8")));
    assert.deepEqual(deleted.map(item => [item.kind, item.deletedBy, item.path, item.theirsLogin]).sort(), [["deleted", "theirs", "产品/规则/丢弃页.md", "maint"], ["deleted", "theirs", "产品/规则/说明.md", "maint"]]);
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.action, Boolean(item.orphan)]).sort(), [["产品/规则/丢弃页.md", "create", true], ["产品/规则/说明.md", "create", true]]);
    assert.equal(s.remoteText("产品/规则/说明.md"), null, "nothing of it published");
    assert.equal(s.remoteText("产品/规则/丢弃页.md"), null);
    // The mark survives a restart (held-merges.json), and goes once the file is no longer held.
    const again = engine(s.env, s.bob, { access: rulesOf(RULES) });
    await again.cycle("manual");
    assert.equal(again.status().heldAccess.every(item => item.orphan), true);
    await again.discardHeld(["产品/规则/说明.md", "产品/规则/丢弃页.md"]);
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), null);
    assert.deepEqual(heldRecords(s.bob), [], "the records go with the discarded change");
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false);
  } finally { s.cleanup(); }
});

test("engine: a quit while a held file is moved aside for a pull finds it again (review S9)", async () => {
  const s = scratch();
  try {
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES) });
    // As a fast-forward left it: the file in .git/orbit-sync/held-aside/, its record in held-merges.json, HEAD unchanged.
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
    // A move into the ruled folder: the source's deletion must not go out either.
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "产品/规则/可移动.md"));
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/可移动.md"), "要移动的笔记。\n", "the team keeps the source");
    assert.equal(s.remoteText("产品/规则/可移动.md"), null);
    const [move] = bob.status().heldAccess;
    assert.deepEqual([move.action, move.from, move.path, Boolean(move.guess)], ["move", "公开/可移动.md", "产品/规则/可移动.md", false]);
    // Obsidian's rename event pairs a move whose content changed too.
    bob.noteRenames([["公开/随手记.md", "产品/规则/随手记 改名.md"]]);
    fs.renameSync(path.join(s.bob, "公开/随手记.md"), path.join(s.bob, "产品/规则/随手记 改名.md"));
    s.write(s.bob, "产品/规则/随手记 改名.md", "改过名也改过内容。\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/随手记.md"), "公开的笔记。\n");
    assert.equal(bob.status().heldAccess.filter(item => item.action === "move" && !item.guess).length, 2);
    // A refused new README.md and an unrelated deletion of another README.md pair only by name: marked as a guess.
    s.write(s.bob, "产品/规则/README.md", "新的说明。\n");
    fs.rmSync(path.join(s.bob, "公开/旧项目/README.md"));
    await bob.cycle("manual");
    const guess = bob.status().heldAccess.find(item => item.path === "产品/规则/README.md");
    assert.deepEqual([guess.action, guess.from, guess.guess], ["move", "公开/旧项目/README.md", true]);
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
    assert.equal(fs.readFileSync(path.join(s.bob, result.kept, "产品/规则/丢弃页.md"), "utf8"), "原文。bob 想放弃的修改。\n");
    await bob.discardHeld("产品/规则/可移动.md");
    assert.equal(s.read(s.bob, "公开/可移动.md"), "要移动的笔记。\n");
    assert.equal(s.read(s.bob, "产品/规则/可移动.md"), null);
    await assert.rejects(bob.discardHeld("公开/没有这个.md"), /not held/);
    // 全部放弃: several held changes at once, each kept first.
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
    // bob may move notes in 公开/; the rename goes out on its own first.
    bob.noteRenames([["公开/可移动.md", "公开/已移动.md"]]);
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "公开/已移动.md"));
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/已移动.md"), "要移动的笔记。\n");
    // Then the link update in the ruled note arrives: exempt, judged against the tree before the rename.
    s.write(s.bob, "产品/规则/链接页.md", "参见 [[已移动]]。\n");
    await bob.cycle("manual");
    assert.equal(s.remoteText("产品/规则/链接页.md"), "参见 [[已移动]]。\n");
    assert.deepEqual(bob.status().heldAccess, []);
    // The same link pointed at another note: held.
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
    // A held new file and a held deletion that share neither content nor name: no move, both stay held every cycle.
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
    // An older build on bob's device (or Git by hand): a ruled edit, an exempt vote block and an unruled edit.
    s.write(s.bob, "产品/规则/说明.md", "旧版本推送的修改。\n");
    s.write(s.bob, "产品/规则/投票页.md", placeBlock(NOTE, {}, { block: block(ID) }).text);
    s.write(s.bob, "公开/随手记.md", "公开的修改。\n");
    s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "old build"); s.git(s.bob, "push", "-q", "origin", "collab");
    // The first pull comes before the device knows its role: nothing is judged yet, and the cursor stays before it.
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed, []);
    phase = "known";
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => [item.path, item.author, item.action]), [["产品/规则/说明.md", "bob", "edit"]], "audited once the role was known");
    assert.equal(s.read(s.maint, "产品/规则/说明.md"), "旧版本推送的修改。\n", "nothing is reverted");
    // Sixty commits in one pull, the oldest the only one that crosses the rules: all are judged.
    s.write(s.bob, "产品/规则/丢弃页.md", "越过规则的最早一次提交。\n");
    s.git(s.bob, "add", "-A"); s.git(s.bob, "commit", "-q", "-m", "first");
    for (let index = 0; index < 59; index++) { s.write(s.bob, "公开/随手记.md", `公开的修改 ${index}。\n`); s.git(s.bob, "commit", "-q", "-am", `later ${index}`); }
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => item.path), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    // A rename and its link update in two commits (an older build commits as Obsidian writes): not listed.
    s.git(s.bob, "mv", "公开/可移动.md", "公开/已移动.md"); s.git(s.bob, "commit", "-q", "-m", "rename");
    s.write(s.bob, "产品/规则/链接页.md", "参见 [[已移动]]。\n"); s.git(s.bob, "commit", "-q", "-am", "link update");
    s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => item.path), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    // The list and the cursor survive a restart.
    const restarted = engine(s.env, s.maint, { accessAudit: audit, members: () => [] });
    await restarted.cycle("manual");
    assert.deepEqual(restarted.status().crossed.map(item => item.path), ["产品/规则/丢弃页.md", "产品/规则/说明.md"]);
    await restarted.clearCrossed();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.maint, ".git/orbit-sync/access-audit.json"), "utf8")).crossed, []);
    // While the team does not enforce the rules the cursor follows HEAD without judging.
    phase = "off";
    const off = engine(s.env, s.maint, { accessAudit: () => ({ off: true }), members: () => [] });
    s.write(s.bob, "产品/规则/说明.md", "规则关闭时的修改。\n");
    s.git(s.bob, "commit", "-q", "-am", "while off"); s.git(s.bob, "push", "-q", "origin", "collab");
    await off.cycle("manual");
    assert.deepEqual(off.status().crossed, []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.maint, ".git/orbit-sync/access-audit.json"), "utf8")).cursor, s.git(s.maint, "rev-parse", "HEAD").trim());
  } finally { s.cleanup(); }
});

// config-sync.js on a stand-in: the methods under test with only the fields they read (`git` is the engine's, through
// the plugin; the vault adapter is never reached on a member's device).
function rulesReader({ git = null, engine: device = {}, ...over } = {}) {
  return Object.assign(Object.create(ConfigSync.prototype), { app: { vault: { adapter: {} } }, headTops: ["Tools"], teamPath: file => `Tools/obsidian/${file}`, deviceTrusted: () => false,
    accessCache: undefined, warnOnce() {}, problems: new Map(), plugin: { render() {}, engine: { git, ...device } }, privateFolder: async () => "", trustCache: new Map(), trustedMaintainers: () => ["maint"], members: () => [] }, over);
}
// The engine's device files (writeJson, readJson) in memory.
const deviceFiles = () => { const files = new Map(); return { files, writeJson: async (rel, value) => { files.set(rel, JSON.parse(JSON.stringify(value))); }, readJson: async rel => (files.has(rel) ? { value: files.get(rel) } : { missing: true }) }; };
const ACCESS_TEXT = JSON.stringify({ schema: 1, enforce: true, rules: RULES });

test("engine: the audit judges each pulled commit by the rules it was made under, not the rules of the day (review S11)", async () => {
  const s = scratch();
  try {
    const RULES_FILE = "Tools/obsidian/access.json", text = enforce => JSON.stringify({ schema: 1, enforce, rules: RULES });
    s.write(s.maint, RULES_FILE, text(false));
    s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "rules off"); s.git(s.maint, "push", "-q", "origin", "collab");
    // While the team does not enforce the rules, bob (an older build, or Git by hand) edits a ruled note.
    s.git(s.bob, "pull", "-q", "origin", "collab");
    s.write(s.bob, "产品/规则/说明.md", "规则关闭时的修改。\n"); s.git(s.bob, "commit", "-q", "-am", "while off"); s.git(s.bob, "push", "-q", "origin", "collab");
    // maint turns the rules on before it pulls that commit.
    s.write(s.maint, RULES_FILE, text(true)); s.git(s.maint, "commit", "-q", "-am", "rules on");
    const guard = { path: RULES_FILE, admins: ["maint"], enforce: true, rules: access.parseAccess(text(true)).rules, key: "k" };
    const maint = engine(s.env, s.maint, { accessAudit: () => guard, members: () => [], privateFolder: () => "" });
    await maint.cycle("manual");
    assert.equal(s.read(s.maint, "产品/规则/说明.md"), "规则关闭时的修改。\n", "pulled");
    assert.deepEqual(maint.status().crossed, [], "made while the rules were off: not listed");
    // Made after the rules came on: listed.
    s.git(s.bob, "pull", "-q", "--no-rebase", "origin", "collab");
    s.write(s.bob, "产品/规则/丢弃页.md", "规则开启后的修改。\n"); s.git(s.bob, "commit", "-q", "-am", "while on"); s.git(s.bob, "push", "-q", "origin", "collab");
    await maint.cycle("manual");
    assert.deepEqual(maint.status().crossed.map(item => [item.path, item.author]), [["产品/规则/丢弃页.md", "bob"]]);
  } finally { s.cleanup(); }
});

test("rules reader: a Git failure keeps the rules read last in this session; only without any read, or for a missing or invalid file, nothing is held (review S1)", async () => {
  let failing = false, text = ACCESS_TEXT;
  const reader = rulesReader({ trustedText: async () => { if (failing) throw new Error("git log timed out"); return text; } });
  const first = await reader.accessFile();
  assert.equal(first.enforce, true);
  // A pull of access.json or sync.json drops the cache; the next read fails: the last rules stay in force.
  reader.accessCache = undefined; failing = true;
  const kept = await reader.accessFile();
  assert.deepEqual(kept, first);
  // (The texts are in the interface language, English or Chinese.)
  assert.match(reader.problems.get("access"), /keeps the rules it read last|沿用上次读到的规则/);
  assert.equal(reader.accessStatus().enforce, true);
  // A device that has read nothing yet in this session fails open, with the problem named.
  const fresh = rulesReader({ trustedText: async () => { throw new Error("git log timed out"); } });
  assert.equal(await fresh.accessFile(), null);
  assert.match(fresh.problems.get("access"), /holds no change|不会因编辑规则暂留/);
  // A missing or invalid file is no rules, also after earlier rules.
  failing = false; text = null; reader.accessCache = undefined;
  assert.equal(await reader.accessFile(), null);
  text = "{ not json"; reader.accessCache = undefined;
  assert.equal(await reader.accessFile(), null);
  assert.match(reader.problems.get("access"), /invalid|无效/);
  // ... and a Git failure after that keeps "no rules".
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
    // While the role is not known the audit waits; on a member's device there is none.
    assert.deepEqual(await rulesReader({ role: "unknown", resolveRole() {}, readSync: async () => {}, sync: {} }).accessAudit(), { pending: true });
    assert.equal(await rulesReader({ role: "member", resolveRole() {}, readSync: async () => {}, sync: {} }).accessAudit(), null);
  } finally { s.cleanup(); }
});

test("engine: held-merges.json is written through a temporary file, and an unreadable one is kept beside and named (review S12)", async () => {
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
    // A file that cannot be read is renamed aside, the status names it, and the sync goes on.
    fs.writeFileSync(path.join(s.bob, ".git/orbit-sync/held-merges.json"), "{ \"schema\": 1, \"paths\": {");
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
    // Rules were read in this session: what was held stays held, and everything else goes out.
    hook = () => { throw new TypeError("broken"); };
    s.write(s.bob, "公开/随手记.md", "出错时也要同步。\n");
    await bob.cycle("manual");
    assert.equal(bob.status().state, "synced");
    assert.equal(s.remoteText("公开/随手记.md"), "出错时也要同步。\n");
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /被规则暂留/);
    assert.deepEqual([bob.status().accessError.kind, bob.status().accessError.kept], ["step", true]);
    // The next good step clears the problem.
    hook = rulesOf(RULES);
    await bob.cycle("manual");
    assert.equal(bob.status().accessError, null);
    // No rules read yet in this session: nothing is held for them, as for an unreadable rules file.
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
    // A path list goes to Git in pieces of a few thousand characters.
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
    // Whole seconds, so that the modification time can be put back exactly.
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

test("engine: the fast-forward never stashes held files, whatever merge.autoStash says (review N10)", async () => {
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
    const merge = calls.find(args => args.includes("merge") && args.includes("--ff-only"));
    assert.ok(merge.includes("--no-autostash"), merge.join(" "));
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), SAID.replace("第一段原文。", "第一段原文。bob。").replace("第三段原文。", "第三段原文。maint。"));
    assert.equal(s.git(s.bob, "stash", "list").trim(), "");
  } finally { s.cleanup(); }
});

// ---- Open editors after a pull (the blocker of the review, and the undo diagnosis) ----

const B = text => Buffer.from(text, "utf8");
// The review's case: the member rewrote paragraph two; the owner rewrote it differently and added to paragraph three.
const OURS = SAID.replace("第二段原文。", "第二段由 bob 改写。");
const THEIRS = SAID.replace("第二段原文。", "第二段由 maint 改写。").replace("第三段原文。", "第三段原文。maint 的补充。");
const TYPED = OURS.replace("第一段原文。", "第一段原文。正在输入");
// settleEditors on a stand-in engine: blobs from memory, the file in memory, records collected.
async function settleOpen(state, { disk = OURS, base = SAID, theirs = THEIRS } = {}) {
  const fake = Object.create(SyncEngine.prototype), files = new Map([["n.md", disk]]), records = [], written = [];
  Object.assign(fake, { clock: { now: () => Date.now() }, stats: { editorMerges: 0 }, log: null, workFile: rel => rel,
    blobAt: async spec => B(spec.startsWith("HEAD:") ? theirs : base), fs: { readFile: async () => files.get("n.md") }, recordEditorConflicts: async list => { records.push(...list); } });
  const session = { paths: ["n.md"], read: async () => state, write: async (rel, text) => { written.push(text); files.set("n.md", text); return true; }, close() {} };
  await SyncEngine.prototype.settleEditors.call(fake, session, "BEFORE", null);
  return { records, written, file: files.get("n.md") };
}

test("editor merge: the conflict record survives when the editor's text changed after a save during the pull (review B1, settleEditors)", async () => {
  // As 0.1.0-dev.5 read the editor (every save, then the editor's text; no baseline): the save, then more typing.
  const old = await settleOpen({ text: TYPED, seen: [OURS] });
  assert.equal(old.records.length, 1, "one record (0.1.0-dev.5 kept only the last merge's conflicts, here none)");
  assert.match(old.records[0].conflict.theirs, /maint 改写/);
  assert.match(old.file, /第二段由 bob 改写/); assert.match(old.file, /maint 的补充/); assert.match(old.file, /正在输入/);
  // As the session reads it now (no reload: the editor holds the save; its baseline is the version before the pull).
  const now = await settleOpen({ text: TYPED, seen: [], base: SAID });
  assert.equal(now.records.length, 1);
  assert.equal(now.file, old.file);
  // The plain three-way merge of the same texts reports the same one conflict.
  assert.equal(mergeFile({ path: "n.md", base: B(SAID), ours: B(TYPED), theirs: B(THEIRS) }).conflicts.length, 1);
});

test("editor merge: an undo right after Obsidian's save stays undone, and typing a reload replaced comes back (undo diagnosis B)", async () => {
  const marker = "第一段原文。刚输入又撤销";
  const saved = SAID.replace("第一段原文。", marker), pulled = SAID.replace("第三段原文。", "第三段原文。bob 的补充。");
  // Obsidian's save landed after Git's write (the file holds it), then the member undid the typing before the merge read
  // the editor: no reload, so the editor's text, at its baseline, is the whole of the member's side.
  const undone = await settleOpen({ text: SAID, seen: [], base: SAID }, { disk: saved, base: SAID, theirs: pulled });
  assert.equal(undone.file, pulled, "the undone text stays gone, the pulled change is there");
  // The save was written over by Git and the editor reloaded Git's version: the save is the only copy of the typing.
  const overwritten = await settleOpen({ text: pulled, seen: [saved], base: pulled }, { disk: pulled, base: SAID, theirs: pulled });
  assert.equal(overwritten.file, pulled.replace("第一段原文。", marker));
  // Two saves with a reload between (the limit of the first proposed fix): the save before the reload comes back, the
  // typing after it stays, and an undo after the second save stays undone.
  const later = pulled.replace("## 二", "## 二（新标题）");
  const both = await settleOpen({ text: later, seen: [saved], base: pulled }, { disk: later, base: SAID, theirs: pulled });
  assert.equal(both.file, later.replace("第一段原文。", marker));
  const undoneAfter = await settleOpen({ text: pulled, seen: [saved], base: pulled }, { disk: later, base: SAID, theirs: pulled });
  assert.equal(undoneAfter.file, pulled.replace("第一段原文。", marker), "the heading typed after the reload was undone and stays undone");
});

test("editor merge: text a newer write of the file removed does not come back from an editor that had not loaded it (review N7)", () => {
  const { AccessPart } = require("../src/engine-access");
  const B0 = "## 一\n\n原文。\n\n## 二\n\n原文。\n";
  const older = `${B0}\n## 三\n\n临时行。\n`, newer = `${B0}\n## 三\n\n最终行。\n`, pulled = B0.replace("原文。\n\n## 二", "原文。团队补充。\n\n## 二");
  // A held file whose newest outside write (an agent's) the editor has not loaded: the editor still shows the older write.
  const merge = editorBase => AccessPart.prototype.mergeOpen.call({}, { path: "n.md", baseText: B0, theirsText: pulled, saves: [newer], editor: older, editorBase, at: Date.now() });
  const now = merge(older);
  assert.equal(now.text, pulled.replace(/\n$/, `\n\n## 三\n\n最终行。\n`));
  assert.doesNotMatch(now.text, /临时行/);
  // Taking the editor's changes against the version before the pull, as 0.1.0-dev.5 did, brings the removed line back.
  assert.match(merge(null).text, /临时行/);
});

test("editor merge: a held note open in an editor keeps its conflict record through a retried write (review B1, mergeHeldEditor)", async () => {
  const s = scratch();
  try {
    let writes = 0;
    const session = file => ({ paths: [file], close() {},
      // The editor holds the member's file plus typing made while the merge ran; its baseline is the file it loaded.
      read: async () => { const disk = s.read(s.bob, file); return { text: disk.replace("第一段原文。", "第一段原文。正在输入"), seen: [], base: disk }; },
      // The editor changed while the first merge ran: that write is refused, the merge waits and runs again.
      write: async (rel, text) => { writes += 1; if (writes === 1) return false; fs.writeFileSync(path.join(s.bob, rel), text); return true; } });
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES), editors: async list => { const paths = await list(); return paths.includes("产品/规则/说明.md") ? session("产品/规则/说明.md") : null; } });
    const maint = engine(s.env, s.maint, {});
    s.write(s.bob, "产品/规则/说明.md", OURS);
    await bob.cycle("manual");
    s.write(s.maint, "产品/规则/说明.md", THEIRS);
    await maint.cycle("manual");
    await bob.cycle("manual");
    assert.equal(writes, 1);
    assert.equal(heldRecords(s.bob).length, 0, "no record from the refused write");
    assert.ok(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), "the merge waits");
    await bob.cycle("manual");
    assert.equal(writes, 2);
    const text = s.read(s.bob, "产品/规则/说明.md");
    assert.match(text, /第二段由 bob 改写/); assert.match(text, /maint 的补充/); assert.match(text, /正在输入/);
    assert.doesNotMatch(text, /maint 改写/);
    const kept = heldRecords(s.bob);
    assert.equal(kept.length, 1, "exactly one record: maint's rewrite of paragraph two");
    assert.match(JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-conflicts", kept[0]), "utf8")).theirs, /maint 改写/);
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false);
  } finally { s.cleanup(); }
});

// Orbit Sync's editor session (plugin.js editorSession) on stand-in views: a view saves (lastSavedData, then a modify
// event) and takes in text from outside (lastSavedData, then setViewData), as Obsidian's TextFileView does.
class StandInView {
  constructor(file, text) { this.file = { path: file }; this.editor = {}; this.containerEl = { isConnected: true }; this.text = text; this.lastSavedData = text; }
  getViewData() { return this.text; }
  setViewData(data) { this.text = data; }
}
function sessionHost(views) {
  const handlers = new Set();
  const host = Object.assign(Object.create(SyncPlugin.prototype), { markdownViews: () => views, composed: async () => {},
    app: { vault: { on: (name, fn) => { handlers.add(fn); return fn; }, offref: fn => handlers.delete(fn), getAbstractFileByPath: () => null } } });
  const save = view => { view.lastSavedData = view.text; for (const fn of handlers) fn(view.file); };
  const reload = (view, disk) => { view.lastSavedData = disk; view.setViewData(disk); };
  return { host, save, reload, handlers };
}

test("editor session: the read keeps a save only when a reload from outside came after it, and gives the editor's baseline (undo diagnosis B)", async () => {
  const before = "原文。\n", typed = "原文。刚输入\n", pulled = "原文。\nbob 的补充。\n";
  // A save, then an undo, no reload: no save to merge, the baseline is the text before the pull.
  {
    const view = new StandInView("n.md", before), { host, save } = sessionHost([view]);
    const session = await SyncPlugin.prototype.editorSession.call(host, async () => ["n.md"]);
    view.text = typed; save(view); view.text = before;
    assert.deepEqual(await session.read("n.md"), { text: before, seen: [], base: before });
    session.close();
    assert.equal(Object.hasOwn(view, "setViewData"), false, "the view's own method is back");
  }
  // A save, then Obsidian reloads Git's version: the save may be the only copy of the typing.
  {
    const view = new StandInView("n.md", before), { host, save, reload } = sessionHost([view]);
    const session = await SyncPlugin.prototype.editorSession.call(host, async () => ["n.md"]);
    view.text = typed; save(view); reload(view, pulled);
    assert.deepEqual(await session.read("n.md"), { text: pulled, seen: [typed], base: pulled });
    // More typing and another save after the reload: the first save still counts, the second is in the editor.
    view.text = `${pulled}再输入\n`; save(view);
    assert.deepEqual(await session.read("n.md"), { text: `${pulled}再输入\n`, seen: [typed], base: pulled });
    session.close();
  }
  // A reload the session did not see (lastSavedData changed without setViewData): every save counts.
  {
    const view = new StandInView("n.md", before), { host, save } = sessionHost([view]);
    const session = await SyncPlugin.prototype.editorSession.call(host, async () => ["n.md"]);
    view.text = typed; save(view); view.lastSavedData = pulled; view.text = pulled;
    assert.deepEqual(await session.read("n.md"), { text: pulled, seen: [typed], base: pulled });
    session.close();
  }
  // A note closed meanwhile: only the file counts, with every save.
  {
    const view = new StandInView("n.md", before), { host, save } = sessionHost([view]);
    const session = await SyncPlugin.prototype.editorSession.call(host, async () => ["n.md"]);
    view.text = typed; save(view); view.containerEl.isConnected = false;
    assert.deepEqual(await session.read("n.md"), { text: null, seen: [typed] });
    session.close();
  }
});

// ---- Typing while a pull is merged into an open note (the race between the merge's read and its write) ----

// A pane of Obsidian as Orbit Sync's editor session uses it, over a file of a scratch clone: the CodeMirror view
// (dispatch of { changes } maps nothing here but applies the change; `composing`), Obsidian's Editor (getValue,
// replaceRange, which scrolls the cursor into view as Obsidian's does), the view (getViewData, setViewData, getMode,
// lastSavedData, save: the file is written and the vault's modify event fires). `log` records how the text was changed.
class PaneStandIn {
  constructor(host, root, file, text) {
    Object.assign(this, { host, root, file: { path: file }, text, lastSavedData: text, mode: "source", containerEl: { isConnected: true }, log: [], saves: 0 });
    const pane = this;
    this.editor = {
      cm: { composing: false, dispatch(spec) { const { from, to, insert } = spec.changes; pane.text = pane.text.slice(0, from) + insert + pane.text.slice(to); pane.log.push({ how: "dispatch", from, to, insert, scroll: Boolean(spec.scrollIntoView) }); host.changed(pane); } },
      getValue: () => pane.text, offsetToPos: offset => offset,
      replaceRange(insert, from, to = from) { pane.text = pane.text.slice(0, from) + insert + pane.text.slice(to); pane.log.push({ how: "replaceRange", from, to, insert, scroll: true }); host.changed(pane); },
    };
  }
  getMode() { return this.mode; }
  getViewData() { return this.text; }
  setViewData(data) { this.text = data; this.log.push({ how: "setViewData" }); }
  // The member types at the end of the note.
  type(more) { this.text += more; this.host.changed(this); }
  async save() {
    this.saves += 1;
    if (this.lastSavedData === this.text) return;
    this.lastSavedData = this.text;
    fs.writeFileSync(path.join(this.root, ...this.file.path.split("/")), this.text);
    this.host.modified(this.file);
  }
}
// Orbit Sync's plugin around stand-in panes: its own editorSession and writeThroughEditor, a vault with modify events,
// and Obsidian's copy of one pane's text to the other panes of the note, 10 ms after a change.
function paneHost(root) {
  const handlers = new Set(), panes = [];
  const host = Object.assign(Object.create(SyncPlugin.prototype), { panes, modifies: [],
    markdownViews: () => panes.filter(pane => pane.containerEl.isConnected),
    app: { vault: { on: (name, fn) => { handlers.add(fn); return fn; }, offref: fn => handlers.delete(fn), getAbstractFileByPath: rel => ({ path: rel }),
      modify: async (file, text) => { host.modifies.push(file.path); fs.writeFileSync(path.join(root, ...file.path.split("/")), text); },
      adapter: { read: async rel => fs.readFileSync(path.join(root, ...rel.split("/")), "utf8") } } },
    changed(pane) { setTimeout(() => { for (const other of panes) if (other !== pane && other.file.path === pane.file.path && other.text !== pane.text) other.setViewData(pane.text, false); }, 10); },
    modified(file) { for (const fn of handlers) fn(file); },
  });
  host.open = (file, text) => { const pane = new PaneStandIn(host, root, file, text); panes.push(pane); return pane; };
  host.listeners = () => handlers.size;
  // hooks.editors with a hook after each read of the session (`after(path, state)`), as typing at that moment would come.
  host.editors = (after = null) => async list => {
    const session = await SyncPlugin.prototype.editorSession.call(host, list);
    if (!session || !after) return session;
    const read = session.read;
    session.read = async rel => { const state = await read(rel); after(rel, state); return state; };
    return session;
  };
  return host;
}

test("editor write: typing since the merge's read is never replaced; the change is the smallest range, without scrolling; a composition or another pane holds it back", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-sync-write-"));
  try {
    const host = paneHost(root), file = "n.md", B0 = "第一段。\n\n第二段。\n";
    fs.writeFileSync(path.join(root, file), B0);
    const write = (pane, text, from, panes = [pane]) => SyncPlugin.prototype.writeThroughEditor.call(host, pane, text, from, panes);
    // The member typed after the merge read the editor: nothing is written, the typing stays.
    const pane = host.open(file, B0);
    pane.type("刚输入");
    assert.equal(await write(pane, `${B0}团队补充。\n`, B0), "changed");
    assert.equal(pane.text, `${B0}刚输入`);
    assert.deepEqual(pane.log, []);
    // The editor still holds what the merge read: one dispatched range from the first to the last differing character,
    // without scrolling (not Obsidian's replaceRange, which scrolls the cursor into view), then the view saves.
    assert.equal(await write(pane, "第一段。maint\n\n第二段。\n刚输入", `${B0}刚输入`), true);
    assert.deepEqual(pane.log, [{ how: "dispatch", from: 4, to: 4, insert: "maint", scroll: false }]);
    assert.equal(fs.readFileSync(path.join(root, file), "utf8"), "第一段。maint\n\n第二段。\n刚输入");
    pane.log.length = 0;
    pane.text = pane.lastSavedData = "a😀b";
    await write(pane, "a😁b", "a😀b");
    assert.deepEqual(pane.log, [{ how: "dispatch", from: 1, to: 3, insert: "😁", scroll: false }], "a surrogate pair is never split");
    // An input method is composing: nothing is written (the engine merges again), and nothing waits for it either: the
    // write runs under the vault lock (second review R6).
    const composing = host.open("c.md", "x\n");
    composing.editor.cm.composing = true;
    globalThis.window ??= { setTimeout, clearTimeout };
    const started = Date.now();
    assert.equal(await write(composing, "x\ny\n", "x\n"), "changed");
    assert.ok(Date.now() - started < 300, `waited ${Date.now() - started} ms`);
    assert.equal(composing.text, "x\n");
    // The note in two panes, the other one with typing Obsidian has not copied over yet: nothing is written. Once both
    // hold the same text, the change goes to one pane, and Obsidian copies it to the other.
    fs.writeFileSync(path.join(root, "two.md"), B0);
    const left = host.open("two.md", B0), right = host.open("two.md", B0);
    right.text = `${B0}右边刚输入`;
    assert.equal(await write(left, `${B0}合并`, B0, [left, right]), "changed");
    assert.equal(left.text, B0);
    left.text = right.text;
    assert.equal(await write(left, `第一段。团队\n\n第二段。\n右边刚输入`, right.text, [left, right]), true);
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(right.text, left.text);
    // Reading view: no cursor to keep, the text goes through setViewData as before.
    fs.writeFileSync(path.join(root, "read.md"), B0);
    const reading = host.open("read.md", B0);
    reading.mode = "preview";
    assert.equal(await write(reading, `${B0}合并`, B0), true);
    assert.deepEqual(reading.log.map(entry => entry.how), ["setViewData"]);
    // The view believes the file holds its text but the file holds something else: the view's own save writes it, never
    // a write from outside.
    fs.writeFileSync(path.join(root, "stale.md"), "磁盘上的旧版本。\n");
    const stale = host.open("stale.md", "编辑器里的版本。\n");
    host.modifies.length = 0;
    assert.equal(await write(stale, "编辑器里的版本。\n", "编辑器里的版本。\n"), true);
    assert.equal(fs.readFileSync(path.join(root, "stale.md"), "utf8"), "编辑器里的版本。\n");
    assert.deepEqual(host.modifies, [], "no vault.modify over a live editor");
    assert.equal(stale.saves, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

const TYPING = "公开/打字.md", TYPED_T = SAID.replace("第一段原文。", "第一段原文。maint 的补充。");
// A note both open on bob's device and changed by maint in a pull: maint's change is in its first paragraph, bob types at
// its end.
async function typingCase(s) {
  s.write(s.maint, TYPING, SAID);
  s.git(s.maint, "add", "-A"); s.git(s.maint, "commit", "-q", "-m", "note"); s.git(s.maint, "push", "-q", "origin", "collab");
  s.git(s.bob, "pull", "-q", "origin", "collab");
  const host = paneHost(s.bob);
  s.write(s.maint, TYPING, TYPED_T);
  s.git(s.maint, "commit", "-q", "-am", "maint's change"); s.git(s.maint, "push", "-q", "origin", "collab");
  return host;
}

test("editor merge: text typed between the merge's read and its write survives with the pulled change (settleEditors)", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID);
    pane.type("bob 打字一。\n");
    let typed = 0;
    const bob = engine(s.env, s.bob, { editors: host.editors((rel, state) => { if (rel === TYPING && typeof state.text === "string" && typed++ === 0) pane.type("bob 打字二。\n"); }) });
    await bob.cycle("manual");
    assert.equal(pane.text, `${TYPED_T}bob 打字一。\nbob 打字二。\n`, "both typings and maint's change");
    assert.equal(s.read(s.bob, TYPING), pane.text);
    assert.deepEqual(pane.log.filter(entry => entry.how !== "setViewData"), [{ how: "dispatch", from: SAID.indexOf("第一段原文。") + 6, to: SAID.indexOf("第一段原文。") + 6, insert: "maint 的补充。", scroll: false }]);
    await bob.cycle("manual");
    assert.equal(s.remoteText(TYPING), pane.text, "published whole");
  } finally { s.cleanup(); }
});

test("editor merge: when every try meets new typing the member's text stays, and the pulled change waits for the next commit step, never the other way round (settleEditors)", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID);
    pane.type("bob 打字一。\n");
    let typing = true, count = 0;
    const bob = engine(s.env, s.bob, { editors: host.editors((rel, state) => { if (typing && rel === TYPING && typeof state.text === "string") pane.type(`输入 ${++count}。\n`); }) });
    await bob.cycle("manual");
    assert.equal(count, 3, "three tries");
    assert.equal(pane.text, `${SAID}bob 打字一。\n输入 1。\n输入 2。\n输入 3。\n`, "the member's text stays as typed; nothing was written over it");
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-merges.json"), "utf8")).paths[TYPING].kind, "editor");
    // Obsidian saves the editor: the file now lacks maint's change. While the merge still cannot run, it is never
    // committed, and the status lists nothing for it.
    await pane.save();
    await bob.cycle("manual");
    assert.equal(s.remoteText(TYPING), TYPED_T, "never published without maint's change");
    assert.deepEqual(bob.status().heldAccess, []);
    // The typing stops: the next commit step merges, then publishes.
    typing = false;
    await bob.cycle("manual");
    const merged = `${TYPED_T}bob 打字一。\n输入 1。\n输入 2。\n输入 3。\n输入 4。\n输入 5。\n输入 6。\n`;
    assert.equal(pane.text, merged);
    assert.equal(s.read(s.bob, TYPING), merged);
    await bob.cycle("manual");
    assert.equal(s.remoteText(TYPING), merged);
    assert.equal(fs.existsSync(path.join(s.bob, ".git/orbit-sync/held-merges.json")), false);
  } finally { s.cleanup(); }
});

test("editor merge: text typed during the merge of a held note survives too, and the note open in two panes gets one write (mergeHeldEditor)", async () => {
  const s = scratch();
  try {
    const host = paneHost(s.bob);
    s.write(s.bob, "产品/规则/说明.md", OURS);
    const left = host.open("产品/规则/说明.md", OURS), right = host.open("产品/规则/说明.md", OURS);
    let typed = 0;
    // The member types in the right pane right after the merge read the left one; Obsidian copies it over 10 ms later.
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES), editors: host.editors((rel, state) => { if (typeof state.text === "string" && typed++ === 0) right.type("右边正在输入。\n"); }) });
    await bob.cycle("manual");
    assert.equal(bob.status().heldAccess.length, 1);
    s.write(s.maint, "产品/规则/说明.md", SAID.replace("第三段原文。", "第三段原文。maint 的补充。"));
    s.git(s.maint, "commit", "-q", "-am", "maint"); s.git(s.maint, "push", "-q", "origin", "collab");
    await bob.cycle("manual");
    await new Promise(resolve => setTimeout(resolve, 30));
    const expected = `${OURS.replace("第三段原文。", "第三段原文。maint 的补充。")}右边正在输入。\n`;
    assert.equal(left.text, expected);
    assert.equal(right.text, expected, "Obsidian copied the one write to the other pane");
    assert.equal(s.read(s.bob, "产品/规则/说明.md"), expected);
    assert.equal(left.log.filter(entry => entry.how === "dispatch").length, 1);
    assert.equal(right.log.filter(entry => entry.how === "dispatch").length, 0);
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /bob 改写/, "still held");
  } finally { s.cleanup(); }
});

// ---- The second review (R1–R7, notes) ----

test("guard: a page's review decision is set only where the review service would set it (second review R3)", () => {
  const page = REVIEW_PAGE("alice"), withLive = plan(page, { orbit_review_decision: ID3 });
  const request = (text, id, actor = "bob") => judge(text, plan(text, { orbit_review_decision: id }), actor);
  // review.request on a page without a member author and without a decision, to the page's own review decision, by the
  // decision's owner: exempt.
  assert.equal(request(page, PAGE_BOB).exempt, true);
  // Any other decision of the member's, another member's page decision, a decision with the page's link but other
  // options: held.
  assert.equal(request(page, ID).exempt, false, "an unrelated decision of bob's");
  assert.equal(request(page, PAGE_ALICE).exempt, false, "alice's page decision, set by bob");
  assert.equal(request(page, PAGE_BAD).exempt, false, "the page's link with other options");
  // A page whose decision is live keeps it; one whose decision is deleted, archived or unknown to the journal takes the new one.
  assert.equal(request(withLive, PAGE_BOB).exempt, false);
  for (const old of [ID4, ARCHIVED, ID2]) assert.equal(request(plan(page, { orbit_review_decision: old }), PAGE_BOB).exempt, true, old);
  // While the journal cannot tell about the page's decision, it is kept.
  assert.equal(judge(withLive, plan(withLive, { orbit_review_decision: PAGE_BOB }), "bob", null, { decisionOf: id => (id === ID3 ? null : decisionOf(id)) }).exempt, false);
  // A verdict that names a new decision follows the same rule.
  const approve = (text, id) => withBanner(plan(text, { orbit_review: "approved", orbit_review_decision: id, status: undefined }), bannerLine("approved", ["alice"], "alice"));
  assert.equal(judge(page, approve(page, PAGE_ALICE), "alice").exempt, true);
  assert.equal(judge(withLive, approve(withLive, PAGE_ALICE), "alice").exempt, false, "the page's live decision stays");
  assert.equal(judge(page, approve(page, ID3), "alice").exempt, false, "a decision that is not the page's");
  // Without the page's path nothing can be the page's own decision.
  assert.equal(judge(page, plan(page, { orbit_review_decision: PAGE_BOB }), "bob", null, { path: "" }).exempt, false);
});

test("editor merge: a copy from another pane that had not taken in the pull does not drop the pulled change (second review N1)", () => {
  const { AccessPart } = require("../src/engine-access");
  const B0 = "甲。\n\n乙。\n", pulled = "甲。maint 补充。\n\n乙。\n", copy = "甲。\n\n乙。右边输入。\n";
  const merge = input => AccessPart.prototype.mergeOpen.call({}, { path: "n.md", baseText: B0, theirsText: pulled, saves: [], at: Date.now(), ...input });
  // This pane took in the pulled text (its baseline), then the copy of the other pane, made before that pane took in the
  // pull, landed: the pulled change stays, with the other pane's typing.
  assert.equal(merge({ editor: copy, editorBase: pulled }).text, "甲。maint 补充。\n\n乙。右边输入。\n");
  // An undo after a save (the baseline holds the member's own text, not the pulled change) stays an undo.
  assert.equal(merge({ editor: B0, editorBase: "甲。\n\n乙。刚输入。\n" }).text, pulled);
});

test("rules reader: the rules read last are kept on the device, so a Git failure at a session's first read keeps them (second review R1)", async () => {
  const device = deviceFiles();
  const first = await rulesReader({ trustedText: async () => ACCESS_TEXT, authorship: async () => ({ sha: "a".repeat(40) }), engine: device }).accessFile();
  assert.equal(first.enforce, true);
  assert.deepEqual([device.files.get("orbit-sync/access-last.json").sha, device.files.get("orbit-sync/access-last.json").text], ["a".repeat(40), ACCESS_TEXT]);
  // Obsidian restarts; the first read of the new session fails: the rules kept on this device stay in force.
  const next = rulesReader({ trustedText: async () => { throw new Error("git log timed out"); }, engine: device });
  assert.deepEqual((await next.accessFile()).rules, first.rules);
  assert.match(next.problems.get("access"), /keeps the rules it read last|沿用上次读到的规则/);
  // The engine's error path gets them without any Git process.
  const fallback = await rulesReader({ engine: device, role: "member", login: "bob", resolveRole() {}, sync: { maintainers: ["maint"] } }).accessFallback();
  assert.deepEqual([fallback.actor, fallback.admins, fallback.rules], ["bob", ["maint"], first.rules]);
  // A missing rules file is kept as "no rules": a later failure holds nothing.
  const none = deviceFiles();
  await rulesReader({ trustedText: async () => null, authorship: async () => ({ untracked: true }), engine: none }).accessFile();
  assert.equal(await rulesReader({ trustedText: async () => { throw new Error("no"); }, engine: none }).accessFile(), null);
});

// The maintainers' rules committed and pulled by bob; a Git wrapper on bob's clone whose `git show` can be made to fail
// (a killed process) while every other command works; a rules reader for bob's device over it.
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
    // A pull drops the cache and the read fails: the rules of the session stay, nothing is stored, the failure is named.
    bob.accessCache = undefined; state.failing = true;
    const during = await bob.access();
    assert.deepEqual(during.rules, first.rules);
    assert.deepEqual([during.readError.error, during.readError.path], ["timeout", "Tools/obsidian/access.json"]);
    assert.deepEqual(device.files.get("orbit-sync/access-last.json"), kept, "the kept file is unchanged");
    assert.match(bob.problems.get("access"), /keeps the rules it read last|沿用上次读到的规则/);
    // A new session whose first read fails: the rules kept on the device apply, and are not overwritten.
    const restarted = reader();
    assert.deepEqual((await restarted.access()).rules, first.rules);
    assert.deepEqual(device.files.get("orbit-sync/access-last.json"), kept);
    // The next good read recovers at once and names nothing.
    state.failing = false;
    const again = await restarted.access();
    assert.deepEqual([again.rules, again.readError], [first.rules, undefined]);
    assert.equal(restarted.problems.has("access"), false);
    // A maintainer deletes the file: absent from their last commit of it, a real "no rules", which is stored.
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
    // A pull of the rules drops the cache, and Git's read of them fails: what was held stays held, a new refused change
    // is held by the same rules, the rest syncs, and the status names the failure.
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
    // The next cycle reads again: Git works, the rules hold the same changes, and the failure is gone from the status.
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
    // A refused change made since the last good step, and an error inside the step after the rules were read.
    s.write(s.bob, "产品/规则/说明.md", "出错时的修改。\n");
    s.write(s.bob, "公开/随手记.md", "照常同步。\n");
    bob.judgeRefused = async () => { throw new TypeError("broken"); };
    await bob.cycle("manual");
    assert.equal(s.remoteText("公开/随手记.md"), "照常同步。\n");
    assert.equal(s.remoteText("产品/规则/说明.md"), SAID, "held, not published");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.reason]), [["产品/规则/说明.md", "rules"]]);
    assert.deepEqual([bob.status().accessError.kind, bob.status().accessError.kept], ["step", true]);
    // After a restart the hook fails before any rules of the session: the rules this device read last decide.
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
    // Into a ruled folder, and out of one.
    fs.renameSync(path.join(s.bob, "公开/可移动.md"), path.join(s.bob, "产品/规则/定稿.md"));
    fs.renameSync(path.join(s.bob, "产品/规则/投票页.md"), path.join(s.bob, "公开/投票副本.md"));
    await bob.cycle("manual");
    const moves = () => bob.status().heldAccess.map(item => [item.action, item.from, item.path]).sort();
    const expected = [["move", "产品/规则/投票页.md", "公开/投票副本.md"], ["move", "公开/可移动.md", "产品/规则/定稿.md"]].sort();
    assert.deepEqual(moves(), expected);
    // Obsidian restarts (its rename list is gone) and both new files are edited: neither content nor name pairs them.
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
    // maint turns the note into a symbolic link and adds a folder where bob's held new file sits.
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

test("engine: a merge that waits for typing is listed after two minutes, merges on request, and its pull waits rather than lose a side (second review R6)", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID);
    pane.type("bob 打字一。\n");
    let typing = true;
    const bob = engine(s.env, s.bob, { editors: host.editors((rel, state) => { if (typing && rel === TYPING && typeof state.text === "string") pane.type("又一字。"); }) });
    await bob.cycle("manual");
    const file = path.join(s.bob, ".git/orbit-sync/held-merges.json");
    const age = ms => { const value = JSON.parse(fs.readFileSync(file, "utf8")); value.paths[TYPING].at = Date.now() - ms; fs.writeFileSync(file, JSON.stringify(value)); bob.pendingHeld = null; };
    await pane.save();
    await bob.cycle("manual");
    assert.deepEqual(bob.status().waitingMerge, [], "not listed in its first two minutes");
    age(3 * 60000);
    await bob.cycle("manual");
    assert.deepEqual(bob.status().waitingMerge.map(item => item.path), [TYPING]);
    assert.equal(s.remoteText(TYPING), TYPED_T, "never published without maint's change");
    // 立即合并: the member is clicking, not typing: the merge goes through the editor, and the note syncs.
    typing = false;
    assert.equal((await bob.mergeDeferred(TYPING)).merged, true);
    assert.match(pane.text, /maint 的补充/);
    assert.match(pane.text, /bob 打字一/);
    assert.equal(s.remoteText(TYPING), pane.text);
    assert.deepEqual(bob.status().waitingMerge, []);
  } finally { s.cleanup(); }
});

test("engine: after ten minutes a merge that waits for typing goes through the file, and the note syncs once the file holds the pulled change (second review R6)", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID);
    pane.type("bob 打字一。\n");
    const bob = engine(s.env, s.bob, { editors: host.editors((rel, state) => { if (rel === TYPING && typeof state.text === "string") pane.type("又一字。"); }) });
    await bob.cycle("manual");
    await pane.save();
    const file = path.join(s.bob, ".git/orbit-sync/held-merges.json"), value = JSON.parse(fs.readFileSync(file, "utf8"));
    value.paths[TYPING].at = Date.now() - 11 * 60000; fs.writeFileSync(file, JSON.stringify(value)); bob.pendingHeld = null;
    const typed = pane.lastSavedData;
    await bob.cycle("manual");
    // The file now holds the member's saved text with maint's change; Obsidian takes that into the editor itself.
    assert.equal(s.read(s.bob, TYPING), `${TYPED_T}bob 打字一。\n又一字。又一字。又一字。`);
    assert.equal(typed.includes("maint"), false);
    await bob.cycle("manual");
    assert.equal(s.remoteText(TYPING), `${TYPED_T}bob 打字一。\n又一字。又一字。又一字。`, "published once the file held the pulled change");
    assert.equal(fs.existsSync(file), false);
  } finally { s.cleanup(); }
});

test("engine: a note whose editor merge waits is merged and committed before the next pull, which deletes it: never put aside (second review R7)", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID);
    pane.type("bob 打字一。\n");
    let budget = Infinity;
    const asides = [];
    const bob = engine(s.env, s.bob, { editors: host.editors((rel, state) => { if (rel === TYPING && typeof state.text === "string" && budget-- > 0) pane.type("又一字。"); }) });
    bob.fs = { ...fs.promises, rename: async (from, to) => { if (String(to).includes("held-aside")) asides.push(to); return fs.promises.rename(from, to); } };
    await bob.cycle("manual");
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-merges.json"), "utf8")).paths[TYPING].kind, "editor");
    await pane.save();
    s.git(s.maint, "rm", "-q", TYPING); s.git(s.maint, "commit", "-q", "-m", "delete"); s.git(s.maint, "push", "-q", "origin", "collab");
    // Still typing: the pull waits a few seconds; the note stays where it is.
    await bob.cycle("manual");
    assert.equal(bob.status().state, "waiting");
    assert.notEqual(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim());
    assert.ok(fs.existsSync(path.join(s.bob, TYPING)));
    // The commit step's tries still meet typing, the one before the pull does not: the note is merged with maint's
    // earlier change and committed, then the pull's deletion meets it as a conflict: the note stays, with a record.
    budget = 3;
    await bob.cycle("manual");
    const text = s.read(s.bob, TYPING);
    assert.match(text, /maint 的补充/);
    assert.match(text, /bob 打字一/);
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim(), "pulled and pushed");
    assert.equal(s.remoteText(TYPING), text, "the note stays for the team, with bob's text and maint's change");
    const records = s.git(s.remote, "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", "collab").split("\n").filter(name => /conflicts\/[^/]+\.json$/.test(name));
    assert.ok(records.some(name => { const item = JSON.parse(s.git(s.remote, "show", `collab:${name}`)); return item.kind === "deleted" && item.path === TYPING; }), "a deleted record");
    assert.deepEqual(asides, [], "never put aside");
    assert.equal(pane.containerEl.isConnected, true);
    assert.deepEqual(bob.status().accessNotes.filter(note => note.kind === "orphan"), []);
  } finally { s.cleanup(); }
});

test("engine: the editor session closes even when the held merges fail (second review N2)", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID);
    const bob = engine(s.env, s.bob, { editors: host.editors() });
    bob.settleHeld = async () => { throw new Error("disk full"); };
    await bob.cycle("manual");
    assert.equal(Object.hasOwn(pane, "setViewData"), false, "the view's own method is back");
    assert.equal(host.listeners(), 0, "the modify listener is gone");
  } finally { s.cleanup(); }
});

test("editor merge: a write that throws defers the merge instead of dropping it (second review N3)", async () => {
  const fake = Object.create(SyncEngine.prototype), deferred = [];
  Object.assign(fake, { clock: { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms) }, stats: { editorMerges: 0 }, log: null, workFile: rel => rel,
    blobAt: async spec => B(spec.startsWith("HEAD:") ? THEIRS : SAID), fs: { readFile: async () => OURS }, recordEditorConflicts: async () => {}, deferEditorMerge: async rel => { deferred.push(rel); } });
  const session = { paths: ["n.md"], read: async () => ({ text: TYPED, seen: [], base: SAID }), write: async () => { throw new TypeError("not this editor"); }, close() {} };
  await SyncEngine.prototype.settleEditors.call(fake, session, "BEFORE", null);
  assert.deepEqual(deferred, ["n.md"]);
});

test("engine: a rule hold is never hidden behind a merge that waits for typing (second review N10)", async () => {
  const s = scratch();
  try {
    const host = paneHost(s.bob), pane = host.open("产品/规则/说明.md", SAID);
    // Unsaved typing before the pull, so the merge has text of the member's to write back; more typing at every read.
    pane.type("先输入。\n");
    const bob = engine(s.env, s.bob, { access: rulesOf(RULES), editors: host.editors((rel, state) => { if (typeof state.text === "string") pane.type("又一字。"); }) });
    s.write(s.maint, "产品/规则/说明.md", SAID.replace("第三段原文。", "第三段原文。maint。"));
    s.git(s.maint, "commit", "-q", "-am", "maint"); s.git(s.maint, "push", "-q", "origin", "collab");
    await bob.cycle("manual");
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.bob, ".git/orbit-sync/held-merges.json"), "utf8")).paths["产品/规则/说明.md"].kind, "editor", "the merge waits for typing");
    await pane.save();
    await bob.cycle("manual");
    assert.deepEqual(bob.status().heldAccess.map(item => [item.path, item.reason]), [["产品/规则/说明.md", "rules"]]);
    assert.doesNotMatch(s.remoteText("产品/规则/说明.md"), /又一字/);
  } finally { s.cleanup(); }
});

test("engine: a pull that would rewrite a note while an input method composes in it waits a few seconds, at most about ten in a row; commits go on", async () => {
  const s = scratch();
  try {
    const host = await typingCase(s), pane = host.open(TYPING, SAID), other = host.open("公开/随手记.md", "公开的笔记。\n");
    pane.type("bob 打字。");
    pane.editor.cm.composing = true;
    s.write(s.bob, "公开/可移动.md", "要移动的笔记。bob 改。\n");
    let now = Date.now();
    const bob = engine(s.env, s.bob, { editors: host.editors() });
    bob.clock.now = () => now;
    // An input method composes in a note the pull rewrites: no pull in this cycle, nothing written into the note or its
    // file, the editor session closed; the commit of another note goes on.
    await bob.cycle("manual");
    assert.equal(bob.status().state, "waiting");
    assert.equal(bob.status().detail, TYPING);
    assert.equal(s.read(s.bob, TYPING), SAID);
    assert.equal(s.git(s.bob, "show", `HEAD:${TYPING}`), SAID, "not pulled");
    assert.equal(pane.text, `${SAID}bob 打字。`);
    assert.deepEqual(pane.log, []);
    assert.equal(host.listeners(), 0);
    assert.equal(Object.hasOwn(pane, "setViewData"), false);
    assert.equal(s.git(s.bob, "status", "--porcelain", "--", "公开/可移动.md"), "", "the other note is committed");
    // Three seconds later the composition goes on: still no pull.
    now += 3000;
    await bob.cycle("timer");
    assert.equal(bob.status().state, "waiting");
    assert.equal(s.read(s.bob, TYPING), SAID);
    // The composition ends (one starts in a note the pull does not change, which holds nothing back): the next try pulls,
    // merges the typing through the editor and pushes the other note's commit.
    pane.editor.cm.composing = false; other.editor.cm.composing = true;
    now += 3000;
    await bob.cycle("timer");
    assert.equal(bob.status().state, "synced");
    assert.equal(pane.text, `${TYPED_T}bob 打字。`);
    assert.equal(s.read(s.bob, TYPING), pane.text);
    assert.equal(s.remoteText("公开/可移动.md"), "要移动的笔记。bob 改。\n");
    // A composition that never ends: the pull waits about ten seconds, then goes ahead as before.
    s.git(s.maint, "pull", "-q", "--ff-only", "origin", "collab");
    s.write(s.maint, "公开/随手记.md", "公开的笔记。maint 改。\n");
    s.git(s.maint, "commit", "-q", "-am", "maint again"); s.git(s.maint, "push", "-q", "origin", "collab");
    now += 60000;
    await bob.cycle("manual");
    assert.equal(bob.status().state, "waiting");
    assert.equal(s.read(s.bob, "公开/随手记.md"), "公开的笔记。\n");
    now += 9000;
    await bob.cycle("timer");
    assert.equal(bob.status().state, "waiting", "within ten seconds");
    assert.equal(s.read(s.bob, "公开/随手记.md"), "公开的笔记。\n");
    now += 1000;
    await bob.cycle("timer");
    assert.equal(bob.status().state, "synced", "pulled after ten seconds");
    assert.equal(s.read(s.bob, "公开/随手记.md"), "公开的笔记。maint 改。\n");
    assert.equal(s.git(s.bob, "rev-parse", "HEAD").trim(), s.git(s.remote, "rev-parse", "collab").trim());
    assert.equal(s.remoteText(TYPING), `${TYPED_T}bob 打字。`, "the merged typing went out too");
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
