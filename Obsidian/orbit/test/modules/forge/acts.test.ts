import { deepStrictEqual, match } from "node:assert/strict";
import { test } from "node:test";
import { createComment, createIssue, mergePull, react, resolveThread, reviewPull, updateItem, type ItemChange } from "../../../src/contracts/forge-act.ts";
import { publishNote } from "../../../src/contracts/forge-publish.ts";

const account = { host: "github.test", login: "ada", connection: 1 }, name = (key: string) => key;
const named = { account, repository: "orchard/guide", number: 12, title: "Fix the tide table" };

test("no agent comments, reviews, merges, opens an issue, reacts or publishes, and for the rest it asks", { tags: ["forge.no-agent-posts"] }, () => {
  const acts = [createComment, createIssue, mergePull, publishNote, react, resolveThread, reviewPull, updateItem];
  deepStrictEqual(acts.filter(act => act.agent === "never").map(act => act.id),
    ["forge.create-comment", "forge.create-issue", "forge.merge-pull", "forge.publish-note", "forge.react", "forge.review-pull"]);
  deepStrictEqual(acts.filter(act => act.agent === "asks").map(act => act.id), ["forge.resolve-thread", "forge.update-item"]);
  deepStrictEqual(acts.filter(act => act.does !== "reach" || !act.resumes), [], "each keeps a receipt and can be found again");
});

test("the question of an agent says what will be done, to which item by its title, and as whom", { tags: ["forge.actions"] }, () => {
  const changes: [ItemChange, RegExp, RegExp][] = [
    [{ state: "closed" }, /^Close /, /^关闭 /], [{ state: "open" }, /^Reopen /, /^重新打开 /], [{ ready: true }, /ready for review/, /可以审阅/],
    [{ label: "bug", on: true }, /^Add the label "bug" to /, /加上标签“bug”/], [{ label: "bug", on: false }, /^Remove the label "bug" from /, /^去掉 .*“bug”/],
    [{ mine: true }, /to @ada/, /分配给 @ada/], [{ mine: false }, /^No longer assign /, /^不再/], [{ reviewers: ["ben", "cleo"] }, /^Ask @ben, @cleo to review /, /^请 @ben、@cleo 审阅 /],
  ];
  for (const [change, en, zh] of changes) {
    const input = { ...named, change }, [english, chinese] = [updateItem.says(input, "en", name), updateItem.says(input, "zh", name)];
    match(english, en);
    match(chinese, zh);
    for (const words of [english, chinese]) for (const part of ["orchard/guide#12", "Fix the tide table", "@ada"]) match(words, new RegExp(part));
  }
  match(resolveThread.says({ ...named, thread: "t", path: "src/tides.ts", line: 14, resolved: true }, "en", name), /^Resolve the thread at src\/tides\.ts:14 in orchard\/guide#12 "Fix the tide table" as @ada$/);
});
