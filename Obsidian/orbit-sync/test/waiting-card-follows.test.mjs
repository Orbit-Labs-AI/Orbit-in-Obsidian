import assert from "node:assert/strict";
import test from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { parseAccess } = loader.createSandbox().source("orbit-collab-core/access.js");
const PLAN = "notes/plan.md", HALF = "notes/What next?.md", REFUSED = "Rules/plan.md", NEXT = "notes/next.md", SCHEME = "notes/scheme.md", OURS = "Alice has a third line of hers.", THEIRS = "Bob has another third line.";
const TEXT = `${Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the plan.`).join("\n")}\n`;
const write = line => text => text.replace("Line 3 of the plan.", line), dispute = bob => bob.edit(PLAN, write(THEIRS)), text = { kind: "text", ours: OURS, theirs: THEIRS };
const members = () => ["alice", "bob"].map(id => ({ id, label: id }));
const access = () => ({ rules: parseAccess(JSON.stringify({ schema: 1, enforce: true, rules: { "Rules/": { owners: ["bob"], editors: [] } } })).rules, admins: ["bob"], actor: "alice", key: "rules" });
const accessContext = () => ({ memberRoot: "", members: members(), decisionOf: null, requesterOf: "", key: "members" });

async function waitingPage(t, { act, waits = HALF }) {
  const team = await createTeam(t, {
    devices: ["alice", "bob"], files: { "README.md": "init\n", "Rules/README.md": "Bob's rules.\n", [PLAN]: TEXT },
    hooks: ({ name }) => ({ members, ...(name === "alice" ? { access, accessContext } : {}) }),
  }), { lab } = team, [alice, bob] = team.devices;
  const rename = (from, to) => { alice.rename(from, to); alice.engine.noteRenames([[from, to]]); };
  await team.run(["alice", "bob"]);
  rename(PLAN, waits);
  alice.edit(waits, write(OURS));
  await alice.sync("change");
  act(bob);
  await team.run(["bob", "alice"]);
  return { alice, rename, async outcome() {
    await team.run(["alice", "bob"]);
    await team.converged();
    const paths = lab.remotePaths().filter(p => !p.endsWith("README.md")), cards = paths.filter(p => p.includes("/conflicts/")).map(p => JSON.parse(lab.remoteText(p)));
    return { pages: paths.filter(p => p.endsWith(".md")), textOf: p => lab.remoteText(p), cards: cards.map(({ path, kind, ours, theirs }) => ({ path, kind, ours: ours.trim(), theirs: theirs.trim() })) };
  } };
}

for (const [what, { act = dispute, waits = HALF, name = NEXT, card = text, pages = [name] }] of Object.entries({
  "both changed one sentence, and it gets a name that is synced": {},
  "both changed one sentence, and it gets its old name again": { name: PLAN },
  "the team renamed it too": { act: bob => { bob.rename(PLAN, SCHEME); bob.engine.noteRenames([[PLAN, SCHEME]]); }, card: { kind: "special", ours: NEXT, theirs: SCHEME }, pages: [NEXT, SCHEME] },
  "the team deleted it": { act: bob => bob.remove(PLAN), card: { kind: "deleted", ours: "", theirs: "" } },
  "its first new place was refused, and it gets one that is allowed": { waits: REFUSED },
  "its first new place was refused, and it goes back": { waits: REFUSED, name: PLAN },
})) {
  test(`the card of a page that waits under a name that cannot be synced goes along with the page to its next name: ${what}`, async t => {
    const { rename, outcome } = await waitingPage(t, { act, waits });
    rename(waits, name);
    const { pages: found, textOf, cards } = await outcome();
    assert.deepEqual([found, textOf(name), cards], [pages, write(OURS)(TEXT), [{ path: name, ...card }]]);
  });

  test(`the card goes along when Obsidian ends right after the page got its next name: ${what}`, async t => {
    const { alice, rename, outcome } = await waitingPage(t, { act, waits });
    rename(waits, name);
    await alice.engine.saveRenames();
    alice.restart();
    await alice.sync("startup");
    const { pages: found, textOf, cards } = await outcome();
    assert.deepEqual([found, textOf(name), cards], [pages, write(OURS)(TEXT), [{ path: name, ...card }]]);
  });
}

test("the card of a waiting page also goes along when only the letter case of its name changes in between", async t => {
  const { alice, rename, outcome } = await waitingPage(t, { act: dispute }), LOWER = "notes/what next?.md";
  rename(HALF, LOWER);
  await alice.sync("change");
  rename(LOWER, NEXT);
  const { pages, textOf, cards } = await outcome();
  assert.deepEqual([pages, textOf(NEXT), cards], [[NEXT], write(OURS)(TEXT), [{ path: NEXT, ...text }]]);
});
