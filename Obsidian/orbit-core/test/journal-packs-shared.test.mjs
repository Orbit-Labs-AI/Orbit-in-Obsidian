import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createGitLab } from "../../orbit-testkit/git.mjs";
import { decision, furnishedStore, openStore, settledStore } from "./helpers/journal-store.mjs";

const PACKS = "Collaboration/log/packs/events/", GIT = { checkIgnore: undefined };
const SILENT = /Git could not say whether it ignores the history packs, so nothing was removed\./;
const within = (store, folder) => store.disk.paths().filter(file => file.includes(folder));
const events = store => within(store, "/log/events/");

describe("a packing pass and what Git shares", () => {
  let settled;
  before(async () => { settled = await settledStore(); });
  const start = (t, ignore = "", { files, now } = settled) => {
    const folder = createGitLab(t, { files: { ...files, ".gitignore": ignore } }).clone("alice");
    return { store: openStore({ folder, now }), rules: path.join(folder, ".gitignore"), head: path.join(folder, ".git", "HEAD") };
  };
  const addSettled = async (store, journal) => {
    const id = store.newId();
    await journal.mutate("decision", id, decision());
    await journal.mutate("decision", id, { status: "closed", outcome: "a" });
    store.later(10);
  };

  it("removes no event while Git ignores the packs, says so, and finishes once the rule is gone", async t => {
    const { store, rules } = start(t, "**/packs/\n"), loose = events(store), journal = await store.open(GIT);
    for (const pass of ["first", "second"]) assert.equal((await journal.compact({ force: true })).reason, "ignored", `the ${pass} pass`);
    assert.deepEqual(events(store), loose);
    assert.equal(within(store, PACKS).length, 2, "a stopped pass is not packed again");
    assert.deepEqual(journal.notices().map(notice => notice.path), [PACKS]);
    writeFileSync(rules, "");
    assert.equal((await journal.compact({ force: true })).removed, loose.length);
    assert.deepEqual([events(store), journal.notices()], [[], []]);
  });

  it("asks about every pack that holds an event it would remove, not only about the new ones", async t => {
    const { store, rules } = start(t), first = await store.open({ checkIgnore: async () => true });
    const [old] = (await first.compact({ force: true })).packs;
    appendFileSync(rules, `${old}.*\n`);
    const journal = await store.open(GIT);
    await addSettled(store, journal);
    const loose = events(store), summary = await journal.compact({ force: true });
    assert.deepEqual([summary.reason, summary.packs.length, summary.removed], ["ignored", 1, 0]);
    assert.deepEqual(events(store), loose);
  });

  it("removes nothing when Git gives no answer, and finishes with the next pass", async t => {
    const { store, head } = start(t), loose = events(store), journal = await store.open(GIT), text = readFileSync(head, "utf8");
    rmSync(head);
    await assert.rejects(journal.compact({ force: true }), SILENT);
    assert.deepEqual(events(store), loose);
    writeFileSync(head, text);
    assert.equal((await journal.compact({ force: true })).removed, loose.length);
  });

  it("keeps a cut event file when only a pack that Git ignores could make it good", async t => {
    const furnished = await furnishedStore(), id = furnished.ids.packed;
    const [event] = Object.entries(furnished.files).filter(([file]) => /\/packs\/events\/[0-9a-f-]{36}\.json$/.test(file)).flatMap(([, text]) => JSON.parse(text).events).filter(item => item.entityId === id);
    const file = `Collaboration/log/events/${event.at.slice(0, 7)}/${event.id}.json`, files = { ...furnished.files, [file]: "{\"schema\":1," };
    for (const [ignore, kept] of [["**/packs/\n", true], ["", false]]) {
      const { store, rules } = start(t, "", { ...furnished, files });
      appendFileSync(rules, ignore);
      const journal = await store.open(GIT);
      await journal.compact();
      assert.equal(store.disk.exists(file), kept, ignore);
    }
  });
});
