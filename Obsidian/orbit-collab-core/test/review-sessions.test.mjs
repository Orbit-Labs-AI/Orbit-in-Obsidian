import { test } from "node:test";
import assert from "node:assert/strict";
import { createRandom } from "../../orbit-testkit/random.mjs";
import { PAGE, pageText, reviewTeam } from "./helpers/review-team.mjs";

const MEMBERS = ["alice", "bob", "carol", "dave"], REVIEWERS = MEMBERS.slice(1), STEPS = 24;
const pagesOf = device => [...device.disk.keys()].filter(path => path.startsWith("Docs/"));
const namedBy = logins => `Reviewer:\n${logins.map(login => `  - ${login}\n`).join("")}`;
const seen = (device, path) => { const row = device.row(path); return row ? [row.state, row.round, row.decisionId, row.requester].join(" ") : "none"; };

async function session(t, seed) {
  const random = createRandom(seed), team = reviewTeam(t, { members: MEMBERS, files: { [PAGE]: pageText(["bob"], { authors: random.bool() ? ["agent"] : ["alice"] }) } });
  const devices = [], log = [];
  for (const login of MEMBERS) devices.push(await team.device(login));
  const take = async (device, path, to) => {
    log.push(`${device.login} ${to} ${path}`);
    const row = await device.step(to, { file: path, expected: device.row(path).state }).catch(error => assert.fail(`${log.join(", ")}: ${error.message}`));
    assert.equal(row.state, to, log.join(", "));
  };
  const actions = {
    async step(device, path) { const next = device.row(path)?.next; if (next?.length) await take(device, path, random.pick(next)); },
    async ask(device, path) { if (device.row(path)?.canRequest) await device.run(reviews => reviews.request(path)); },
    async reviewers(device, path) { device.edit(text => text.replace(/Reviewer:\n(?: {2}- [a-z]+\n)+/, namedBy(random.shuffle(REVIEWERS).slice(random.int(1, 2)))), path); },
    async copy(device, path) { if (pagesOf(device).length < 3) device.write(`Docs/copy ${log.length} ${device.login}.md`, device.text(path)); },
    async sync(device) { await team.sync(device, random.pick(devices.filter(other => other !== device))); },
  };
  for (let step = 0; step < STEPS; step++) {
    await team.pass(random.int(1, 90000));
    const device = random.pick(devices), name = random.weighted([[10, "step"], [2, "ask"], [2, "reviewers"], [1, "copy"], [5, "sync"]]);
    if (name !== "step") log.push(`${device.login} ${name}`);
    await actions[name](device, random.pick(pagesOf(device)));
  }
  await team.sync();
  return { team, devices, take, log };
}

for (const seed of [3, 7, 11, 19, 23, 31, 43, 59]) {
  test(`session ${seed} of four members with a page, its copies and changing reviewers: every offered step is taken, the devices agree and each review can be finished`, async t => {
    const { team, devices, take, log } = await session(t, seed), paths = pagesOf(devices[0]);
    for (const path of paths) {
      assert.equal(new Set(devices.map(device => seen(device, path))).size, 1, `${path}: ${devices.map(device => seen(device, path)).join(" / ")} after ${log.join(", ")}`);
      if (devices[0].row(path).state !== "approved") await take(devices.find(device => device.row(path).next.includes("approved")), path, "approved");
    }
    await team.sync();
    for (const device of devices) {
      assert.deepEqual(paths.map(path => device.row(path).state), paths.map(() => "approved"), log.join(", "));
      assert.equal(new Set(paths.map(path => device.row(path).decisionId)).size, paths.length, "each page has a review of its own");
    }
  });
}
