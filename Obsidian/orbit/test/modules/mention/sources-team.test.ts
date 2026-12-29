import assert from "node:assert/strict";
import { test } from "node:test";
import { listTargets, mentionSources, sendings, type MentionEntry, type MentionSource } from "../../../src/contracts/mention.ts";
import { contract, give, implement, type Module } from "../../../src/kernel/index.ts";
import { vault } from "./team.ts";

const tool: MentionEntry = {
  kind: "tool", name: "Tide chart", target: { to: "tool", tool: "harbour.chart" },
  where: "Harbour", also: ["tides"], into: false, cannot: null, outside: "charts.example",
};
const catalog = (source: MentionSource): Module => {
  const of = contract({ id: "catalog", gives: [
    give(mentionSources, { id: "catalog.tools", feature: "mention.tool", data: { kinds: ["tool"] } }),
  ] });
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "catalog.tools": source } })) }) };
};

test("list-targets finds team names, earlier spellings, groups and everyone, never departed people or another word after Space", { tags: ["mention.choose", "mention.everyone"] }, async t => {
  const app = await vault("Harbour");
  t.after(() => app.close());
  const names = async (query: string) => (await app.finish(app.orbit.me.call(listTargets, { query, kinds: ["person", "group", "everyone"] }))).entries.map(one => one.target);
  assert.deepEqual(await names("ＢＯＢＢＹ"), [{ to: "person", person: "bob" }]);
  assert.deepEqual(await names("cre"), [{ to: "group", group: "boats" }]);
  for (const query of ["everyone", "all", "所有人"]) assert.deepEqual(await names(query), [{ to: "everyone" }]);
  for (const query of ["former", "Bob ", "Bob speaks", " "]) assert.deepEqual(await names(query), []);
  assert.deepEqual([...app.orbit.me.all(sendings)], []);
});

test("a contributed tool keeps its destination, but a sole user never sees people or broadcasts and looking starts nothing", { tags: ["mention.tool", "mention.everyone"] }, async t => {
  const seen: string[] = [];
  const app = await vault("Harbour", false, [catalog({ find(asking) {
    seen.push(asking.query);
    return [tool, { ...tool, kind: "everyone", name: "Everyone", target: { to: "everyone" } }];
  } })]);
  t.after(() => app.close());
  const names = await app.finish(app.orbit.me.call(listTargets, { query: "tide" }));
  assert.deepEqual(names.entries.filter(row => row.kind === "tool"), [{
    name: "Tide chart", target: tool.target, kind: "tool", into: false, cannot: null, where: "Harbour", outside: "charts.example",
  }]);
  assert.deepEqual(seen, ["tide"]);
  const skills = await app.finish(app.orbit.me.call(listTargets, { query: "mention", kinds: ["tool"] }));
  assert.ok(skills.entries.some(({ target, outside }) => target.to === "tool" && target.tool === "skill:mention" && outside === null));
  assert.deepEqual((await app.finish(app.orbit.me.call(listTargets, { kinds: ["person", "group", "everyone"] }))).entries, []);
  assert.deepEqual([...app.orbit.me.all(sendings)], []);
});
