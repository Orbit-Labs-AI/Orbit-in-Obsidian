import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { extractTranslationKeys } from "../build/bundler.mjs";
import { scanJavaScript } from "../build/comments.mjs";
import { bannedWordingIn } from "./helpers/personal-wording.mjs";

const require = createRequire(import.meta.url);
const coreRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const localesRoot = path.join(coreRoot, "locales");

const SUITE_CATALOG_GROUPS = Object.freeze({ collab: Object.freeze(["shared", "collab"]), personal: Object.freeze(["shared", "personal"]) });
const CATALOG_GROUPS = Object.freeze(["shared", "collab", "personal"]);
const ALIAS_CATALOGS = Object.freeze([
  ["collab/ui-widgets.js", "shared/ui-widgets.js"],
  ["personal/ui-dialogs.js", "shared/ui-dialogs.js"],
  ["personal/ui-widgets.js", "shared/ui-widgets.js"],
]);
const DECISION_STATUS_TEXTS = Object.freeze({ Draft: "草稿", draft: "草稿", Voting: "投票中", open: "投票中", Closed: "已结束", closed: "已结束" });
const UNIQUE_ID = "0b0c0d0e-1111-4222-8333-444455556666";
const PERSONAL_INLINE_REASON = "This checkbox takes its parent from its indentation in its note. Indent it there.";

const catalogFiles = group => readdirSync(path.join(localesRoot, group)).filter(name => name.endsWith(".js")).sort().map(name => `${group}/${name}`);
const catalogAt = rel => require(path.join(localesRoot, rel));
const suiteCatalogs = suite => SUITE_CATALOG_GROUPS[suite].flatMap(catalogFiles).map(rel => ({ rel, catalog: catalogAt(rel) }));

function divergentKeys(entries) {
  const textsByKey = new Map();
  for (const { rel, catalog } of entries) {
    for (const [key, text] of Object.entries(catalog)) {
      if (!textsByKey.has(key)) textsByKey.set(key, new Map());
      const files = textsByKey.get(key);
      if (!files.has(text)) files.set(text, []);
      files.get(text).push(rel);
    }
  }
  return [...textsByKey].filter(([, files]) => files.size > 1).map(([key, files]) => ({ key, texts: Object.fromEntries(files) }));
}

const stringValue = token => (token.value.startsWith("\"") ? JSON.parse(token.value) : token.value.slice(1, -1));
const isPunct = (token, value) => token?.type === "punct" && token.value === value;

function keysDefinedTwice(source) {
  const { tokens } = scanJavaScript(source);
  const seen = new Set();
  const twice = new Set();
  tokens.forEach((token, index) => {
    const value = tokens[index + 2];
    const after = tokens[index + 3];
    if (token.type !== "string" || !isPunct(tokens[index + 1], ":") || value?.type !== "string" || !(isPunct(after, ",") || isPunct(after, "}"))) return;
    const key = stringValue(token);
    if (seen.has(key)) twice.add(key);
    seen.add(key);
  });
  return [...twice];
}

function textIn(entries, key) {
  const holder = entries.find(({ catalog }) => Object.hasOwn(catalog, key));
  return holder ? holder.catalog[key] : undefined;
}

const readsInChinese = (catalog, key) => Object.hasOwn(catalog, key) && typeof catalog[key] === "string" && catalog[key].trim() !== "" && catalog[key] !== key;

function messageOf(run) {
  try {
    run();
  } catch (error) {
    return error.message;
  }
  return assert.fail("the input was expected to be refused");
}

describe("locale catalogs", () => {
  it("the checks find a planted banned word, a divergent text and a key defined twice", () => {
    assert.deepEqual(bannedWordingIn({ "Assign to a member": "分配给成员", "Due soon": "即将到期", "Saved": "已由所有者保存" }), ["Assign to a member", "Saved"]);
    assert.deepEqual(divergentKeys([
      { rel: "shared/a.js", catalog: { Approve: "批准", Close: "关闭" } },
      { rel: "collab/b.js", catalog: { Approve: "通过", Close: "关闭" } },
    ]), [{ key: "Approve", texts: { "批准": ["shared/a.js"], "通过": ["collab/b.js"] } }]);
    assert.deepEqual(keysDefinedTwice([
      "module.exports = Object.assign({}, require(\"../shared/common\"), {",
      "  \"Invalid blockedBy.\": \"前置任务无效。\",",
      "  \"Invalid labels.\": \"标签无效。\",",
      "  \"Invalid blockedBy.\": \"前置任务列表无效。\"",
      "});",
    ].join("\n")), ["Invalid blockedBy."]);
  });

  it("Orbit in Obsidian Personal's catalogs hold no word that Orbit in Obsidian Personal bans, in any key or text", () => {
    const found = suiteCatalogs("personal").flatMap(({ rel, catalog }) => bannedWordingIn(catalog).map(key => `${rel}: ${key}`));
    assert.deepEqual(found, []);
  });

  it("A key reads the same in every catalog of a suite, so no plugin's wording silently overrides another's", () => {
    for (const suite of Object.keys(SUITE_CATALOG_GROUPS)) assert.deepEqual(divergentKeys(suiteCatalogs(suite)), [], suite);
  });

  it("Every text of the edit history, which both editions show, has its translation in the catalogs of both", () => {
    const keys = extractTranslationKeys(readFileSync(path.join(coreRoot, "collab", "changes-view.js"), "utf8"));
    assert.ok(keys.includes("Changes since you last looked"));
    for (const suite of Object.keys(SUITE_CATALOG_GROUPS)) assert.deepEqual(keys.filter(key => textIn(suiteCatalogs(suite), key) === undefined), [], suite);
  });

  it("A catalog file defines each key once", () => {
    const found = CATALOG_GROUPS.flatMap(catalogFiles).flatMap(rel => keysDefinedTwice(readFileSync(path.join(localesRoot, rel), "utf8")).map(key => `${rel}: ${key}`));
    assert.deepEqual(found, []);
  });

  it("A catalog that adds no words of its own is the shared catalog itself, so a bundle that registers both keeps one copy", () => {
    for (const [alias, shared] of ALIAS_CATALOGS) assert.equal(catalogAt(alias), catalogAt(shared), alias);
  });

  it("Decision statuses read 草稿, 投票中 and 已结束, never 进行中", () => {
    const collab = suiteCatalogs("collab");
    const texts = Object.fromEntries(Object.keys(DECISION_STATUS_TEXTS).map(key => [key, textIn(collab, key)]));
    assert.deepEqual(texts, DECISION_STATUS_TEXTS);
  });

  it("GitHub's terms follow GitHub's Chinese interface: a pull request is 拉取请求 and an issue is 议题", () => {
    const entries = suiteCatalogs("collab").flatMap(({ catalog }) => Object.entries(catalog));
    const pullRequests = entries.filter(([key]) => /\bpull requests?\b/i.test(key));
    const issues = entries.filter(([key]) => key === "Issues" || (/\bissues?\b/i.test(key) && /\bpull requests?\b|\bGitHub\b/i.test(key)));
    assert.ok(pullRequests.length > 0 && issues.length > 0);
    assert.deepEqual(pullRequests.filter(([, text]) => !text.includes("拉取请求")), []);
    assert.deepEqual(issues.filter(([, text]) => !text.includes("议题")), []);
  });

  it("拍板 is the tie-breaker's word", () => {
    const tieBreaker = suiteCatalogs("collab").flatMap(({ catalog }) => Object.entries(catalog)).filter(([key]) => /\btie-breaker/i.test(key));
    assert.ok(tieBreaker.length > 0);
    assert.deepEqual(tieBreaker.filter(([, text]) => !text.includes("拍板")), []);
  });

  it("The owner, 所有者, is who created the record or owns the document", () => {
    const collab = suiteCatalogs("collab");
    assert.equal(textIn(collab, "Owner"), "所有者");
    assert.ok(textIn(collab, "Owner only").includes("所有者"));
  });

  it("Every reason the task graph gives for a refused relation reads in Chinese in Orbit in Obsidian Personal", () => {
    const { createTaskGraph } = require("../tasks/task-graph.js");
    const { REASONS } = createTaskGraph({ inlineReason: PERSONAL_INLINE_REASON });
    const personal = Object.assign({}, ...suiteCatalogs("personal").map(({ catalog }) => catalog));
    assert.deepEqual(Object.values(REASONS).filter(reason => !readsInChinese(personal, reason)), []);
  });

  it("The task parser's refusals read in Chinese in both suites", () => {
    const tasks = require("../collab/personal-tasks.js");
    const refusals = [
      messageOf(() => tasks.parsePersonalTasks(`${tasks.BEGIN}\n`)),
      messageOf(() => tasks.parsePersonalTasks(`${tasks.BEGIN}\n${tasks.END}\n`)),
      messageOf(() => tasks.parsePersonalTasks(tasks.emptyRegion().replace(tasks.END, `<!-- orbit-task:unreadable -->\n${tasks.END}`))),
      messageOf(() => tasks.insertBlocks("A note without a task region.\n", [])),
    ];
    assert.equal(new Set(refusals).size, refusals.length);
    const collab = catalogAt("collab/ui-dialogs.js");
    const personal = catalogAt("personal/tasks.js");
    assert.deepEqual(refusals.filter(message => !readsInChinese(collab, message)), [], "Orbit in Obsidian Team");
    assert.deepEqual(refusals.filter(message => !readsInChinese(personal, message)), [], "Orbit in Obsidian Personal");
  });

  it("Moving tasks between member task notes reports its refusals in Chinese in Orbit in Obsidian Team", () => {
    const tasks = require("../collab/personal-tasks.js");
    const refusal = messageOf(() => tasks.insertBlocks(tasks.emptyRegion("\n"), [{ data: { id: UNIQUE_ID, status: "todo" }, text: "first line\r\nsecond line\r\n" }]));
    assert.ok(readsInChinese(catalogAt("collab/ui-dialogs.js"), refusal), refusal);
  });
});
