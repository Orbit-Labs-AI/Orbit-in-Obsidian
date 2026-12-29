import assert from "node:assert/strict";
import { test } from "node:test";
import { endCopy, lendEntries, shareEntry, unshareEntry } from "../../../src/contracts/memory.ts";
import type { Setup } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { around, desk, refused } from "./fixture.ts";

class Team extends Device {
  override host() { return { ...super.host(), privacy: { git: async () => "excluded" as const } }; }
  override setup(): Setup { return { ...super.setup(), workspace: { kind: "team", name: "Studio" } }; }
}

test("sharing and taking back write the other copy first, hide private quotes, and only the owner may lend", { tags: ["memory.share", "memory.lend"] }, async () => {
  const world = new World(118);
  const device = new Team(world, [...around, ...modules.filter(one => one.of.id === "memory")], "ada");
  const { write, call, orbit, revision, row, agent, common, close } = await desk({ device, world });
  try {
    const privateSource = await write("Hidden contact");
    const mine = await write({ text: "Private text", details: "Secret detail", sources: [
      { at: privateSource, title: "Confidential title", words: "Hidden contact" },
      { at: "https://example.org", title: "Catalogue" },
    ] });
    await assert.rejects(agent()(lendEntries, { entries: [mine], lent: true }, { expect: revision(mine) }));
    await call(lendEntries, { entries: [mine], lent: true }, { expect: revision(mine), press: orbit.press() });
    assert.ok(row(mine)?.lent);
    const shared = (await call(shareEntry, { entry: mine, text: "Public text", about: ["person:me"] }, { key: "share-once", press: orbit.press() })).out.entry;
    assert.ok(!row(mine));
    const repeated = await call(shareEntry, { entry: mine, text: "Public text", about: ["person:me"] }, { key: "share-once", press: orbit.press() });
    assert.equal(repeated.out.entry, shared);
    assert.deepEqual(row(shared)?.about, ["person:ada"]);
    assert.equal(row(shared)?.$.private, false);
    assert.deepEqual(row(shared)?.sources.map(one => one.title), ["Catalogue"]);
    assert.doesNotMatch(common(), /Private text|Confidential title|Hidden contact|Secret detail/);
    assert.ok(!common().includes(privateSource));
    await assert.rejects(call(endCopy, { entry: shared, copy: privateSource }, { expect: revision(shared) }), refused("not-moved"));
    const back = (await call(unshareEntry, { entry: shared }, { key: "take-back", press: orbit.press() })).out.entry;
    assert.equal(row(back)?.text, "Public text");
    assert.ok(row(back)?.$.private);
    assert.ok(!row(shared));
    assert.ok(!common().includes(back));
  } finally { await close(); }
});
