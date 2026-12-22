import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { awake, ballot, changesSharedFiles, comment, furnishedStore, headsIn, openStore, readable, receiptOf } from "./helpers/journal-store.mjs";

const outcomeOf = promise => promise.then(value => ({ value }), error => ({ error }));

const WRITES = {
  "an edited task": (journal, { task: id }, guard) => journal.mutate("task", id, { title: "Changed" }, guard),
  "a comment": (journal, { open, fresh }, guard) => journal.mutate("comment", fresh, comment(open), { expectedHeads: [], ...guard }),
  "a late vote that extends the deadline": (journal, { unanswered }, guard) => journal.mutate("ballot", `${unanswered}--alice`, ballot(unanswered, "a"), guard),
  "a decision that is reopened after it was packed": (journal, { packed }, guard) => journal.mutate("decision", packed, { status: "open", outcome: "" }, guard),
  "a deletion": (journal, { open }, guard) => journal.purge("decision", open, { ...headsIn(journal, open), ...guard }),
  "a deletion of something packed": async (journal, { packed }, guard) => journal.purge("decision", packed, { ...await awake(journal, packed), ...guard }),
  "a restored deletion": (journal, { deleted }, guard) => journal.restore(receiptOf(journal, deleted), guard),
  "a restored deletion that was packed": (journal, { deletedAndPacked }, guard) => journal.restore(receiptOf(journal, deletedAndPacked), guard),
  "an archived decision": (journal, { open }, guard) => journal.archive("decision", open, { ...headsIn(journal, open), ...guard }),
  "a decision taken out of the archive": (journal, { archived }, guard) => journal.unarchive("decision", archived, guard),
};
const OWN_WRITES = {
  ...WRITES,
  "a tie-break": (journal, { tied }, guard) => journal.tiebreak(tied, "a", guard),
  "a recorded extension": (journal, { unanswered }, guard) => journal.persistExtension(unanswered, guard),
};
const DISK_SHAPES = ["an edited task", "a late vote that extends the deadline", "a decision that is reopened after it was packed", "a restored deletion that was packed"];
const ADMIN_WRITES = {
  "the permission of someone else's task": (journal, { task: id }, guard) => journal.mutate("task", id, { permission: "owner" }, guard),
  "someone else's task, permission and title at once": (journal, { task: id }, guard) => journal.mutate("task", id, { permission: "owner", title: "Changed" }, guard),
  "an ended vote of someone else": (journal, { open }, guard) => journal.mutate("decision", open, { status: "closed", outcome: "a" }, guard),
  ...Object.fromEntries(["a decision that is reopened after it was packed", "a deletion", "a restored deletion", "a restored deletion that was packed", "an archived decision", "a decision taken out of the archive"].map(name => [name, WRITES[name]])),
};

describe("a change of the shared log appears whole, or not at all", () => {
  let furnished;
  before(async () => { furnished = await furnishedStore(); });

  async function played(run, { login = "alice", admins = [], at = -1, refused = false, happens = () => {} } = {}) {
    const store = openStore({ files: furnished.files, now: furnished.now, login, admins }), journal = await store.open();
    const ids = { ...furnished.ids, fresh: store.newId() }, start = store.files(), steps = [];
    const count = async (step, call) => {
      const here = steps.push(step) - 1 === at;
      if (here && refused) await happens({ store, journal });
      const value = await call();
      if (here && !refused) await happens({ store, journal });
      return value;
    };
    const outcome = await outcomeOf(run(journal, ids, { beforeWrite: () => { store.onCall = count; } }));
    store.onCall = null;
    return { store, journal, ids, start, steps, last: steps.findLastIndex(changesSharedFiles), outcome };
  }

  const beforeSharedWrites = ({ steps, last }) => [...steps.keys()].filter(at => at === last || (steps[at + 1] && changesSharedFiles(steps[at + 1])));
  const atWrites = ({ steps }) => [...steps.keys()].filter(at => ["write", "rename", "remove", "mkdir"].includes(steps[at].name));

  async function everyStep(run, { steps = beforeSharedWrites, ...options }, check) {
    const whole = await played(run, options);
    assert.equal(whole.outcome.error, undefined, `undisturbed it is saved: ${whole.outcome.error?.message}`);
    assert.ok(whole.last >= 0, "it changes the shared log");
    assert.deepEqual(whole.store.staged(), []);
    for (const at of steps(whole)) {
      const result = await played(run, { ...options, at });
      const where = `at step ${at + 1} of ${whole.steps.length}, ${result.steps[at]?.name} ${result.steps[at]?.paths.join(" -> ")}:`;
      assert.deepEqual(result.store.staged(), [], `${where} no temporary file stays`);
      await check({ ...result, whole, at, where });
    }
  }

  const refusedUnlessPublished = message => async ({ store, start, outcome, at, whole, where }) => {
    if (at >= whole.last) {
      assert.equal(outcome.error, undefined, `${where} its last file was already on its way`);
      return;
    }
    assert.ok(outcome.error, `${where} it says that it was saved`);
    assert.match(outcome.error.message, message, where);
    assert.deepEqual(store.files(), start, `${where} the shared log is as it was`);
  };

  for (const [name, run] of Object.entries(OWN_WRITES)) {
    it(`${name} is not saved under the old name when the account changes meanwhile`, () =>
      everyStep(run, { happens: ({ store }) => { store.login = "bob"; } }, refusedUnlessPublished(/account changed/)));

    it(`${name} is not saved by a journal that was closed meanwhile`, () =>
      everyStep(run, { happens: ({ journal }) => { void journal.dispose(); } }, refusedUnlessPublished(/turned off or updated/)));
  }

  for (const name of DISK_SHAPES) for (const [refused, how] of [[true, "refuses a step"], [false, "does a step and still reports an error"]]) {
    it(`${name} leaves nothing behind when the disk ${how}, and is saved at the next try`, () =>
      everyStep(WRITES[name], { steps: atWrites, refused, happens: () => { throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" }); } }, async ({ store, journal, ids, start, steps, at, outcome, where }) => {
        if (!refused && ["mkdir", "remove"].includes(steps[at].name)) {
          assert.equal(outcome.error, undefined, `${where} what it asked for is so`);
          return;
        }
        assert.match(outcome.error?.message ?? "saved", /EIO/, `${where} the caller hears of it`);
        assert.deepEqual(store.files(), start, `${where} the shared log is as it was`);
        await WRITES[name](journal, ids);
        await readable(await store.open(), where);
      }));
  }

  for (const [name, run] of Object.entries(ADMIN_WRITES)) {
    it(`${name}, changed by an admin, is not saved when the admin loses the role meanwhile`, () =>
      everyStep(run, { login: "carol", admins: ["carol"], happens: ({ store }) => { store.admins = []; } }, refusedUnlessPublished(/no longer an admin/)));
  }

  it("a tie-break is not saved when the team names another tie-breaker meanwhile", () =>
    everyStep(OWN_WRITES["a tie-break"], { happens: ({ store }) => { store.team = { ...store.team, tieBreaker: "bob" }; } }, refusedUnlessPublished(/Only the tie-breaker/)));

  it("a member who may edit the task anyway still saves it after losing the admin role", async () => {
    const { outcome, journal, ids } = await played(WRITES["an edited task"], { login: "carol", admins: ["carol"], at: 0, happens: ({ store }) => { store.admins = []; } });
    assert.equal(outcome.error, undefined);
    assert.equal(journal.get("task", ids.task).values.title, "Changed");
  });

  it("a write that still waits its turn when the journal closes is refused", async () => {
    const store = openStore({ files: furnished.files, now: furnished.now }), journal = await store.open(), start = store.files();
    const waiting = Object.values(OWN_WRITES).map(run => outcomeOf(Promise.resolve().then(() => run(journal, { ...furnished.ids, fresh: store.newId() }))));
    await Promise.resolve();
    void journal.dispose();
    for (const { error } of await Promise.all(waiting)) assert.match(error?.message ?? "saved", /turned off or updated/);
    assert.deepEqual(store.files(), start);
  });

  it("the caller sees the planned record first, then its guard is asked, and only then the first byte is written", async () => {
    for (const run of Object.values(OWN_WRITES)) {
      const store = openStore({ files: furnished.files, now: furnished.now }), journal = await store.open(), order = [], start = store.files();
      store.onCall = ({ name }, call) => { if (["write", "rename", "remove"].includes(name)) order.push("written"); return call(); };
      const guard = { onPending: () => { order.push("planned"); }, beforeWrite: () => { order.push("asked"); throw new Error("The guard says no"); } };
      await assert.rejects(Promise.resolve().then(() => run(journal, { ...furnished.ids, fresh: store.newId() }, guard)), /The guard says no/);
      assert.deepEqual(order.filter(step => step !== "planned"), ["asked"]);
      assert.equal(order.at(-1), "asked");
      assert.deepEqual([store.files(), store.staged()], [start, []]);
    }
  });
});
