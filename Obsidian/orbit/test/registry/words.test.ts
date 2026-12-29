import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ModuleEntry, WordEntry } from "../../scripts/registry/types.ts";
import { finder, mismatches, teamOnlyHits } from "../../scripts/registry/terms.ts";
import { checkVocabulary } from "../../scripts/registry/words.ts";

function readLines<T>(url: URL): T[] {
  return readFileSync(url, "utf8").split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line) as T);
}

const words = readLines<WordEntry>(new URL("../../registry/words.jsonl", import.meta.url));
const modules = readLines<ModuleEntry>(new URL("../../registry/modules.jsonl", import.meta.url));

const changed = (id: string, patch: Record<string, unknown>) =>
  words.map(word => (word.id === id ? { ...word, ...patch } as unknown as WordEntry : word));
const changedModule = (id: string, patch: Record<string, unknown>) =>
  modules.map(module => (module.id === id ? { ...module, ...patch } as unknown as ModuleEntry : module));
const complains = (problems: readonly string[], expected: string) =>
  assert.ok(problems.some(problem => problem.includes(expected)), "expected: " + expected + "\ngot: " + problems.join("\n"));

test("the checked-in words.jsonl and modules.jsonl are in order", () => {
  assert.deepEqual(checkVocabulary(words, modules), []);
});

test("one name for two things is refused in either language, also as a form or a state", () => {
  complains(checkVocabulary(changed("board", { zh: "仓库" }), modules), '"仓库" is already the name of vault');
  complains(checkVocabulary(changed("board", { en: "message-board" }), modules), '"message-board" is already the name of message-board');
  complains(checkVocabulary(changed("vault", { forms: ["Note"] }), modules), "is already the name of");
  complains(checkVocabulary(changed("view-layout", { values: [{ id: "list", zh: "看板", en: "List" }] }), modules), 'the value "看板" is also the name of board');
});

test("a name that is no longer used may not be the name of something else", () => {
  complains(checkVocabulary(changed("vault", { not: ["笔记"] }), modules), 'not "笔记" is the name of note');
  complains(checkVocabulary(changed("vault", { not: ["留言板"] }), modules), 'not "留言板" stands at');
  complains(checkVocabulary(words, changedModule("board", { zh: "工作台" })), '"工作台" is no longer used, see board');
  complains(checkVocabulary(words, changedModule("git", { zh: "仓库同步", en: "Repository sync" })), 'git: the module is called "仓库"');
});

test("a definition may not use a name that the list has given up", () => {
  complains(checkVocabulary(changed("vault", { zhMeans: "放文档的地方。" }), modules), 'vault: zhMeans says "文档"');
  complains(checkVocabulary(words, changedModule("board", { duty: "Shows the documents." })), 'board: duty says "Document"');
});

test("an unfinished word or module is refused", () => {
  complains(checkVocabulary(changed("vault", { zhMeans: "" }), modules), "vault: zhMeans is missing");
  complains(checkVocabulary(changed("vault", { module: "nowhere" }), modules), "vault: no module nowhere");
  complains(checkVocabulary(changed("view-layout", { id: "layout" }), modules), "layout: the id is module layout, not board");
  complains(checkVocabulary(changed("member", { teamOnly: "yes" }), modules), "member: teamOnly must be true or false");
  complains(checkVocabulary(changed("vault", { mixed: [{ name: "x", is: "nowhere" }] }), modules), "points to no word: nowhere");
  complains(checkVocabulary(words, changedModule("sync", { zone: "" })), "sync: no zone");
  complains(checkVocabulary(changed("approve", { plain: "通过" }), modules), "approve: plain must be a list of non-empty phrases");
  complains(checkVocabulary(changed("vault", { plain: ["仓库"] }), modules), "vault: plain is only for teamOnly words");
  complains(checkVocabulary(changed("alias", { plain: ["Note alais"] }), modules), 'alias: plain "Note alais" does not contain this word');
  complains(checkVocabulary(words, changedModule("runtime", { needs: ["sync"] })), "need each other in a circle");
});

test("a longer name hides the shorter one inside it, and a Latin word counts only as a whole", () => {
  const find = finder(words);
  const said = (value: string) => find(value).map(hit => hit.kind + " " + hit.id);
  assert.deepEqual(said("把笔记发布到 GitHub 仓库"), ["name note", "name publish", "name repository"]);
  assert.deepEqual(said("把笔记发布到 GitHub"), ["name note", "name publish"]);
  assert.deepEqual(said("Vaults and properties"), ["name vault", "name property"]);
  assert.deepEqual(said("noted, taskbar"), []);
});

test("a name that is right elsewhere counts as wrong only when the other language shows what is meant", () => {
  const wrong = (label: { zh: string; en: string }) => mismatches(words, [label]).map(mismatch => mismatch.id + " " + mismatch.as);
  assert.deepEqual(wrong({ en: "Publish to the repository", zh: "发布到仓库" }), ["repository 仓库"]);
  assert.deepEqual(wrong({ en: "Publish to the repository", zh: "发布到 GitHub 仓库" }), []);
  assert.deepEqual(wrong({ en: "Open the vault", zh: "打开仓库" }), []);
});

test("teamOnlyHits uses plain phrases from words.jsonl and refuses team-only terms in solo copy", { tags: ["ui.solo-copy-guard"] }, () => {
  const ids = (label: { zh: string; en: string }) => teamOnlyHits(words, [label]).map(hit => hit.id);
  assert.deepEqual(ids({ zh: "通过选择器移动到文件夹", en: "Move items to a chosen folder" }), []);
  assert.deepEqual(ids({ zh: "通过操作查询同步状态", en: "Query sync status via operation" }), []);
  assert.deepEqual(ids({ zh: "通过操作查询与刷盘诊断日志", en: "Query and flush diagnostics via operation" }), []);
  assert.deepEqual(ids({ zh: "拦截崩溃后变空的笔记等待决定", en: "Hold unexpectedly emptied notes for review" }), []);
  assert.deepEqual(ids({ zh: "给命令分配快捷键", en: "Assign a hotkey to a command" }), []);
  assert.deepEqual(ids({ zh: "笔记的别名", en: "Note aliases" }), []);
  assert.deepEqual(ids({ zh: "GitHub 仓库所有者", en: "GitHub repository owner" }), []);
  assert.deepEqual(ids({ zh: "集合的成员", en: "Members of a set" }), []);
  assert.deepEqual(ids({ zh: "审阅 Agent 的修改", en: "Review an agent's changes" }), []);
  assert.deepEqual(ids({ zh: "审阅", en: "Reviews" }), []);
  assert.deepEqual(ids({ zh: "审阅人", en: "Reviewer" }), ["reviewer"]);
  assert.deepEqual(ids({ zh: "通过审阅", en: "Approve review" }), ["approve"]);
  assert.deepEqual(ids({ zh: "分配给成员", en: "Assign to a member" }), ["assign", "member"]);
  assert.deepEqual(ids({ zh: "维护者设置", en: "Workspace settings" }), ["maintainer"]);
  assert.deepEqual(ids({ zh: "成员设置", en: "Workspace settings" }), ["member"]);
  assert.deepEqual(ids({ zh: "共享设置", en: "Team settings" }), ["team"]);
  assert.deepEqual(ids({ zh: "两台设备给出不同的别名", en: "Two devices gave different aliases" }), ["alias"]);
});
