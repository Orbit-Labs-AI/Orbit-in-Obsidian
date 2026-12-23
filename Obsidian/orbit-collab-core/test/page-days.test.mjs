import { test } from "node:test";
import assert from "node:assert/strict";

import { createRandom } from "../../orbit-testkit/random.mjs";
import { createHistory, decisionAbout, pageWithId, startDevice, threadOn, uuid } from "./helpers/lifecycle-devices.mjs";

const NAMES = ["Notes/a.md", "Notes/b.md", "Notes/c.md", "Notes/周报.md"], [HOME] = NAMES, OURS = 1, DECISION = uuid(1), THREAD = uuid(2);
const DAYS = 40, STEPS = 7, STEP_KINDS = ["rename", "rename", "delete", "write", "put back", "put back", "restart"], members = ["alice", "bob"].map(id => ({ id, label: id }));
const textOf = page => pageWithId(8 + page, "page " + page + "\n");

async function dayOf(t, seed) {
  const random = createRandom(seed), log = ["day " + seed], live = new Map([[HOME, OURS]]), { git, commit } = createHistory();
  let minute = 0, count = OURS, diedAt = "";
  const record = (login, ...changes) => commit(changes, { login, minute: (minute += random.int(1, 150)) });
  commit([["A", HOME, textOf(OURS)]], { minute: -5 });
  const device = await startDevice(t, { [HOME]: textOf(OURS) }, { admins: ["alice"], members, git });
  await device.documents.taskStoreOf(device.app).saveDocument(HOME, { permission: "owner", priority: "high" });
  await device.journal.mutate("decision", DECISION, decisionAbout(HOME));
  await device.journal.mutate("comment", THREAD, threadOn(THREAD, HOME));

  const steps = {
    async rename(login, used, free) {
      if (!used.length || !free.length) return "";
      const from = random.pick(used), to = random.pick(free), page = live.get(from);
      live.delete(from);
      live.set(to, page);
      if (login === "alice") await device.vault.rename(device.file(from), to); else { device.drop(from); device.put(to, textOf(page)); }
      record(login, ["R", to, textOf(page), from]);
      return login + " renames page " + page + " from " + from + " to " + to;
    },
    async delete(_login, used) {
      if (!used.length) return "";
      const path = random.pick(used), page = live.get(path);
      live.delete(path);
      if (page === OURS) diedAt = path;
      await device.service.apply({ action: "delete", paths: [path] });
      record("alice", ["D", path, textOf(page)]);
      return "alice deletes page " + page + " at " + path;
    },
    async write(login, _used, free) {
      const path = random.pick(free), page = count + 1;
      if (!path) return "";
      live.set(path, count = page);
      device.put(path, textOf(page));
      record(login, ["A", path, textOf(page)]);
      return login + " writes page " + page + " at " + path;
    },
    async "put back"(login) {
      const path = diedAt;
      if (!path || live.has(path)) return "";
      diedAt = "";
      live.set(path, OURS);
      device.put(path, textOf(OURS));
      record(login, ["A", path, textOf(OURS)]);
      return login + " puts the page back at " + path;
    },
    async restart() { await device.restart(); return "restart"; },
  };
  const settle = async () => { for (let round = 0; round < 3; round += 1) { await device.settle(); device.app.workspace.trigger("orbit-moves:changed"); } await new Promise(resolve => setImmediate(resolve)); };
  const stateOf = async path => {
    const { items } = await device.service.impact({ action: "delete", paths: [path] }), { permission } = device.documents.readDocument(device.app, path);
    return [path, permission, ...items.map(({ key }) => key).sort()];
  };

  for (let step = 0; step < STEPS; step += 1) {
    const told = await steps[random.pick(STEP_KINDS)](random.pick(["alice", "bob"]), [...live.keys()], NAMES.filter(name => !live.has(name) && name !== diedAt));
    if (!told) continue;
    log.push(told);
    await settle();
    for (const [path, page] of live) assert.deepEqual(await stateOf(path), page === OURS ? [path, "owner", "comment:" + THREAD, "decision:" + DECISION] : [path, "team"], log.join("\n"));
  }
}

test("a page that is renamed, deleted and put back by its owner and a colleague keeps its restriction, its decision and its comment, and no page that uses one of its names gets them", async t => {
  for (let seed = 1; seed <= DAYS; seed += 1) await dayOf(t, seed);
});
