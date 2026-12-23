import assert from "node:assert/strict";
import test from "node:test";
import { runStateMachine } from "../../orbit-testkit/random.mjs";
import { createDevice, identityWith, syncWith, TEAM_FILES } from "./vault-device.mjs";

const rules = ".split-explorer";
const base = "/Tools\n";
const SLOW_MS = 4000;
const pages = { "Work/a.md": "a", "Work/spec.md": "the spec", "Work/Specs/s.md": "s", "Work/Specs/t.md": "t", "Work/Specs/u.md": "u", "Other/plan.md": "p" };

async function openDevice(files = pages, lines = "/Work/Specs\n/Work/spec.md\n") {
  const commits = [];
  let index = null, isRead = true, asked = 0;
  const moves = {
    ready: () => isRead,
    async current() {
      asked += 1;
      if (!isRead) await new Promise(resolve => { device.clock.setTimeout(resolve, SLOW_MS); });
      if (isRead) await index.refresh();
      return isRead;
    },
    history: path => index.history(path),
  };
  const identity = identityWith({ actor: "maint", moves });
  const device = await createDevice({ files: { ...TEAM_FILES, [rules]: base + lines, ...files }, identity, sync: syncWith() });
  const { PathMoves } = device.source("orbit-collab-core/path-moves.js");
  const git = {
    available: async () => true,
    head: async () => commits.at(-1)?.sha ?? null,
    isAncestor: async () => true,
    changes: async from => commits.slice(commits.findIndex(({ sha }) => sha === from) + 1),
  };
  index = new PathMoves({ app: device.app, index: null, git });
  device.app.vault.on("rename", (file, from) => index.noteRename(from, file.path));
  return Object.assign(device, {
    identity,
    asked: () => asked,
    lines: () => device.text(rules).slice(base.length).split("\n").filter(Boolean),
    begin: detail => device.app.workspace.trigger("orbit-sync:pulling", { added: [], deleted: [], modified: ["Work/a.md"], before: "x", target: "y", ...detail }),
    end: detail => device.app.workspace.trigger("orbit-sync:pulled", { added: [], deleted: [], modified: ["Work/a.md"], before: "x", after: "y", ...detail }),
    stopReading() { isRead = false; },
    async readOn() {
      isRead = true;
      await index.refresh();
      device.app.workspace.trigger("orbit-moves:changed");
      await device.clock.advance(SLOW_MS);
    },
    commit(login, changes) {
      const gone = Object.keys(changes).filter(path => changes[path] === null), come = Object.keys(changes).filter(path => changes[path] !== null && !device.disk.exists(path));
      commits.push({ sha: String(commits.length + 1).padStart(40, "0"), at: device.clock.now(), login, changes: [
        ...gone.map(oldPath => ({ status: "D", oldPath, oldBlob: device.text(oldPath) })),
        ...come.map(path => ({ status: "A", path, newBlob: changes[path] })),
      ] });
    },
    receive(changes, options = { settle: false }) {
      device.commit("bob", changes);
      return device.pull(changes, options);
    },
  });
}

async function open(t, ...input) {
  const device = await openDevice(...input);
  t.after(() => device.dispose());
  return device;
}

const renamed = { "Work/spec.md": null, "Work/New.md": "the spec" };
const folder = (to, moved = "stu") => Object.fromEntries([..."stu"].flatMap(page => [["Work/Specs/" + page + ".md", null], ...(moved.includes(page) ? [[to + "/" + page + ".md", page]] : [])]));

test("a pull that renames nothing says nothing and holds up no drop while the move index is still read, although it deletes a page in a folder with a rule", async t => {
  const d = await open(t);
  d.stopReading();
  await d.receive({ "Work/Specs/s.md": null, "Other/new.md": "n" });
  await d.clock.advance(100);
  const before = d.clock.now();
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.clock.now() - before, 0);
  await d.settle();
  assert.equal(d.asked(), 0);
  await d.readOn();
  await d.settle();
  assert.equal(d.text("Other/a.md"), "a");
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  assert.deepEqual(d.notices().filter(notice => !notice.startsWith("Moved 1 item")), []);
});

test("a rename that arrives while the move index is still read is followed once it has been read, and holds up no drop until then", async t => {
  const d = await open(t);
  d.stopReading();
  await d.receive(renamed);
  await d.clock.advance(100);
  const before = d.clock.now();
  await d.on(d.plugin.moveToFolder(d.items("Work/a.md"), d.item("Other")));
  assert.equal(d.clock.now() - before, 0);
  await d.clock.advance(60_000);
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  await d.readOn();
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/New.md"]);
  assert.equal(d.plugin.api.sectionOf("Work/New.md"), "agent");
  assert.deepEqual(d.notices().filter(notice => !notice.startsWith("Moved 1 item")), []);
});

test("a folder and a folder inside it that both have a rule keep them when a member renames the outer one", async t => {
  const d = await open(t, pages, "/Work\n!/Work/Specs\n");
  await d.receive(Object.fromEntries(["a", "spec", "Specs/s", "Specs/t", "Specs/u"].flatMap(page => [["Work/" + page + ".md", null], ["Team/" + page + ".md", pages["Work/" + page + ".md"]]])), {});
  assert.deepEqual(d.lines(), ["/Team", "!/Team/Specs"]);
  assert.equal(d.plugin.api.sectionOf("Team/Specs/s.md"), "human");
});

test("a page that the maintainer moves on, alone or with its folder, before its rule has followed keeps its rule", async t => {
  const d = await open(t);
  d.stopReading();
  await d.receive({ ...renamed, ...folder("Work/Design") }, {});
  await d.on(d.plugin.moveToFolder(d.items("Work/New.md", "Work/Design"), d.item("Other")));
  await d.settle();
  await d.readOn();
  await d.settle();
  assert.deepEqual(d.lines(), ["/Other/Design", "/Other/New.md"]);
});

test("a rename that arrives long before the account is known, or while the rules hold a conflict, is followed at the next pull after that", async t => {
  const d = await open(t);
  const { state } = d.identity;
  state.actor = null;
  await d.receive(renamed, {});
  await d.clock.advance(20_000);
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  state.actor = "maint";
  await d.receive({ "Work/a.md": "changed" }, {});
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/New.md"]);
  await d.receive({ [rules]: base + "<<<<<<< ours\n/Work/New.md\n=======\n/Work/New.md\n/Other/x.md\n>>>>>>> theirs\n" }, {});
  await d.receive({ "Work/New.md": null, "Other/New.md": "the spec" }, {});
  assert.match(d.text(rules), /<<<<<<< ours\n\/Work\/New\.md\n/);
  await d.on(d.plugin.resolveConflict());
  await d.receive({ "Work/a.md": "again" }, {});
  assert.ok(d.lines().includes("/Other/New.md") && !d.lines().includes("/Work/New.md"), d.lines().join(", "));
});

test("rules that arrive while a rename waits for the move index are left as they came", async t => {
  const d = await open(t);
  d.stopReading();
  await d.receive(renamed);
  await d.receive({ [rules]: base + "/Work/spec.md\n/Other\n" });
  await d.readOn();
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/spec.md", "/Other"]);
  assert.equal(d.plugin.api.sectionOf("Work/New.md"), "human");
});

test("a rename is followed without a notice although another pull begins while the rule is saved, and also when that pull fails", async t => {
  for (const end of [{}, { failed: true, modified: [], after: "x" }, { failed: true, modified: [rules], after: "x" }]) {
    const d = await open(t);
    const hold = d.faults.hold("readFile", { path: rules });
    await d.receive(renamed);
    await d.on(hold.reached);
    d.begin({ modified: end.modified ?? ["Work/a.md"] });
    hold.release();
    await d.clock.advance(500);
    assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
    d.end(end);
    await d.settle();
    assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/New.md"]);
    assert.deepEqual(d.notices(), []);
  }
});

for (const [when, operation] of [["is read for saving", "readFile"], ["reaches the disk", "rename"]]) test("a rename that lands in the moment in which the rule of an earlier one " + when + " is followed as well", async t => {
  const d = await open(t);
  const hold = d.faults.hold(operation, { path: rules });
  await d.receive(renamed);
  await d.on(hold.reached);
  await d.receive({ "Work/New.md": null, "Other/New.md": "the spec", ...folder("Work/Design") });
  hold.release();
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Design", "/Other/New.md"]);
  assert.deepEqual(d.notices(), []);
});

test("rules that land while the save of a rename waits for its turn are left as they came", async t => {
  const d = await open(t);
  const turn = Promise.withResolvers();
  const { adapter } = d.app.vault;
  const exists = adapter.exists.bind(adapter);
  adapter.exists = path => { if (path === "Work/New.md") d.plugin.rules.vaultWrite = turn.promise; return exists(path); };
  await d.receive(renamed);
  await d.clock.advance(100);
  adapter.exists = exists;
  await d.receive({ [rules]: base + "/Work/spec.md\n/Other\n" });
  turn.resolve(true);
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/spec.md", "/Other"]);
  assert.deepEqual(d.notices(), []);
});

test("a rule that cannot be saved is reported once and not tried again at every pull", async t => {
  const d = await open(t);
  d.faults.fail("rename", { path: rules, code: "EIO" });
  await d.receive(renamed, {});
  await d.receive({ "Work/a.md": "changed" }, {});
  await d.readOn();
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  assert.equal(d.notices().length, 1);
  assert.match(d.notices()[0], /could not save the section rules/);
});

test("two renames of one page that arrive during a long move are both followed", async t => {
  const d = await open(t);
  const move = Promise.withResolvers();
  const busy = d.plugin.exclusive(() => move.promise);
  await d.receive(renamed);
  await d.clock.advance(3000);
  await d.receive({ "Work/New.md": null, "Other/New.md": "the spec" });
  move.resolve();
  await d.on(busy);
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Other/New.md"]);
});

for (const [what, changes, place] of [
  ["one of its pages was deleted in the same pull", folder("Work/Design", "tu"), "/Work/Design"],
  ["one of its pages was moved out in the same pull", { ...folder("Work/Design", "tu"), "Other/s.md": "s" }, "/Work/Design"],
  ["Git recognizes only one of its pages, because links changed in the others", { ...folder("Work/Design"), "Work/Design/s.md": "changed s", "Work/Design/t.md": "changed t" }, "/Work/Design"],
  ["as many pages went to a folder that was there before", { ...folder("Work/Design", "s"), "Other/t.md": "t" }, "/Work/Design"],
]) test("a folder that a member renamed keeps its section although " + what, async t => {
  const d = await open(t);
  await d.receive(changes, {});
  assert.deepEqual(d.lines(), [place, "/Work/spec.md"]);
  assert.equal(d.plugin.api.sectionOf(place.slice(1) + "/later.md"), "agent");
  assert.deepEqual(d.notices(), []);
});

for (const [what, changes] of [
  ["most of its pages went to a folder that was there before", { ...folder("Work/Design", "s"), "Other/t.md": "t", "Other/u.md": "u" }],
  ["its pages went to two new folders alike", { ...folder("Work/Design", "s"), "Work/Drafts/t.md": "t" }],
  ["its new place was there before and lost its own page in the same pull", { ...folder("Other"), "Other/plan.md": null }],
  ["one of its pages is still there", { "Work/Specs/s.md": null, "Work/Specs/t.md": null, "Work/Design/s.md": "s", "Work/Design/t.md": "t" }],
]) test("the rule of a folder stays where it is when " + what, async t => {
  const d = await open(t);
  await d.receive(changes, {});
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
});

const fresh = (to, count) => Object.fromEntries(Array.from({ length: count }, (_, at) => [to + "/n" + at + ".md", "new " + at]));
const gone = (...names) => Object.fromEntries(names.map(name => ["Work/Specs/" + name + ".md", null]));
const put = { ...gone("s"), "Work/People/s.md": "s" };
for (const [when, isSettled, pulls] of [
  ["one pull brings all of it", true, [{ ...gone("t", "u"), ...put, ...fresh("Work/People", 3) }]],
  ["the other pages were deleted before", true, [gone("t", "u"), { ...put, ...fresh("Work/People", 3) }]],
  ["the other pages are deleted in a second pull, before the first one is judged", false, [{ ...put, ...fresh("Work/People", 3) }, gone("t", "u")]],
  ["the new pages come in a second pull, before the first one is judged", false, [put, { ...gone("t", "u"), ...fresh("Work/People", 3) }]],
]) test("new pages stay in the human list, and a notice says that the rule stays, when a member dissolved an Agent folder and put its last page beside them: " + when, async t => {
  const d = await open(t);
  for (const changes of pulls) await d.receive(changes, isSettled ? {} : { settle: false });
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  assert.equal(d.plugin.api.sectionOf("Work/People/n1.md"), "human");
  assert.deepEqual(d.notices(), ["Split View could not verify the rename, so it left the rules unchanged."]);
});

for (const [what, isRead, pulls] of [
  ["in the same pull", true, [{ ...folder("Work/Design"), ...fresh("Work/Design", 9) }]],
  ["and then lost all but one of its own, in pulls that wait for the move index", false, [folder("Work/Design"), fresh("Work/Design", 9), { "Work/Design/t.md": null, "Work/Design/u.md": null }]],
]) test("a folder that a member renamed and filled with more new pages than it had keeps its section: " + what, async t => {
  const d = await open(t);
  if (!isRead) d.stopReading();
  for (const changes of pulls) await d.receive(changes, {});
  await d.readOn();
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Design", "/Work/spec.md"]);
  assert.deepEqual(d.notices(), []);
});

test("a folder that was renamed, renamed back and renamed again before the first pull is judged keeps its section", async t => {
  const d = await open(t);
  const back = Object.fromEntries([..."stu"].flatMap(page => [["Work/Design/" + page + ".md", null], ["Work/Specs/" + page + ".md", page]]));
  for (const changes of [folder("Work/Design"), back, folder("Work/Drafts")]) await d.receive(changes);
  await d.settle();
  assert.deepEqual(d.lines(), ["/Work/Drafts", "/Work/spec.md"]);
  assert.deepEqual(d.notices(), []);
});

test("a rule inside a renamed folder goes along without a notice although its own folder got more new pages than it had", async t => {
  const d = await open(t, { ...pages, "Work/Specs/Sub/v.md": "v" }, "!/Work/Specs/Sub\n/Work/Specs\n");
  await d.receive({ ...folder("Work/Design"), "Work/Specs/Sub/v.md": null, "Work/Design/Sub/v.md": "v", ...fresh("Work/Design/Sub", 3) }, {});
  assert.deepEqual(d.lines(), ["!/Work/Design/Sub", "/Work/Design"]);
  assert.deepEqual(d.notices(), []);
});

for (const [gone, kept] of ["su", "us"]) test("a page with a rule of its own that left the folder before the folder was renamed keeps its rule at its own new place: " + gone, async t => {
  const d = await open(t, pages, "/Work/Specs\n!/Work/Specs/" + gone + ".md\n!/Work/Specs/" + kept + ".md\n");
  await d.receive({ ...folder("Work/Design", "t" + kept), ["Other/" + gone + ".md"]: gone }, {});
  assert.deepEqual(d.lines(), ["/Work/Design", "!/Other/" + gone + ".md", "!/Work/Design/" + kept + ".md"]);
});

test("what the system leaves in the old folder, also in a folder below it, does not hold the rule back, there and back again", async t => {
  const d = await open(t, { ...pages, "Work/Specs/Sub/v.md": "v", "Work/Specs/.DS_Store": "x", "Work/Specs/Sub/Thumbs.db": "x" });
  await d.receive({ ...folder("Work/Design"), "Work/Specs/Sub/v.md": null, "Work/Design/Sub/v.md": "v" }, {});
  assert.deepEqual(d.lines(), ["/Work/Design", "/Work/spec.md"]);
  const back = Object.fromEntries(["s", "t", "u", "Sub/v"].flatMap(page => [["Work/Design/" + page + ".md", null], ["Work/Specs/" + page + ".md", page.at(-1)]]));
  await d.receive(back, {});
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
});

test("a folder whose content cannot be listed counts as still in use", async t => {
  const d = await open(t, { ...pages, "Work/Specs/.DS_Store": "x" });
  d.faults.fail("readdir", { path: "Work/Specs", code: "EACCES", times: Infinity });
  await d.receive(folder("Work/Design"), {});
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  assert.deepEqual(d.notices(), []);
});

test("whatever arrives and whenever the move index is read, both rules end where the page and the folder are, without a notice", () => runStateMachine({
  name: "pulled renames", trials: 6, steps: 15,
  async setup() {
    const d = await openDevice();
    return { d, page: "Work/spec.md", folder: "Work/Specs", inside: ["s", "t", "u"], names: 0, isReading: true, release: null };
  },
  generateCommand(random, state, step) {
    const name = "n" + (state.names += 1);
    return step === 14 ? { do: "finish" } : random.weighted([
      [6, { do: "pull", page: random.weighted([[2, null], [2, "Work/" + name + ".md"], [1, "Other/" + name + ".md"], [1, "Team/" + name + "/" + name + ".md"]]), folder: random.bool() ? "Work/" + name : random.bool(0.3) ? "Other/" + name + "/Deep" : null, lost: random.bool(0.3), added: random.bool(0.3) ? name : null, wait: random.pick([0, 0, 5, 300, 3000]) }],
      [2, { do: "read" }], [2, { do: "stop reading" }], [1, { do: "hold the queue" }], [1, { do: "release the queue" }],
      [2, { do: "drop", to: random.pick(["Other", "Work"]) }], [1, { do: "wait", ms: random.pick([10, 700, 20_000]) }],
    ]);
  },
  async execute(state, command) {
    const { d } = state;
    if (command.do === "pull") {
      const changes = {};
      if (command.page) { Object.assign(changes, { [state.page]: null, [command.page]: d.text(state.page) }); state.page = command.page; }
      const from = state.folder, gone = command.lost ? state.inside.splice(1, 1)[0] : null;
      if (gone) changes[from + "/" + gone + ".md"] = null;
      if (command.folder) {
        for (const page of state.inside) Object.assign(changes, { [from + "/" + page + ".md"]: null, [command.folder + "/" + page + ".md"]: d.text(from + "/" + page + ".md") });
        state.folder = command.folder;
      }
      if (command.added) { state.inside.push(command.added); changes[state.folder + "/" + command.added + ".md"] = command.added; }
      if (Object.keys(changes).length) await d.receive(changes);
      await d.clock.advance(command.wait);
    }
    if (command.do === "read") await d.readOn();
    if (command.do === "stop reading") d.stopReading();
    if (command.do === "hold the queue" && !state.release) { const move = Promise.withResolvers(); void d.plugin.exclusive(() => move.promise); state.release = move.resolve; }
    if (command.do === "release the queue") { state.release?.(); state.release = null; }
    if (command.do === "wait") await d.clock.advance(command.ms);
    if (command.do === "drop" && !state.release) {
      await d.settle();
      const name = state.page.split("/").at(-1);
      const to = command.to + "/" + name;
      if (state.page !== to) {
        d.commit("maint", { [state.page]: null, [to]: d.text(state.page) });
        await d.on(d.plugin.moveToFolder(d.items(state.page), d.item(command.to)));
        state.page = to;
      }
    }
    if (command.do !== "finish") return;
    state.release?.();
    await d.readOn();
    await d.settle();
    assert.deepEqual(d.lines(), ["/" + state.folder, "/" + state.page]);
    assert.deepEqual(d.notices().filter(notice => !notice.startsWith("Moved 1 item")), []);
  },
  async checkInvariant() {},
  async cleanup({ d }) { d.dispose(); },
}));

test("a pull whose start Split View did not see never gives a folder's rule to a folder that was there before", async t => {
  const d = await open(t);
  await d.receive({ "Work/Specs/t.md": null, "Work/Specs/u.md": null }, {});
  const { workspace } = d.app;
  const trigger = workspace.trigger.bind(workspace);
  workspace.trigger = (name, ...details) => { if (name !== "orbit-sync:pulling") trigger(name, ...details); };
  await d.receive({ "Work/Specs/s.md": null, "Other/s.md": "s" }, {});
  assert.deepEqual(d.lines(), ["/Work/Specs", "/Work/spec.md"]);
  assert.equal(d.plugin.api.sectionOf("Other/plan.md"), "human");
});
