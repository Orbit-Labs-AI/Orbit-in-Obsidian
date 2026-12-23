import test from "node:test";
import assert from "node:assert/strict";
import { createTeam, build, release, file, syncFile, eachOrder, SYNC, LIST } from "./held-device.mjs";

const SELF = "orbit-sync", MAIN = file("tasks"), STYLES = file("tasks", "styles.css");
const base = { [SYNC]: syncFile(["maint"]), [LIST]: JSON.stringify(["tasks", SELF]), ...build("tasks", "v1").files, ...release({ [SELF]: "v1" }) };
const { [STYLES]: styles, ...noStyles } = base;
const running = device => { const plugin = device.plugins.plugins.tasks; return plugin?.started ? plugin.version : "off"; };

async function withTeam(files, work) {
  const team = createTeam(files);
  try { await work(team); } finally { team.cleanup(); }
}

test("a plugin that runs its previous build here comes back on when the member turns it off against the team's list", () => withTeam(base, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"], fails: (id, version) => (id === "tasks" && version === "v2" ? "throws in onload" : "") }).start();
  team.push("the update", build("tasks", "v2").files);
  await bob.cycle();
  assert.deepEqual([running(bob), bob.record().paths[MAIN].reason], ["v1", "load-failed"]);
  await bob.plugins.disablePlugin("tasks");
  bob.plugins.enabledPlugins.delete("tasks");
  bob.write(LIST, JSON.stringify([SELF]));
  await bob.cycle();
  await bob.cycle();
  assert.deepEqual([bob.read(LIST), running(bob), bob.config.problems.get("plugins-unverified")], [base[LIST], "v1", undefined]);
}));

test("an update loads although one file of the plugin is still kept back", () => withTeam(noStyles, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  team.push("a member adds a stylesheet", { [STYLES]: ".refused{}\n" }, "carol");
  await bob.cycle();
  assert.deepEqual([bob.read(STYLES), bob.record().paths[STYLES].reason], [null, "untrusted"]);
  team.push("the maintainers update the plugin", { [MAIN]: "tasks v2\n" });
  await bob.cycle();
  await bob.cycle();
  assert.deepEqual([bob.read(MAIN), running(bob)], ["tasks v2\n", "v2"]);
}));

test("a forged build that Git brought while Obsidian was closed stops running once the maintainers' build is back on the disk", () => withTeam({ ...base, ...release({ tasks: "v1", [SELF]: "v1" }) }, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  await bob.quit();
  team.push("a member changes the plugin", { [MAIN]: "tasks forged\n" }, "carol");
  bob.pullOnly();
  bob.open();
  const load = bob.loadPlugins;
  bob.loadPlugins = async () => { await load(); globalThis[Symbol.for("orbit-sync.loaded-at")].set("tasks", Date.now() - 10000); };
  await bob.start();
  await bob.cycle();
  assert.deepEqual([bob.read(MAIN), running(bob)], ["tasks v1\n", "v1"]);
}));

const RECORD = "held-config.json", busy = code => Promise.reject(Object.assign(new Error(code), { code }));
function whileFails(device, op, code) {
  const real = device.engine.fs, state = { fails: true };
  device.engine.fs = new Proxy(real, { get: (fs, name) => (typeof fs[name] !== "function" ? fs[name] : (file, ...rest) => (state.fails && name === op && String(file).includes(RECORD) ? busy(code) : fs[name](file, ...rest))) });
  return state;
}

for (const order of eachOrder) test(`a build that no maintainer wrote stops running once the record of kept files can be read, although it was locked through the whole start (${order})`, () => withTeam({ ...base, ...release({ tasks: "v1", [SELF]: "v1" }) }, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  await bob.quit();
  team.push("a member changes the plugin", { [MAIN]: "tasks other\n" }, "carol");
  bob.pullOnly();
  bob.open();
  const load = bob.loadPlugins, record = whileFails(bob, "readFile", "EBUSY");
  bob.loadPlugins = async () => { await load(); globalThis[Symbol.for("orbit-sync.loaded-at")].set("tasks", Date.now() - 10000); };
  await bob.start(order);
  assert.equal(running(bob), "other", "nothing is decided while the record cannot be read");
  record.fails = false;
  await bob.cycle();
  await bob.cycle();
  assert.deepEqual([bob.read(MAIN), running(bob)], ["tasks v1\n", "v1"]);
}));

test("a start opens its views and the team's sidebars also when the record of kept files cannot be saved", () => withTeam({ ...base, ...release({ tasks: "v1", [SELF]: "v1" }) }, async team => {
  const bob = await team.device("bob", { enabled: ["tasks"] }).start();
  await bob.cycle();
  const main = team.s.git(bob.dir, "rev-parse", `HEAD:${MAIN}`).trim();
  await bob.quit();
  bob.write(`.git/orbit-sync/${RECORD}`, JSON.stringify({ schema: 1, paths: {}, ran: { [file("gone")]: main } }));
  bob.open();
  const opened = [], record = whileFails(bob, "open", "ENOSPC");
  bob.config.startup = () => { opened.push("views and sidebars"); };
  await bob.start("settings first");
  assert.deepEqual(opened, ["views and sidebars"]);
  record.fails = false;
  await bob.restart("settings first");
  assert.equal(bob.record().ran?.[file("gone")], undefined, "what could not be tidied up then is tidied up now");
}));
