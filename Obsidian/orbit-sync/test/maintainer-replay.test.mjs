import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { forAll } from "../../orbit-testkit/random.mjs";
import { countingGit, require, scratch, trust } from "./config-fixtures.mjs";

const { replay } = require("../src/maintainer-list"), { mergeFile } = require("../src/merge");
const PEOPLE = ["maint", "carol", "dave", "erin", "mallory", "bob"], FIRST = "first", SYNC = "Tools/obsidian/sync.json", sorted = list => [...list].sort().join();

const setting = (...ids) => ({ plugins: Object.fromEntries(ids.map(id => [id, { policy: "local" }])) }), NOTE = null, ELSEWHERE = false;
const named = (...maintainers) => ({ maintainers }), REFUSED = "refused", OTHERS = "other maintainers";
const STORIES = {
  "a hand-over meets another change by the former maintainer (47)": {
    start: ["maint", "", named("maint")], handover: ["maint", "start", named("dave")], other: ["maint", "start", setting("alpha")], joined: ["maint", "other handover"], next: ["dave", "joined", setting("beta")],
    says: { joined: ["dave", "joined"], next: ["dave", "next"] },
  },
  "it arrives after the new maintainer has changed the list (47)": {
    start: ["maint", "", named("maint")], handover: ["maint", "start", named("dave")], later: ["dave", "handover", named("dave", "erin")], other: ["maint", "start", setting("alpha")], joined: ["maint", "other later"],
    says: { joined: ["dave erin", "joined"] },
  },
  "a maintainer hands over to the other one, his second device had changed the file (52)": {
    start: ["maint", "", named("maint", "carol")], handover: ["maint", "start", named("carol")], other: ["maint", "start", setting("alpha")], joined: ["maint", "other handover"],
    says: { joined: ["carol", "joined"] },
  },
  "a maintainer steps down, her second device had changed the file (52)": {
    start: ["maint", "", named("maint", "carol")], down: ["carol", "start", named("maint")], other: ["carol", "start", setting("alpha")], joined: ["carol", "other down"],
    says: { joined: ["maint", "joined"] },
  },
  "somebody who was taken off had changed another setting (52)": {
    start: ["maint", "", named("maint", "carol")], off: ["maint", "start", named("maint")], late: ["carol", "start", setting("alpha")], joined: ["carol", "late off"], note: ["maint", "off", NOTE], busy: ["maint", "note joined"],
    says: { joined: ["maint", "joined"], busy: ["maint", "joined"] },
  },
  "somebody who was taken off had taken somebody on while in charge (52)": {
    start: ["maint", "", named("maint", "carol")], off: ["maint", "start", named("maint")], late: ["carol", "start", named("maint", "carol", "erin")], joined: ["carol", "late off"], note: ["maint", "off", NOTE], busy: ["maint", "note joined"], next: ["maint", "busy", named("maint")],
    says: { joined: ["erin maint", "late", OTHERS], busy: ["erin maint", "late", OTHERS], next: ["maint", "next"] },
  },
  "somebody who was taken off had changed the same setting (52)": {
    start: ["maint", "", { ...named("maint", "carol"), ...setting("alpha") }], off: ["maint", "start", { ...named("maint"), plugins: { alpha: { policy: "shared" } } }], late: ["carol", "start", { plugins: { alpha: { policy: "keys", keys: ["a"] } } }], joined: ["carol", "late off"],
    says: { joined: ["maint", "off", REFUSED] },
  },
  "somebody who was taken off names only herself, after the team got a new maintainer (52)": {
    start: ["maint", "", named("maint", "carol")], swap: ["maint", "start", named("maint", "dave")], alone: ["dave", "swap", named("dave")], late: ["carol", "start", named("carol")], joined: ["carol", "late alone"],
    says: { joined: ["dave", "alone", REFUSED] },
  },
  "a merge brings an older copy of the file back": {
    start: ["maint", "", named("maint", "carol")], off: ["maint", "start", named("maint")], old: ["carol", "start", ELSEWHERE], hers: ["carol", "old off", "start"], his: ["maint", "old off", "start"],
    says: { hers: ["maint", "off", REFUSED], his: ["maint", "his", OTHERS] },
  },
  "a maintainer is replaced, his device had changed another setting (56)": {
    start: ["maint", "", named("maint", "carol")], swap: ["maint", "start", named("maint", "dave")], late: ["carol", "start", setting("alpha")], joined: ["carol", "late swap"],
    says: { joined: ["dave maint", "joined"] },
  },
  "a member puts an old copy of the file back": {
    start: ["maint", "", { ...named("maint"), ...setting("alpha") }], change: ["maint", "start", setting("beta")], copy: ["bob", "change", "start"], note: ["maint", "change", NOTE], joined: ["maint", "note copy"], own: ["maint", "change", setting("gamma")], both: ["maint", "own copy"],
    says: { copy: ["maint", "change", REFUSED], joined: ["maint", "change", REFUSED], both: ["maint", "own", REFUSED] },
  },
  "a member writes herself into the list (41)": {
    start: ["maint", "", named("maint")], hers: ["mallory", "start", named("maint", "mallory")], note: ["maint", "start", NOTE], joined: ["maint", "note hers"], own: ["maint", "start", setting("alpha")], both: ["maint", "own hers"],
    over: ["maint", "both", setting("beta")], back: ["maint", "both", "own"], wanted: ["maint", "back", named("maint", "mallory")],
    says: { hers: ["maint", "start", REFUSED], joined: ["maint", "start", REFUSED], both: ["maint", "own", REFUSED], over: ["maint", "over", OTHERS], back: ["maint", "back"], wanted: ["maint mallory", "wanted"] },
  },
  "a member takes a maintainer off the list (41)": {
    start: ["maint", "", named("maint", "dave")], hers: ["mallory", "start", named("maint")], note: ["maint", "start", NOTE], joined: ["maint", "note hers"], own: ["maint", "start", setting("alpha")], both: ["maint", "own hers"], over: ["maint", "both", setting("beta")],
    says: { joined: ["dave maint", "start", REFUSED], both: ["dave maint", "own", REFUSED], over: ["dave maint", "over", OTHERS] },
  },
  "a member changes another setting (43)": {
    start: ["maint", "", named("maint")], hers: ["mallory", "start", setting("alpha")], own: ["maint", "start", setting("beta")], both: ["maint", "own hers"],
    says: { both: ["maint", "own", REFUSED] },
  },
  "a member breaks the file, and the maintainer who repairs it overlooks a name": {
    start: ["maint", "", named("maint")], broken: ["mallory", "start", "{"], repaired: ["maint", "broken", named("maint", "mallory")], right: ["maint", "repaired", named("maint")],
    says: { broken: ["maint", "start", REFUSED], repaired: ["maint", "repaired", OTHERS], right: ["maint", "right"] },
  },
  "the history was replaced by a stranger's (31)": {
    start: ["mallory", "", named("mallory")], next: ["mallory", "start", named("mallory", "bob")], knows: ["maint"],
    says: { next: ["maint", undefined, "unsettled"] },
  },
  "two maintainers take each other off": {
    start: ["maint", "", named("maint", "carol")], one: ["maint", "start", named("maint")], other: ["carol", "start", named("carol")], joined: ["carol", "other one"], both: ["carol", "joined", named("carol", "maint")], settled: ["carol", "both", named("carol")],
    says: { joined: ["carol maint", "joined", OTHERS], both: ["carol maint", "both"], settled: ["carol", "settled"] },
  },
  "both maintainers step down at the same time": {
    start: ["maint", "", named("maint", "carol")], one: ["maint", "start", named("carol")], other: ["carol", "start", named("maint")], joined: ["carol", "other one"], third: ["maint", "start", named("maint", "carol", "dave")], all: ["maint", "third joined"],
    says: { joined: ["carol maint", "joined", OTHERS], all: ["carol dave maint", "all"] },
  },
  "each of two maintainers takes somebody on": {
    start: ["maint", "", named("maint", "carol")], one: ["maint", "start", { ...named("maint", "carol", "dave"), ...setting("alpha") }], other: ["carol", "start", named("maint", "carol", "erin")], joined: ["carol", "other one"], all: ["dave", "joined", named("maint", "carol", "dave", "erin")],
    says: { joined: ["carol dave erin maint", "joined", OTHERS], all: ["carol dave erin maint", "all"] },
  },
  "a maintainer hands over on one device and takes somebody on on the other": {
    start: ["maint", "", named("maint")], one: ["maint", "start", named("dave")], next: ["dave", "one", setting("alpha")], other: ["maint", "start", named("maint", "erin")], joined: ["maint", "other one"], later: ["maint", "other next"],
    says: { joined: ["dave erin", "other", OTHERS], later: ["dave erin", "later", OTHERS] },
  },
  "one maintainer names two successors on two devices": {
    start: ["maint", "", named("maint")], one: ["maint", "start", named("dave")], other: ["maint", "start", named("erin")], joined: ["maint", "other one"],
    says: { joined: ["dave erin", "other", OTHERS] },
  },
  "a maintainer hands over while the other one takes him off": {
    start: ["maint", "", named("maint", "carol")], one: ["maint", "start", named("maint")], other: ["carol", "start", named("erin")], joined: ["carol", "other one"],
    says: { joined: ["erin", "other"] },
  },
  "somebody is taken on on both sides, and off again on one": {
    start: ["maint", "", named("maint", "carol")], one: ["maint", "start", named("maint", "carol", "dave")], other: ["carol", "start", named("maint", "carol", "dave")], again: ["carol", "other", named("maint", "carol")], joined: ["maint", "one again"],
    says: { joined: ["carol maint", "joined", OTHERS] },
  },
  "somebody is taken off twice and taken on again by one who knew of one time only": {
    start: ["maint", "", named("maint", "carol", "dave")], off: ["maint", "start", named("maint", "dave")], back: ["maint", "off", named("maint", "carol", "dave")], other: ["dave", "start", named("maint", "dave")], joined: ["dave", "other back"], known: ["maint", "joined", named("maint", "carol", "dave")],
    says: { joined: ["dave maint", "joined"], known: ["carol dave maint", "known"] },
  },
  "a merge by hand names somebody new": {
    start: ["maint", "", named("maint")], handover: ["maint", "start", named("dave")], other: ["maint", "start", setting("alpha")], daves: ["dave", "handover other", named("dave", "erin")], his: ["maint", "other handover", named("maint", "erin")], hers: ["mallory", "handover other", named("dave", "mallory")], plain: ["mallory", "handover other"],
    says: { daves: ["dave erin", "daves"], his: ["dave", "handover, joined", REFUSED], hers: ["dave", "handover, joined", REFUSED], plain: ["dave", "plain"] },
  },
  "the last maintainer takes the last name off, deletes the file or breaks it": {
    start: ["maint", "", named("maint")], none: ["maint", "start", named()], again: ["maint", "none", named("dave")], other: ["maint", "none", ELSEWHERE], after: ["maint", "other", named("dave")], gone: ["maint", "start", undefined], anew: ["maint", "gone", named("maint", "dave")], broken: ["maint", "start", "{"], repaired: ["maint", "broken", named("maint", "dave")],
    says: { none: ["maint", "none", OTHERS], again: ["dave", "again"], after: ["dave", "after"], gone: ["maint", "gone"], anew: ["dave maint", "anew"], broken: ["maint", "broken"], repaired: ["dave maint", "repaired"] },
  },
};

function history(random) {
  const commits = new Map(), devices = [], text = sha => commits.get(sha).text, below = sha => commits.get(sha).below;
  const commit = (author, from, written, { isSigned = true, hand = false } = {}) => {
    const sha = commits.size ? `c${commits.size}` : FIRST;
    commits.set(sha, { sha, author, from, text: written, isSigned, hand, touches: !from.length || from.some(p => String(text(p)) !== String(written)), below: new Set([sha, ...from.flatMap(p => [...below(p)])]) });
    return sha;
  };
  const some = share => PEOPLE.filter(() => random.bool(share));
  let team = commit("maint", [], ["maint", ...some(0.3)].filter((name, n, all) => all.indexOf(name) === n));
  for (let n = 0; n < 5; n += 1) devices.push({ owner: random.bool(0.7) ? random.pick(text(FIRST)) : random.pick(PEOPLE), at: team });
  const other = list => (list || []).filter(() => random.bool(0.75)).concat(random.bool(0.6) ? without(some(0.25), list || []) : []);
  const edits = [
    [4, now => other(now)], [2, now => now], [1, () => text(random.pick([...commits.keys()]))], [0.4, () => []], [0.4, () => null], [0.3, () => undefined],
  ];
  const join = (ours, theirs) => {
    const [a, b] = [text(ours), text(theirs)], shared = [...below(ours)].filter(sha => below(theirs).has(sha)), start = text(shared.at(-1));
    if (String(a) === String(b) || String(b) === String(start)) return a;
    if (String(a) === String(start)) return b;
    return !a || !b || random.bool(0.4) ? a : [...new Set([...a, ...b])].filter(name => !(start || []).includes(name) || (a.includes(name) && b.includes(name)));
  };
  const share = device => {
    if (below(device.at).has(team)) team = device.at;
    else if (below(team).has(device.at)) device.at = team;
    else {
      const by = random.bool(0.15) ? other(text(team)) : undefined;
      team = device.at = commit(device.owner, [device.at, team], by || join(device.at, team), { hand: Boolean(by) });
    }
  };
  for (let steps = random.int(3, 14); steps > 0; steps -= 1) {
    const device = random.pick(devices);
    if (random.bool(0.35)) share(device);
    else device.at = commit(device.owner, [device.at], random.weighted(edits)(text(device.at)), { isSigned: !random.bool(0.1) });
  }
  for (const device of devices) share(device);
  return { commits, team };
}
const without = (list, others) => list.filter(name => !others.includes(name));
const written = commits => sha => { const c = commits.get(sha); return c.touches ? { author: c.author, names: c.text, isSigned: c.isSigned, isMerge: c.from.length > 1 } : null; };
const graphOf = (commits, order = [...commits.keys()]) => ({ order, parents: new Map([...commits.values()].map(c => [c.sha, c.from])) });
const listsOf = (commits, order) => replay(graphOf(commits, order), FIRST, written(commits)).lists;

function judge({ commits, team }, random) {
  const lists = listsOf(commits), all = [...commits.values()], mayWrite = c => c.from.some(p => lists.get(p).includes(c.author)), inCharge = c => mayWrite(c) && c.isSigned;
  const wrote = (c, name) => c.text?.includes(name) && !c.from.some(p => commits.get(p).text?.includes(name));
  const said = commit => sha => `${commit.sha} ${commit.author} ${sha || ""}`;
  for (const c of all) {
    const list = lists.get(c.sha), above = [...c.below].map(sha => commits.get(sha)), what = said(c)();
    assert.ok(list.length > 0, `somebody is always in charge: ${what}`);
    for (const name of list) {
      assert.ok(above.some(w => (w.sha === FIRST || inCharge(w)) && w.text?.includes(name)) && above.some(w => (w.sha === FIRST || mayWrite(w)) && wrote(w, name)), `somebody in charge wrote ${name} there: ${what}`);
    }
    for (const p of c.from) for (const name of without(lists.get(p), list)) {
      const taken = above.filter(w => w.sha === c.sha || !commits.get(p).below.has(w.sha));
      assert.ok(taken.some(w => inCharge(w) && w.text && !w.text.includes(name)), `somebody in charge took ${name} off: ${what}`);
    }
    if (c.from.length !== 1 || !c.touches) continue;
    if (!inCharge(c)) assert.equal(sorted(list), sorted(lists.get(c.from[0])), `a commit without the right changes nobody: ${what}`);
    for (const name of without(lists.get(c.from[0]), list)) for (const later of all) if (later !== c && later.below.has(c.sha) && lists.get(later.sha).includes(name)) {
      const back = [...later.below].map(sha => commits.get(sha)).filter(w => w !== c && w.below.has(c.sha));
      assert.ok(back.some(w => (inCharge(w) && w.text?.includes(name)) || (w.from.length > 1 && !lists.get(w.from[0]).some(x => lists.get(w.from[1]).includes(x)))), `who was taken off is back only by somebody who knew it: ${name}, ${what}, ${later.sha}`);
    }
  }
  for (const c of random.shuffle(all).slice(0, 4)) {
    const seen = [...commits.keys()].filter(sha => c.below.has(sha)), device = listsOf(commits, seen);
    for (const sha of seen) assert.equal(device.get(sha).join(), lists.get(sha).join(), `a device that has seen no more than ${c.sha} says the same about ${sha}`);
  }
  const order = [], left = random.shuffle([...commits.keys()]);
  while (left.length) order.push(...left.splice(left.findIndex(sha => commits.get(sha).from.every(p => order.includes(p))), 1));
  const again = listsOf(commits, order);
  for (const sha of order) assert.equal(sorted(again.get(sha)), sorted(lists.get(sha)), `the order in which Git lists the history does not matter: ${sha}`);
  for (const merge of all.filter(c => c.from.length > 1 && !c.hand)) {
    const strangers = new Map(commits).set(merge.sha, { ...merge, author: "nobody" });
    assert.equal(sorted(listsOf(strangers).get(merge.sha)), sorted(lists.get(merge.sha)), `whose device joins two sides does not matter: ${merge.sha}`);
  }
  const chief = random.pick(lists.get(team)), wish = ["frank", ...PEOPLE.filter(() => random.bool(0.3))], put = (sha, from, list) => commits.set(sha, { sha, author: chief, from: [from], text: list, isSigned: true, touches: true, below: new Set() });
  put("asked", team, lists.get(team));
  put("wish", "asked", wish);
  const last = listsOf(commits);
  assert.deepEqual([sorted(last.get("asked")), sorted(last.get("wish"))], [sorted(lists.get(team)), sorted(wish)], "who saves the names in charge can then change the list as they like");
}

function repositoryOf(t, stories) {
  const s = scratch(), marks = `${s.root}/marks`, lines = [], ids = new Map(), texts = new Map(), above = new Map();
  t.after(() => s.cleanup());
  const parsed = text => { try { return JSON.parse(text); } catch { return { schema: 1, plugins: {} }; } }, bytes = text => (text === undefined ? null : Buffer.from(text));
  for (const [what, { says, knows, ...steps }] of Object.entries(stories)) for (const [name, [author, parents, change]] of Object.entries(steps)) {
    const id = `${what}: ${name}`, from = parents.split(" ").filter(Boolean).map(parent => `${what}: ${parent}`), found = from.map(parent => texts.get(parent)), at = ids.size + 1;
    above.set(id, new Set([id, ...from.flatMap(parent => [...above.get(parent)])]));
    if (from.length > 1) {
      const start = [...above.get(from[0])].filter(other => above.get(from[1]).has(other)).sort((a, b) => ids.get(b) - ids.get(a))[0];
      found.unshift(mergeFile({ path: SYNC, base: bytes(texts.get(start)), ours: bytes(found[0]), theirs: bytes(found[1]) }).content.toString("utf8"));
    }
    const text = change === NOTE || change === ELSEWHERE || (change === undefined && from.length > 1) ? found[0] : change === undefined || change === "{" ? change : typeof change === "string" ? texts.get(`${what}: ${change}`)
      : `${JSON.stringify({ schema: 1, ...parsed(found[0]), ...change, plugins: { ...parsed(found[0]).plugins, ...change.plugins } }, null, 2)}\n`;
    ids.set(id, at);
    texts.set(id, text);
    const who = `${author} <${author}@users.noreply.github.com> ${1700000000 + at * 60} +0000`, data = value => `data ${Buffer.byteLength(value)}\n${value}\n`;
    lines.push(`commit refs/heads/story-${at}\nmark :${at}\nauthor ${who}\ncommitter ${who}\n${data(name)}`, ...from.map((parent, n) => `${n ? "merge" : "from"} :${ids.get(parent)}\n`));
    lines.push(text === undefined ? (texts.get(from[0]) === undefined ? "" : `D ${SYNC}\n`) : `M 100644 inline ${SYNC}\n${data(text)}`, `M 100644 inline ${change === ELSEWHERE ? ".obsidian/app.json" : "note.md"}\n${data(id)}`);
  }
  execFileSync("git", ["fast-import", "--quiet", `--export-marks=${marks}`], { cwd: s.maint, env: s.env, input: lines.join("") });
  const shas = new Map(fs.readFileSync(marks, "utf8").trim().split("\n").map(line => line.slice(1).split(" ")).map(([at, sha]) => [Number(at), sha]));
  return { git: countingGit(s.maint, s.env).git, shaOf: id => shas.get(ids.get(id)), nameOf: sha => [...ids].find(([, at]) => shas.get(at) === sha)?.[0].split(": ").at(-1) };
}

test("who is in charge, and which version of the file counts, when members, maintainers and their other devices change it at the same time", async t => {
  const { git, shaOf, nameOf } = repositoryOf(t, STORIES), options = { configDir: ".obsidian", syncPaths: [SYNC, "tools/obsidian/sync.json"] }, wanted = {}, found = {};
  const ask = async (what, tip, knows) => {
    const context = { headOid: shaOf(`${what}: ${tip}`), signatures: new Map() }, chain = await trust.maintainerAuthority(git, { ...options, context, anchor: knows }), who = await trust.authorship(git, SYNC, chain, [], null, { ...options, context });
    const said = who.unsettled ? "unsettled" : who.reason ? OTHERS : who.trusted ? "" : REFUSED;
    return [[...chain.maintainers].sort().join(" "), who.from ? `${nameOf(who.from)}, joined` : nameOf(who.sha), ...(said ? [said] : [])];
  };
  for (const [what, { says, knows }] of Object.entries(STORIES)) {
    wanted[what] = says;
    found[what] = Object.fromEntries(await Promise.all(Object.keys(says).map(async tip => [tip, await ask(what, tip, knows)])));
  }
  assert.deepEqual(found, wanted);
});

test("in any history somebody is in charge, only people whom somebody in charge named, and every device says the same", async () => {
  let turn = 0;
  await forAll({ name: "maintainers", trials: 4000, seed: 20261223, gen: random => ({ random, story: history(random) }), check: ({ random, story }) => { turn += 1; judge(story, random); } });
  assert.equal(turn, 4000);
});
