import { test } from "node:test";
import assert from "node:assert/strict";

import { createBranchedHistory } from "./helpers/branched-history.mjs";
import { decisionAbout, pageLink, startDevice, uuid } from "./helpers/lifecycle-devices.mjs";

const DECISION = uuid(1), REPORT = "Notes/report.md", LAST = "Notes/last week.md", OLDER = "Notes/two weeks ago.md", OLDEST = "Notes/three weeks ago.md";

async function decisionOn(t, pages, links) {
  const history = createBranchedHistory(), texts = new Map(Object.entries(pages));
  history.add([...texts].map(([path, text]) => ["A", path, text]));
  const device = await startDevice(t, pages, { git: history.git }), record = () => device.journal.get("decision", DECISION), { moves, lifecycle } = device;
  const api = {
    ...device.plugin.api, team: () => ({ decisionFormat: 2 }), documentLifecycle: { version: 1, status: (path, written) => lifecycle.status(path, written) },
    moves: { version: 1, resolve: (path, written) => moves.resolve(path, written), current: () => moves.current(), ready: path => moves.isRead(path) },
  };
  const { linkPatch } = device.load("orbit-decisions/src/vote-view.js"), { deletedAt, followedLinks, withMovedLinks } = device.load("orbit-decisions/src/providers.js");
  const settle = async () => { for (let round = 0; round < 3; round += 1) await device.settle(); };
  const write = async patch => { await device.journal.mutate("decision", DECISION, patch); history.bring(device); await settle(); };
  await write(decisionAbout("", { links: links.map(pageLink) }));
  return {
    async move(from, to) { await device.vault.rename(device.file(from), to); history.add([["R", to, texts.get(from), from]]); texts.set(to, texts.get(from)); texts.delete(from); await settle(); },
    async linkThenMove(path, from, to) {
      await device.journal.mutate("decision", DECISION, await linkPatch(api, record(), { add: [pageLink(path)] }));
      await settle();
      await device.vault.rename(device.file(from), to);
      history.bring(device, { changes: [["R", to, texts.get(from), from]] });
      texts.set(to, texts.get(from)); texts.delete(from);
      await settle();
    },
    async create(path, text) { device.put(path, text); texts.set(path, text); history.add([["A", path, text]]); await settle(); },
    async remove(path) { device.drop(path); history.add([["D", path, texts.get(path)]]); texts.delete(path); await settle(); },
    link: async (...paths) => write(await linkPatch(api, record(), { add: paths.map(pageLink) })),
    takeOut: async (...stored) => write(await linkPatch(api, record(), { remove: stored.map(pageLink) })),
    edit: async patch => write(await withMovedLinks(api, record(), patch)),
    archive: async path => { await device.service.apply({ action: "archive", paths: [path] }); await settle(); },
    stored: () => record().values.links.map(link => link.target),
    shown: () => followedLinks(api, record()).links.map(link => link.target),
    readAsDeleted: () => record().values.links.filter(link => deletedAt(api, record(), link)).map(link => link.target),
    goesWith: async path => (await device.service.impact({ action: "archive", paths: [path] })).items.length > 0,
  };
}

async function linkedBeside(t) {
  const decision = await decisionOn(t, { [REPORT]: "week 50" }, [REPORT]);
  await decision.move(REPORT, LAST);
  await decision.create(REPORT, "week 51");
  await decision.link(REPORT);
  assert.deepEqual(decision.shown(), [LAST, REPORT]);
  return decision;
}

test("a page that is linked beside the one that had its name before stays linked when that one moves on, and its decision is not archived with that one", async t => {
  const decision = await linkedBeside(t);
  await decision.move(LAST, OLDER);
  assert.deepEqual([decision.shown(), await decision.goesWith(OLDER), await decision.goesWith(REPORT)], [[OLDER, REPORT], false, false]);
  await decision.edit({ priority: "high" });
  assert.deepEqual(decision.stored(), [OLDER, REPORT]);
});

test("a page that is linked beside the one that had its name before stays linked when that one is renamed before the link is committed", async t => {
  const decision = await decisionOn(t, { [REPORT]: "week 50" }, [REPORT]);
  await decision.move(REPORT, LAST);
  await decision.create(REPORT, "week 51");
  await decision.linkThenMove(REPORT, LAST, OLDER);
  assert.deepEqual([decision.shown(), await decision.goesWith(OLDER), await decision.goesWith(REPORT)], [[OLDER, REPORT], false, false]);
  await decision.edit({ priority: "high" });
  assert.deepEqual(decision.stored(), [OLDER, REPORT]);
});

test("a page that is linked beside the one that had its name before does not read Deleted when that one is deleted", async t => {
  const decision = await linkedBeside(t);
  await decision.remove(LAST);
  assert.deepEqual(decision.readAsDeleted(), [LAST]);
});

test("a decision about this week's and last week's page goes with both when their names move on by a week", async t => {
  const decision = await decisionOn(t, { [REPORT]: "week 50", [LAST]: "week 49" }, [REPORT, LAST]);
  await decision.move(LAST, OLDER);
  await decision.move(REPORT, LAST);
  await decision.create(REPORT, "week 51");
  await decision.archive(OLDER);
  assert.deepEqual([await decision.goesWith(REPORT), await decision.goesWith(LAST)], [false, true]);
});

test("the owner who takes the older of two pages out of a decision keeps the newer one, also when the names have moved on by a week", async t => {
  const decision = await linkedBeside(t);
  await decision.takeOut(LAST);
  assert.deepEqual([decision.stored(), decision.shown(), await decision.goesWith(REPORT)], [[REPORT], [REPORT], true]);
  const rotated = await linkedBeside(t);
  await rotated.move(LAST, OLDER);
  await rotated.move(REPORT, LAST);
  await rotated.takeOut(LAST);
  assert.deepEqual([rotated.shown(), await rotated.goesWith(LAST), await rotated.goesWith(OLDER)], [[LAST], true, false]);
});

test("the newest page is linked too after the names have moved on by a week, and every page keeps its link when they move on again", async t => {
  const decision = await decisionOn(t, { [REPORT]: "week 50", [LAST]: "week 49" }, [REPORT, LAST]);
  await decision.move(LAST, OLDER);
  await decision.move(REPORT, LAST);
  await decision.create(REPORT, "week 51");
  await decision.link(REPORT);
  assert.deepEqual(decision.shown().sort(), [LAST, REPORT, OLDER].sort());
  await decision.move(OLDER, OLDEST);
  await decision.move(LAST, OLDER);
  await decision.move(REPORT, LAST);
  await decision.create(REPORT, "week 52");
  assert.deepEqual(decision.shown().sort(), [LAST, OLDER, OLDEST].sort());
});

test("a page is linked although the decision then holds the same names as before, because an older page is gone and its name went to the other linked page", async t => {
  const decision = await linkedBeside(t);
  await decision.move(LAST, OLDER);
  await decision.remove(OLDER);
  await decision.move(REPORT, LAST);
  await decision.create(REPORT, "week 52");
  assert.deepEqual([decision.stored(), decision.readAsDeleted(), await decision.goesWith(REPORT)], [[LAST, REPORT], [LAST], false]);
  await decision.link(REPORT);
  assert.deepEqual([decision.stored(), decision.readAsDeleted()], [[LAST, REPORT], []]);
  await decision.archive(LAST);
  assert.equal(await decision.goesWith(REPORT), true, "its last page");
});

test("a deleted page is taken out of a decision without the page that has its name now, and that page without leaving a link of this name behind", async t => {
  const renamed = async () => {
    const decision = await linkedBeside(t);
    await decision.move(LAST, OLDER);
    await decision.remove(OLDER);
    await decision.move(REPORT, LAST);
    assert.deepEqual([decision.stored(), decision.readAsDeleted()], [[LAST, REPORT], [LAST]]);
    return decision;
  };
  const withoutDeleted = await renamed(), withoutLive = await renamed();
  await withoutDeleted.takeOut(LAST);
  await withoutLive.takeOut(REPORT);
  assert.deepEqual([withoutDeleted.shown(), await withoutDeleted.goesWith(LAST), withoutLive.stored(), await withoutLive.goesWith(LAST)], [[LAST], true, [], false]);
});
