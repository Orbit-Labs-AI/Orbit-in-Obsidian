import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createTeam } from "../../orbit-testkit/devices.mjs";

const LIST = ".obsidian/community-plugins.json", APP = ".obsidian/app.json", NOTE = "notes/plan.md";
const TEAM = { [LIST]: "[\"orbit-sync\"]\n", [APP]: "{\n  \"tabSize\": 4\n}\n" }, OWN = { [LIST]: "[]\n", [APP]: "{\n  \"tabSize\": 8\n}\n" };
const isSetting = item => item.path.startsWith(".obsidian/");

async function member(t, { autocrlf = false } = {}) {
  const undone = [];
  const team = await createTeam(t, {
    devices: ["bob"], files: { "README.md": "init\n", [NOTE]: "one\n", ...TEAM },
    hooks: { filterCommit: list => ({ stage: list.filter(item => !isSetting(item)).map(item => item.path), revert: list.filter(isSetting).map(item => item.path) }), afterRevert: paths => { undone.push(...paths); } },
  }), bob = team.device("bob");
  if (autocrlf) bob.git("config", "core.autocrlf", "true");
  await bob.sync();
  for (const [path, text] of Object.entries(OWN)) bob.write(path, text);
  return { team, bob, undone, clean: () => bob.git("status", "--porcelain", "--untracked-files=all").trim() };
}

describe("a member's change to the team's settings that Orbit Sync undoes", () => {
  it("leaves the file whole at every moment, and no Git command writes it that ends together with Obsidian on Windows", async t => {
    const { bob, undone, clean } = await member(t), from = bob.disk.log.length, seen = new Map(Object.keys(TEAM).map(path => [path, new Set()]));
    bob.faults.after("*", { times: Infinity }, () => { for (const [path, texts] of seen) texts.add(bob.text(path)); });
    await bob.sync();
    for (const [path, texts] of seen) assert.deepEqual([...texts], [OWN[path], TEAM[path]], path);
    assert.deepEqual(bob.disk.log.slice(from).map(entry => entry.op).filter(op => /^git (?:checkout|merge|reset|restore|stash|read-tree -u)$/.test(op)), []);
    assert.deepEqual([undone.sort(), clean(), bob.status().state], [[APP, LIST], "", "synced"]);
    assert.equal(bob.disk.exists(".git/orbit-sync/landing/taken"), false);
  });

  it("brings back a settings file that is missing", async t => {
    const { bob, clean } = await member(t);
    bob.remove(LIST);
    await bob.sync();
    assert.deepEqual([bob.text(LIST), clean()], [TEAM[LIST], ""]);
  });

  it("writes the line ends that Git writes on this device", async t => {
    const { bob, clean } = await member(t, { autocrlf: true });
    await bob.sync();
    assert.deepEqual([bob.text(LIST), bob.text(APP), clean()], [TEAM[LIST].replace(/\n/g, "\r\n"), TEAM[APP].replace(/\n/g, "\r\n"), ""]);
  });

  it("does not touch what is saved after it was judged; the next cycle judges that", async t => {
    const { bob, undone, clean } = await member(t), newest = "[\"orbit-sync\",\"mine\"]\n";
    bob.faults.before("link", { path: LIST, nth: 1 }, () => bob.disk.outside.write(LIST, newest));
    await bob.sync();
    assert.deepEqual([bob.text(LIST), bob.text(APP), undone], [newest, TEAM[APP], [APP]]);
    await bob.sync("timer");
    assert.deepEqual([bob.text(LIST), undone, clean()], [TEAM[LIST], [APP, LIST], ""]);
  });

  it("goes on with the rest when a virus scanner takes away the version that is to come back", async t => {
    const { team, bob, undone, clean } = await member(t);
    bob.faults.before("open", { path: /landing\/fresh\/.*community-plugins\.json$/ }, ({ path }) => bob.disk.outside.remove(path));
    bob.write(NOTE, "one\ntwo\n");
    await bob.sync();
    assert.deepEqual([bob.text(LIST), undone, bob.status().state, team.lab.remoteText(NOTE)], [OWN[LIST], [APP], "synced", "one\ntwo\n"]);
    await bob.sync();
    assert.deepEqual([bob.text(LIST), undone, clean()], [TEAM[LIST], [APP, LIST], ""]);
  });

  it("waits while another program holds the file, whole and named, and holds up nothing else", async t => {
    const { team, bob, undone, clean } = await member(t);
    let held = true;
    bob.faults.before("rename", { path: /community-plugins\.json/, times: Infinity }, () => { if (held) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); });
    bob.write(NOTE, "one\ntwo\n");
    await bob.sync();
    assert.deepEqual([bob.text(LIST), bob.text(APP), undone, bob.status().state], [OWN[LIST], TEAM[APP], [APP], "synced"]);
    assert.deepEqual([team.lab.remoteText(NOTE), team.lab.remoteText(LIST)], ["one\ntwo\n", TEAM[LIST]]);
    assert.deepEqual(bob.status().skipped.map(item => item.path), [LIST]);
    held = false;
    await bob.sync();
    assert.deepEqual([bob.text(LIST), undone, clean(), bob.status().skipped], [TEAM[LIST], [APP, LIST], "", []]);
  });
});
