import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { awake, busyStore, everything, openStore, PAGES, readable, receiptOf, settledStore } from "./helpers/journal-store.mjs";

const loose = store => Object.keys(store.files()).filter(path => path.includes("/log/events/"));

describe("a packing pass over a log with every kind of topic", () => {
  let busy;
  before(async () => { busy = await busyStore(); });

  const start = () => { const store = openStore(busy); store.later(2); return store; };
  const pass = async store => (await store.open(PAGES)).compact({ force: true });
  const shown = async store => everything(await store.open(PAGES));
  const settles = async (store, whole, where) => {
    store.later(2);
    const again = await pass(store), left = await store.open(PAGES);
    await readable(left, where);
    assert.deepEqual(await everything(left), whole, `${where} every record is there with its whole history`);
    assert.deepEqual([loose(store).length, store.disk.paths().filter(path => path.endsWith(".tmp"))], [4, []], `${where} only what is not settled keeps its files`);
    return again;
  };

  it("brings back what is split, removes what is left over, packs what is settled and leaves the rest", async () => {
    const store = start(), { packs, ...done } = await pass(store), whole = await shown(store), { ids } = busy;
    assert.deepEqual([packs.length, done], [1, { topics: 6, events: 15, removed: 20, repaired: 2, healed: 5, temporary: 3 }]);
    const names = ["asleep", "answeredLate", "editedLate", "restoredByAnOlderBuild", "cut", "discussed", "open"];
    assert.deepEqual(names.filter(name => !whole.listed[`decision/${ids[name]}`]), []);
    assert.deepEqual([whole.listed[`comment/${ids.late}`].values.text, whole.listed[`comment/${ids.edited}`].values.text], ["Late", "Edited"]);
    assert.deepEqual([Object.keys(whole.listed).length, Object.keys(whole.deleted)], [19, [`decision/${ids.deleted}`]]);
    assert.equal((await settles(store, whole, "after it")).reason, "not-ready");
  });

  it("loses no record wherever the program ends, and the next pass finishes the work", async () => {
    const done = start();
    await pass(done);
    const whole = await shown(done), back = `decision/${busy.ids.restoredByAnOlderBuild}`;
    const { writes } = await everyCrash({
      start,
      run: pass,
      check: async store => {
        const { listed, deleted } = await shown(store);
        assert.deepEqual({ listed: { ...listed, [back]: whole.listed[back] }, deleted }, whole, "every record is there before the next pass, too");
        await settles(store, whole, "after the next pass");
      },
    });
    assert.ok(writes >= 40, `the pass wrote only ${writes} times`);
  });
});

describe("a packing pass", () => {
  let settled, ids;
  before(async () => { settled = await settledStore(); ({ ids } = settled); });

  const start = () => openStore({ files: settled.files, now: settled.now });
  const temporary = store => store.disk.paths().filter(path => path.endsWith(".tmp"));

  async function whole(store, where) {
    const journal = await store.open();
    await readable(journal, where);
    for (const name of ["voted", "discussed"]) {
      await awake(journal, ids[name]);
      assert.deepEqual([journal.get("decision", ids[name]).values.status, journal.get("decision", ids[name]).history.length], ["closed", 2], where);
    }
    assert.deepEqual(journal.decisionBallots(ids.voted).map(vote => vote.values.choices), [["a"]], where);
    assert.equal(journal.get("comment", ids.comment).values.text, "A thought", where);
    const receipt = journal.receiptList().find(item => item.id === receiptOf(journal, ids.deleted));
    assert.equal(receipt.restorable, true, where);
    return journal;
  }

  async function finished(store, where) {
    await (await whole(store, where)).compact({ force: true });
    await whole(store, `${where} after the next pass`);
    assert.deepEqual(loose(store), [], `${where} the next pass moves everything into packs`);
  }

  for (const [how, happens, message] of [
    ["its journal closes", ({ journal }) => { void journal.dispose(); }, /turned off or updated/],
    ["the account changes", ({ store }) => { store.login = "bob"; }, /account changed/],
  ]) {
    it(`writes no pack and removes no file once ${how}`, async () => {
      const played = async at => {
        const store = start(), journal = await store.open(), calls = [];
        store.onCall = async (step, call) => {
          const here = calls.push(step) - 1 === at, value = await call();
          if (here) happens({ store, journal });
          return value;
        };
        const error = await journal.compact({ force: true }).then(() => null, reason => reason);
        store.onCall = null;
        return { store, calls, error };
      };
      const { calls } = await played(-1), packs = at => calls[at + 1]?.paths.some(path => path.includes("/log/packs/"));
      const removes = at => how === "its journal closes" && calls[at + 1]?.name === "remove";
      const changes = [...calls.keys()].filter(at => (calls[at + 1]?.name === "rename" && packs(at)) || removes(at));
      assert.ok(changes.length >= 2, "the pass writes a pack");
      for (const at of changes) {
        const { store, error } = await played(at), where = `before ${calls[at + 1].name} ${calls[at + 1].paths.at(-1)}:`;
        if (calls[at + 1].name === "rename") {
          assert.match(error?.message ?? "finished", message, where);
          assert.deepEqual(store.disk.tree(), settled.files, `${where} nothing has changed`);
        }
        assert.deepEqual(temporary(store), [], `${where} no temporary file stays`);
        store.login = "alice";
        await finished(store, where);
      }
    });
  }
});
