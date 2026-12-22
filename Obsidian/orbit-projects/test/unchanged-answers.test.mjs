import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pullRequest } from "./helpers/fake-github.mjs";
import { createViewEnv } from "./helpers/view-env.mjs";

const require = createRequire(import.meta.url);
const list = { repo: "o/r", kind: "pulls", state: "open" };
const shown = fake => fake.log.filter(e => e.path !== "/user").map(e => e.page + " " + (e.conditional ? "conditional" : "full") + " " + e.status);

async function session(t, repos) {
  const h = await createViewEnv({ repos: { "o/r": repos }, open: false });
  t.after(() => h.close());
  return h;
}

test("an unchanged list costs one conditional request per page, also when the 304 names the ETag without W/", async t => {
  const h = await session(t, { pulls: Array.from({ length: 147 }, (_, i) => pullRequest("o/r", 200 - i)) });
  await h.plugin.data.loadList(list);
  h.fake.reset();
  await h.plugin.data.loadList(list);
  assert.deepEqual(shown(h.fake), ["1 conditional 304", "2 conditional 304"]);
});

test("a list that is read in full checks its earlier pages with the tags it has just received", async t => {
  const h = await session(t, { pulls: Array.from({ length: 147 }, (_, i) => pullRequest("o/r", 200 - i)) });
  await h.plugin.data.loadList(list);
  h.fake.reset();
  await h.plugin.data.loadList(list, { fresh: true });
  assert.deepEqual(shown(h.fake), ["1 full 200", "2 full 200", "1 conditional 304"]);
});

test("Orbit Sync keeps its remote-head probe while the branch stands still", async t => {
  const h = await session(t, {});
  h.fake.state.refs.set("o/r:main", "a".repeat(40));
  await h.plugin.data.client();
  const { remoteHead } = require("../../orbit-sync/src/plugin.js").prototype;
  const sync = { team: { remoteHeadProbe: true }, probe: { refused: false, ignored: 0, last: new Map() }, teamManaged: () => true, plugin: () => h.plugin, reportInfo() {}, remoteHead };
  const changed = [];
  for (let i = 0; i < 6; i++) changed.push((await sync.remoteHead({ url: "https://github.com/o/r.git", branch: "main" }))?.changed ?? null);
  assert.deepEqual(changed, [true, false, false, false, false, false]);
  assert.equal(sync.probe.refused, false);
});
