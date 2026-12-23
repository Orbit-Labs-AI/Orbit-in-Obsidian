import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { identityApi, notifyHost, READER } from "./helpers/notify.cjs";

const PLAN = "Notes/Plan.md";
const COMMIT = "b".repeat(40);
const plan = (...lines) => ["# Plan", "", ...lines, ""].join("\n");

async function factsOf(t, { files = { [PLAN]: plan("Ship on Monday.") }, api: more = {}, needs = {} } = {}) {
  const { host, app, clock, sandbox, source } = notifyHost(t, { files });
  await host.start();
  const api = { ...identityApi(), ...more };
  const old = { epoch: 1, asked: [], texts: new Map() };
  const { ItemFacts } = source("orbit-notify/src/item-facts.js");
  const facts = new ItemFacts({
    app, provider: () => api, epoch: () => old.epoch, noticeOf: () => null, releaseOf: () => null, deletedSubject: () => null, pageTarget: path => path,
    thawed: async () => {}, conflicts: async () => [],
    readBlobs: async specs => {
      old.asked.push(...specs);
      if (old.lost) throw new Error("git timed out");
      return new Map(specs.filter(spec => old.texts.has(spec)).map(spec => [spec, { text: old.texts.get(spec) }]));
    },
    ...needs,
  });
  return { app, clock, sandbox, source, api, facts, old, file: app.vault.getFileByPath(PLAN) };
}

describe("what a row says", () => {
  it("a page that Orbit may not read is marked and gives no text: what the scope leaves out, the Archive and Obsidian's settings; without Identity the team's own files too", async t => {
    const closed = ["Drafts/Plan.md", "Private/Plan.md", "Archive/Plan.md", ".obsidian/Plan.md"], store = "Agent/collaboration/notices/n.md";
    const files = Object.fromEntries([PLAN, ...closed].map(path => [path, plan("@bob please look.")]));
    const { sandbox, facts, api } = await factsOf(t, { files, api: { workspace: { allowedSource: path => !path.startsWith("Drafts/") } } });
    const row = path => ({ id: "r", kind: "edit", path, line: 3 });
    assert.equal(facts.target(row(PLAN), api).unavailable, false);
    assert.match((await facts.excerptOf(row(PLAN), api)).text, /please look/);
    for (const path of closed) assert.deepEqual([facts.target(row(path), api).unavailable, await facts.excerptOf(row(path), api)], [true, null]);
    assert.deepEqual([PLAN, store, ".hidden/Plan.md"].map(path => facts.allowed(path, null)), [true, false, false]);
    assert.ok(!sandbox.loaded().some(file => file.endsWith("orbit-notify/src/plugin.js")));
  });

  it("a comment or decision that is held or not loaded yet is not called deleted; one that the journal hides, or whose event has left the vault, is", async t => {
    const event = "11111111-1111-4111-8111-111111111111";
    const { source, facts, api, app } = await factsOf(t, { api: {
      held: (kind, id) => (id === "held" ? { hold: "newer" } : null), hidden: (kind, id) => id === "hidden", isCold: (kind, id) => id === "cold",
    } });
    const gone = (id, missing = true, eventId = event) => facts.gone(api, "comment", id, missing, eventId);
    assert.deepEqual([gone("held"), gone("cold"), gone("hidden", false), gone("there", false), gone("lost")], [false, false, true, false, true]);
    assert.equal(facts.heldHold(api, "comment", "held"), "newer");
    const { place } = source("orbit-core/collab/store-layout.js");
    await app.vault.createFolder(place("events"));
    await app.vault.create(place("events") + "/" + event + ".json", "{}");
    assert.equal(gone("lost"), false);
  });

  it("the state of pages is worked out once for each epoch, not for each row", async t => {
    let asked = 0;
    const references = { version: 1, linkState: () => { asked += 1; return "archived"; }, operations: () => [] };
    const { app, clock, facts, old } = await factsOf(t);
    app.plugins.plugins["orbit-identity"] = { api: { version: 1, references } };
    const states = () => [facts.documentStateOf("Notes/Old.md")?.state, facts.documentStateOf("Notes/Old.md")?.state];
    assert.deepEqual([states(), asked], [["archived", "archived"], 1]);
    old.epoch += 1;
    assert.deepEqual([states(), asked], [["archived", "archived"], 2]);
    await clock.advance(60000);
    assert.deepEqual([states(), asked], [["archived", "archived"], 3]);
    delete app.plugins.plugins["orbit-identity"];
  });

  it("a ballot index serves every decision row of a moment with one listing, and is made again when the journal has changed or a second has passed", async t => {
    let listings = 0, revision = 1;
    const ballots = [{ id: "d1--bob", values: { decisionId: "d1", choices: ["yes"] } }, { id: "d1--amy", values: { choices: ["no"] } }, { id: "d2--bob", values: { decisionId: "d2", choices: ["no"] } }];
    const { clock, facts, api } = await factsOf(t, { api: { list: () => { listings += 1; return ballots; }, journalRevision: () => revision } });
    const rows = () => { for (const id of ["d1", "d2", "d1"]) facts.voteOf(api, { id, values: { eligible: ["bob", "amy"] } }); return listings; };
    assert.equal(rows(), 1);
    assert.deepEqual(["d1", "d2"].map(id => facts.ballotCache.byDecision.get(id).length), [2, 1]);
    revision += 1;
    assert.equal(rows(), 2);
    await clock.advance(1001);
    assert.equal(rows(), 3);
  });
});

describe("the text of a row", () => {
  const edit = { id: "e1", kind: "edit", path: PLAN, line: 3, base: COMMIT };

  it("the text before an edit that Git could not give is asked for again the next time; one that it gave, or does not have, is remembered", async t => {
    const { app, facts, api, old } = await factsOf(t);
    const { vault } = app, read = vault.cachedRead;
    let reads = 0;
    vault.cachedRead = page => { reads += 1; return read.call(vault, page); };
    old.texts.set(COMMIT + ":" + PLAN, plan("Ship on Friday."));
    old.lost = true;
    assert.equal((await facts.excerptOf(edit, api)).text, "Ship on Monday.");
    old.lost = false;
    assert.equal((await facts.excerptOf(edit, api)).text, "Ship on ==Monday==.");
    assert.equal((await facts.excerptOf(edit, api)).text, "Ship on ==Monday==.");
    assert.deepEqual([old.asked, reads], [[COMMIT + ":" + PLAN, COMMIT + ":" + PLAN], 2]);
    const unknown = { ...edit, id: "e2", base: "c".repeat(40) };
    for (let drawn = 0; drawn < 2; drawn += 1) assert.equal((await facts.excerptOf(unknown, api)).text, "Ship on Monday.");
    assert.deepEqual([old.asked.length, reads], [3, 3]);
  });

  it("an excerpt is drawn again once its page has changed, and the text before the edit is found under the page's earlier name", async t => {
    const { app, facts, api, old, file } = await factsOf(t, { api: { moves: { history: path => (path === PLAN ? [{ from: "Notes/Draft.md" }] : []) } } });
    old.texts.set(COMMIT + ":Notes/Draft.md", plan("Ship on Friday."));
    assert.equal((await facts.excerptOf(edit, api)).text, "Ship on ==Monday==.");
    await app.vault.modify(file, plan("Ship on Tuesday."));
    assert.equal((await facts.excerptOf(edit, api)).text, "Ship on ==Tuesday==.");
    assert.deepEqual(old.asked, [COMMIT + ":" + PLAN, COMMIT + ":Notes/Draft.md"]);
    assert.equal((await facts.excerptOf({ ...edit, id: "e3", origin: "Notes/Old.md" }, api)).text, "Ship on ==Tuesday==.", "another page has the name under which the edit was read");
  });

  it("a mention is found at the line where it stands now, its own line first when the page repeats it; one that has left the page has no text", async t => {
    const line = "@bob please look.";
    const { app, source, facts, api, file } = await factsOf(t, { files: { [PLAN]: plan(line) } });
    const { rowId, mentionText } = source("orbit-core/collab/activity.js");
    const mention = { id: rowId(READER, "mention", PLAN, mentionText(line), 0), kind: "mention", path: PLAN, line: 3 };
    const shown = async (...lines) => {
      await app.vault.modify(file, plan(...lines));
      const at = await facts.lineTarget(mention, await app.vault.read(file), api);
      return [at?.line, (await facts.excerptOf(mention, api))?.text];
    };
    assert.deepEqual(await shown("One more line.", "", "And another.", "", line), [6, line]);
    assert.deepEqual(await shown(line, "", line), [2, line]);
    assert.deepEqual(await shown("Nobody is asked any more."), [undefined, undefined]);
  });
});
