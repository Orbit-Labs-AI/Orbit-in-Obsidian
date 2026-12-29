import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createNote, localNotes, noteBirth, type Birth, type LocalNotes } from "../../../src/contracts/document.ts";
import { identityReads } from "../../../src/contracts/identity.ts";
import { creditNote, type PropertyHost } from "../../../src/contracts/property.ts";
import { offer, type Context, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { credit } from "../../../src/modules/property/credit.ts";
import { rules } from "../../../src/modules/property/rules.ts";
import { localDay } from "../../../src/shared/day.ts";
import { editYaml } from "../../../src/shared/markdown/yaml.ts";
import { PropertyDesk } from "./desk.ts";

const host: PropertyHost = {
  values: () => null, changed() {}, kinds() {}, draw() {}, drawTitle() {}, templates: () => [], isEditing: () => false,
};

async function open(t: TestContext, kind: "solo" | "team", proof?: { module: string; birth: () => Birth }) {
  let native!: Parameters<LocalNotes["watch"]>[0];
  const state = { joined: true, excluded: false, enabled: true, publicName: "claude-code" };
  const local: LocalNotes = {
    watch(created) { native = created; return () => {}; },
    current: () => () => true,
  };
  class CreationDesk extends PropertyDesk {
    override setup(): Setup {
      const base = super.setup();
      return { ...base, services: [...base.services!, offer(localNotes, local)] };
    }
  }
  const desk = new CreationDesk((context, notes) => {
    const items = ((point: unknown, show: (items: readonly unknown[], caller: Speaker) => void) => {
      if (point === identityReads) {
        show([{ module: "identity", code: { byline: () => ({ agent: { name: state.publicName, model: "private-model" } }) } }], context.own);
      } else if (point === noteBirth && proof) {
        show([{ module: proof.module, code: proof.birth }], context.own);
      } else return context.items(point as never, show);
      return () => {};
    }) as Context["items"];
    return credit({
      context: { ...context, items }, notes, host, rules, schemeOf: () => !state.enabled ? "none" : kind === "team" ? "seven" : "four",
      members: () => [{ key: "ada", name: "Ada", left: !state.joined }], isLeftAlone: () => state.excluded,
    });
  }, kind);
  await desk.start();
  t.after(() => desk.close());
  const today = localDay(desk.world.now);
  function values(path: string) {
    const result = editYaml(desk.text(path), []);
    assert.ok(result.ok);
    return { ...result.values };
  }
  return { desk, state, native, values, dates: { added: today, updated: today, Types: [] } };
}

for (const kind of ["team", "solo"] as const) {
  test(kind + " notes get one initial credit from document.create and from a native blank note", { tags: ["property.edit-credit", "document.auto-attribution"] }, async t => {
    const { desk, native, values, dates } = await open(t, kind);
    const input = { title: "Field", text: "---\ncolour: blue # keep\n---\nField notes" };
    const { path, version } = await desk.finish(desk.orbit.me.call(createNote, input));
    const expected = { ...dates, Agent: [], ...kind === "team" && { Author: ["ada"], Owner: "ada", Reviewer: ["ada"] } };
    assert.deepEqual(values(path), { ...expected, colour: "blue" });
    assert.ok(desk.text(path).endsWith("colour: blue # keep\n---\nField notes"));
    assert.equal((await desk.read({ file: path })).version, version);
    desk.pages.files.set("Native.md", "");
    await desk.world.finish(native("Native.md"));
    assert.deepEqual(values("Native.md"), expected);
    desk.pages.files.set(path, "Later");
    await desk.finish(desk.orbit.me.call(creditNote, { path }));
    assert.equal(desk.text(path), "Later");
  });

  test(kind + " births preserve supplied and unclear fields and add a public agent just once", { tags: ["property.edit-credit", "document.auto-attribution"] }, async t => {
    const { desk, values } = await open(t, kind);
    const supplied = "added: 2025-10-01\nupdated: 2025-10-03\nTypes: [Design, Guide, Research] # keep\nAgent: [Codex]";
    const unclear = "added: yesterday\nupdated: unknown\nTypes: [Poem] # keep\nAgent: [123]";
    for (const [who, caller] of [["Person", desk.orbit.me], ["Agent", desk.agent]] as const) {
      const make = async (name: string, head: string) => {
        const { path } = await desk.finish(caller.call(createNote, { title: who + name, text: "---\n" + head + "\n---\nWater" }));
        assert.ok(desk.text(path).endsWith("---\nWater"));
        if (kind === "team") assert.equal(values(path)["Owner"], "ada");
        return path;
      };
      const given = await make("Supplied", supplied);
      assert.equal(values(given)["added"], "2025-10-01");
      assert.equal(values(given)["updated"], "2025-10-03");
      assert.ok(desk.text(given).includes("Types: [Design, Guide, Research] # keep"));
      assert.deepEqual(values(given)["Agent"], who === "Agent" ? ["Codex", "Claude Code"] : ["Codex"]);
      const odd = await make("Unclear", unclear);
      for (const line of unclear.split("\n")) assert.ok(desk.text(odd).includes(line), line);
      const named = await make("Named", "Agent: [Codex, claude-code] # keep");
      assert.ok(desk.text(named).includes("Agent: [Codex, claude-code] # keep"));
    }
  });

  test(kind + " agent creation records the public name, never the agent ID, session or model", { tags: ["property.edit-credit", "document.auto-attribution"] }, async t => {
    const { desk, values, dates } = await open(t, kind);
    const agent = desk.orbit.as({ person: "ada", agent: { id: "internal-identifier", session: "private-session", model: "private-model" } }, "tool");
    const { path } = await desk.finish(agent.call(createNote, { title: "Estuary", text: "Water" }));
    assert.deepEqual(values(path), { ...dates, Agent: ["Claude Code"], ...kind === "team" && { Author: ["agent"], Owner: "ada", Reviewer: ["ada"] } });
    assert.doesNotMatch(desk.text(path), /internal-identifier|private-/);
  });
}

test("an agent with no public byline cannot substitute its private identifier", { tags: ["property.edit-credit"] }, async t => {
  const { desk, state } = await open(t, "team");
  state.publicName = "";
  const { path } = await desk.finish(desk.agent.call(createNote, { title: "Water", text: "No public name" }));
  assert.equal(desk.text(path), "No public name");
});

test("only empty dates, lists and reviewers are filled by a certified birth", { tags: ["property.edit-credit"] }, async t => {
  const path = "Given.md";
  const { desk, dates, values } = await open(t, "team", { module: "document", birth: () => ({ text: desk.text(path), valid: () => true }) });
  for (const [given, expected] of [["[]", ["ada"]], ["[bo]", ["bo"]], ["[123]", [123]]] as const) {
    desk.pages.files.set(path, "---\nadded:\nupdated: ''\nTypes:\nAgent:\nReviewer: " + given + "\n---\nWater");
    await desk.finish(desk.orbit.me.call(creditNote, { path }));
    assert.deepEqual(values(path), { ...dates, Agent: [], Author: ["ada"], Owner: "ada", Reviewer: expected });
  }
});

test("an unrelated contribution cannot certify a birth", { tags: ["property.edit-credit"] }, async t => {
  const { desk } = await open(t, "team", { module: "other", birth: () => assert.fail("untrusted provider was called") });
  const path = "Given.md";
  desk.pages.files.set(path, "Original");
  await desk.finish(desk.orbit.me.call(creditNote, { path }));
  assert.equal(desk.text(path), "Original");
});

test("a birth is rechecked against the live text, proof, membership and scope at the write", { tags: ["property.edit-credit"] }, async t => {
  const path = "Given.md";
  let valid = true;
  const { desk, state } = await open(t, "team", { module: "document", birth: () => ({ text: "Original", valid: () => valid }) });
  for (const change of [
    () => { valid = false; },
    () => { desk.pages.files.set(path, "Later"); },
    () => { state.joined = false; },
    () => { state.excluded = true; },
    () => { state.enabled = false; },
  ]) {
    valid = state.joined = state.enabled = true;
    state.excluded = false;
    desk.pages.files.set(path, "Original");
    let reads = 0, expected = "";
    desk.pages.meanwhile = moment => {
      if (moment === "read" && ++reads === 2) { change(); expected = desk.text(path); }
    };
    await desk.finish(desk.orbit.me.call(creditNote, { path }));
    assert.ok(reads >= 2);
    assert.equal(desk.text(path), expected);
  }
});

test("even an exact birth proof cannot displace an owner or author under any spelling", { tags: ["property.edit-credit", "property.transfer-owner"] }, async t => {
  const path = "Given.md";
  const { desk } = await open(t, "team", { module: "document", birth: () => ({ text: desk.text(path), valid: () => true }) });
  for (const key of ["Owner", "owner", "orbit_owner", "ORBIT_OWNER", "orbit_author", "OrBiT_AuThOr", "Author", "author", "AuThOrS"]) {
    const text = "---\n" + key + ": [bo, lee]\n---\nWater";
    desk.pages.files.set(path, text);
    await desk.finish(desk.orbit.me.call(creditNote, { path }));
    assert.equal(desk.text(path), text);
  }
});
