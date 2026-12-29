import assert from "node:assert/strict";
import { test } from "node:test";
import { meantKey } from "../../../src/contracts/mention.ts";
import { fieldTree, Names } from "../../../src/modules/mention/names.ts";
import { reader } from "../../../src/modules/mention/reads.ts";

const bob = { to: "person", person: "p-1" } as const, other = { to: "person", person: "p-2" } as const;
const roster = (who: typeof bob | typeof other) => new Names([{ address: who, names: ["Bob", "鲍 小明", "小鲍"] }], true, { vault: "Port", person: who.person });

test("a name picked before a rename still means that person, not the new Bob", { tags: ["mention.names"] }, () => {
  const reads = reader(() => roster(bob)), { text, add } = reads.writeInto(bob, {});
  assert.equal(text, "@Bob");
  assert.deepEqual(add, { [meantKey(text, bob)]: bob });
  const now = reader(() => roster(other));
  assert.deepEqual(now.readWith("> @Bob\n\n`@Bob`", add).names, [{ from: 2, to: 6, quoted: true, target: bob }]);
  const second = now.writeInto(other, add);
  assert.deepEqual(second.add, {});
  assert.deepEqual(now.readWith(second.text, add).names[0]?.target, other);
  assert.equal(now.readWith("@Bob", { "@Bob forged": bob }).names[0]?.target, other);
});

test("two offline picks of Bob survive a task merge as two choices, not one recipient", { tags: ["mention.names"] }, () => {
  const reads = reader(() => roster(bob)), a = reads.writeInto(bob, {}), b = reader(() => roster(other)).writeInto(other, {});
  const joined = { ...a.add, ...b.add };
  assert.equal(Object.keys(joined).length, 2);
  const result = reads.readWith("@Bob", joined);
  assert.deepEqual(result.names, []);
  assert.deepEqual(result.unclear, [{ from: 0, to: 4, words: "@Bob", why: "several", could: [bob, other] }]);
  assert.deepEqual(reads.names("请@小鲍看 @{鲍 小明}").names.map(n => n.target), [bob, bob]);
});

test("broadcast spellings belong only to teams; saved people and their links are prose alone", { tags: ["mention.everyone", "mention.names"] }, () => {
  const reads = reader(() => roster(bob)), { add } = reads.writeInto(bob, {}), broadcast = "@all @{everyone} @所有人";
  assert.deepEqual(reads.names(broadcast).names.map(n => n.target.to), ["everyone", "everyone", "everyone"]);
  const solo = reader(() => new Names([], false));
  assert.deepEqual(solo.readWith(broadcast + " @Bob [@Bob](obsidian://orbit?person=p-1)", add), { names: [], unclear: [] });
});

test("a small edit to a long field containing @ reuses unchanged Markdown blocks", { tags: ["mention.recipients"] }, () => {
  const update = fieldTree(), text = "@Bob\n\n" + "Still here.\n\n".repeat(3000) + "Last";
  const initial = update(text), changed = update(text + "!");
  assert.ok(initial.blockAt(0) === changed.blockAt(0));
  assert.equal(changed.text, text + "!");
  assert.ok(update(changed.text) === changed);
  const quoted = update("> " + text);
  assert.equal(quoted.blockAt(2)?.kind, "paragraph");
  assert.equal(quoted.locate(quoted.blockAt(2)!).parent?.kind, "quote");
});
