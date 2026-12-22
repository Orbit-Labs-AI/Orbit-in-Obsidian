"use strict";

const assert = require("node:assert/strict");
const { createClock, createDom, createMemoryDisk, createObsidian, createVault } = require("../../../orbit-testkit/index.mjs");
const { createSandbox } = require("../../../orbit-testkit/loader.cjs");
const { describeHost, printsAs } = require("../../../orbit-testkit/print.mjs");

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const START = "2026-12-01T08:00:00.000Z", STORE = "Agent/collaboration/", START_WORK_MS = 50, CLOSING_MS = 10000;
const DECISION_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_DECISION_ID = "22222222-2222-4222-8222-222222222222";
const THIRD_DECISION_ID = "33333333-3333-4333-8333-333333333333";
const LOCKED = () => new Error("EBUSY: resource busy or locked, rename");

function deferred() {
  let resolve, reject;
  const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function decisionValues(overrides = {}) {
  return {
    title: "Which approach?", options: [{ id: "a", label: "First approach" }, { id: "b", label: "Second approach" }], mode: "single", allowOther: true,
    eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team", ...overrides,
  };
}

const blockOf = id => `\`\`\`orbit-decision\n${JSON.stringify({ id })}\n\`\`\`\n`;

function createMember(clock, login, { format, tieBreaker, admins, members }, vault = null, files = {}) {
  const own = vault ?? createVault(createMemoryDisk(files, { clock }), { clock });
  const { source } = createSandbox({}, { builtins: own.disk.builtins(), globals: clock.globals() });
  const { Journal } = source("orbit-core/collab/journal.js"), { newId } = source("orbit-core/runtime/ids.js");
  const { decisionState, heldBallotsOf } = source("orbit-core/collab/decisions-tally.js");
  const settings = Object.freeze({ decisionFormat: format, tieBreaker }), counts = { refresh: 0, mutate: 0, persons: 0 }, gates = [];
  let account = login;
  const isAdmin = (name = account) => admins.includes(name);
  const journal = new Journal({ adapter: own.adapter, actor: () => account, team: () => settings, isAdmin, checkIgnore: async () => false });
  const api = {
    version: 1,
    workspace: {
      version: 1,
      async ensureStore() {},
      async createDocument(path, text) {
        const folder = path.slice(0, path.lastIndexOf("/"));
        if (!own.getAbstractFileByPath(folder)) await own.createFolder(folder);
        return own.create(path, text);
      },
    },
    getActor: () => account,
    isAdmin,
    team: () => ({ ...settings }),
    getMembers: () => members.map(id => ({ id, label: id })),
    renderPerson(parent, name) {
      counts.persons += 1;
      return parent.createSpan({ cls: "orbit-person", text: name.slice(0, 2), attr: { "data-login": name } });
    },
    async refresh() { counts.refresh += 1; await journal.refresh(); },
    async mutate(kind, id, patch, options) {
      counts.mutate += 1;
      await gates.shift()?.promise;
      return journal.mutate(kind, id, patch, options);
    },
    journalRevision: () => String(journal.revision()),
    held: (kind, id) => (kind === undefined ? journal.held() : journal.heldRecord(kind, id)),
  };
  for (const name of ["list", "get", "errors", "archive", "unarchive", "purge", "restore", "hidden", "tiebreak"]) api[name] = (...args) => journal[name](...args);
  const get = id => journal.get("decision", id);
  return {
    login, api, journal, counts, vault: own, disk: own.disk, newId, get,
    as(name) { account = name; },
    holdNextWrite() { const gate = deferred(); gates.push(gate); return gate; },
    heads: id => get(id)?.heads,
    state: (id, now = clock.now()) => decisionState(get(id), journal.list("ballot"), { team: api.team(), now, heldBallots: key => heldBallotsOf(journal.held(), key) }),
    vote: (id, choices, extra = {}) => api.mutate("ballot", `${id}--${login}`, { decisionId: id, choices, otherText: "", withdrawn: false, ...extra }),
    async decide(values = {}, id = newId()) { await api.mutate("decision", id, decisionValues({ allowOther: false, ...values })); return id; },
  };
}

async function openScreen(clock, member, teardown, { language = "en", identity = true, overrides = {}, renderer, prepare, another }) {
  const dom = createDom({ clock }), before = dom.snapshot(), renders = [], places = [], suggests = [];
  const MarkdownRenderer = { render: renderer ?? (async (_app, markdown, element) => { renders.push(markdown); element.createEl("p", { text: markdown }); }) };
  const host = createObsidian({ clock, dom, vault: member.vault, obsidian: { MarkdownRenderer }, overrides });
  const { app, obsidian } = host, { source, loaded } = host.sandbox(), { document: doc } = dom;
  const settings = { language }, { registerEditorSuggest } = obsidian.Plugin.prototype;
  obsidian.Plugin.prototype.registerEditorSuggest = function register(suggest) { suggests.push(suggest); return registerEditorSuggest.call(this, suggest); };
  const startup = () => source("orbit-core/runtime/startup.js").startupScheduler(app), JOURNAL_READ = "identity:journal";
  let reading = identity === "starting", loads = 0;
  class Identity extends obsidian.Plugin {
    onload() {
      loads += 1;
      Object.assign(this, { api: loads > 1 ? { ...member.api } : member.api, settings });
      if (!reading) startup().signal(JOURNAL_READ);
    }
    onunload() { startup().reset(JOURNAL_READ); }
  }
  const identityPlugin = { id: "orbit-identity", Plugin: Identity }, decisionsPlugin = from => ({ ...from("orbit-decisions/manifest.json"), Plugin: from("orbit-decisions/src/plugin.js") });
  const screen = printsAs({
    kit: host, app, dom, doc, clock, source, loaded, obsidian, renders, suggests, settings, device: member, api: member.api, counts: member.counts, disk: member.disk, vault: member.vault,
    another, startup, settle: () => clock.advance(0), frame: () => clock.frame(), advance: ms => clock.advance(ms),
    request: message => screen.plugin.api.request(message),
    notices: () => host.notices.map(notice => notice.messageEl.textContent),
    toast: () => doc.querySelector(".orbit-ui-toast:not(.is-leaving)"),
    undo: () => doc.querySelector(".orbit-ui-toast:not(.is-leaving) [data-action=\"toast-action\"]"),
    all: (root, selector) => [...root.querySelectorAll(selector)],
    button: (root, text) => [...root.querySelectorAll("button")].find(button => button.textContent.trim() === text),
    click: (target, options) => dom.click(target, options),
    press: (key, options) => dom.press(key, options),
    choose: (target, value) => dom.choose(target, value),
    pickDay(field, day) { dom.click(field); dom.click(doc.querySelector(`.orbit-ui-date-picker [data-date="${day}"]`)); },
    unfold(details) { if (!details.open) dom.click(details.querySelector("summary")); return clock.advance(0); },
    editKeys: () => host.openScopes().filter(scope => [...host.modals].every(modal => modal.scope !== scope)).length,
    fill(target, text) {
      dom.click(target);
      assert.ok(doc.activeElement === target, "the field takes the focus");
      target.select();
      if (text) dom.paste(text); else dom.press("Backspace");
    },
    leave: undo => { places.push(undo); },
    async createNote(path, text) {
      const { vault } = member, folder = path.slice(0, path.lastIndexOf("/"));
      if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
      return vault.create(path, text);
    },
    async openNote(path, cursor = { line: 0, ch: 0 }) {
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(member.vault.getFileByPath(path));
      leaf.view.editor.setCursor(cursor);
      return leaf.view;
    },
    command: id => app.commands.executeCommandById("orbit-decisions:" + id),
    quickVote: () => doc.querySelector(".orbit-decisions-quick"),
    async movePage(from, to) {
      const { vault } = member, folder = to.slice(0, to.lastIndexOf("/"));
      if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
      await clock.until(app.fileManager.renameFile(vault.getFileByPath(from), to));
      await clock.advance(0);
    },
    changed(name = "orbit-collab:changed", ...detail) { app.workspace.trigger(name, ...detail); return clock.frame(); },
    accountIs(login) { member.as(login); return screen.changed("orbit-identity:changed"); },
    async update() {
      await host.unload("orbit-decisions");
      screen.source = host.sandbox().source;
      screen.plugin = await host.load(decisionsPlugin(screen.source));
      return screen.plugin;
    },
    journalIsRead() { reading = false; startup().signal(JOURNAL_READ); return clock.frame(2); },
    async reloadIdentity() { reading = true; await host.unload(identityPlugin.id); await host.load(identityPlugin); await screen.changed("orbit-identity:lifecycle"); },
    recordsChanged(keys, places = ["events"]) { source("orbit-core/runtime/change-bus.js").changeBus(app).publish("store.records", { keys, places }); return clock.frame(2); },
    speak(next) { settings.language = next; return screen.changed("orbit-language:changed"); },
    async decision(values = {}, id = DECISION_ID) { await member.journal.mutate("decision", id, decisionValues(values)); return id; },
    async ballot(id, choices, { as = member.login, otherText = "" } = {}) {
      const writer = as === member.login ? member : another(as);
      if (writer !== member) await writer.journal.refresh();
      await writer.journal.mutate("ballot", `${id}--${as}`, { decisionId: id, choices, otherText, withdrawn: false });
      if (writer !== member) await member.journal.refresh();
    },
    modals: () => [...screen.plugin.modals],
    onlyModal() { const shown = screen.modals(); assert.equal(shown.length, 1); return shown[0]; },
    openDialog(id = DECISION_ID, options = {}) { screen.plugin.openDecision(id, options); return screen.modals().at(-1); },
    popout() { const leaf = app.workspace.getLeaf("window"); app.workspace.setActiveLeaf(leaf); return leaf.getRoot().win.document; },
    place(page = doc) { const box = page.body.createDiv(); places.push(() => box.remove()); return box; },
    mount(id = DECISION_ID, options = {}, page = doc) {
      const mounted = screen.plugin.mountDecisionDetail(screen.place(page), id, options);
      places.push(() => mounted.destroy());
      return mounted;
    },
    card(id = DECISION_ID, sourcePath = "Notes/Plan.md") {
      let card = null;
      const context = { sourcePath, addChild(child) { card = child; child.load(); } };
      host.codeBlockProcessors.get("orbit-decision")(JSON.stringify({ id }), screen.place(), context);
      places.push(() => card.unload());
      return card;
    },
  }, describeHost);
  teardown.push(async () => {
    for (const undo of places.splice(0).reverse()) undo();
    await host.dispose();
    await clock.advance(CLOSING_MS);
    const left = [...dom.leftovers(before), ...host.openScopes().map(scope => "a key scope with " + scope.keys.map(entry => entry.key).join(", "))];
    dom.dispose();
    assert.deepEqual(left, [], "what the plugin left behind");
  });
  await prepare?.(screen);
  await clock.until(host.start([...(identity ? [identityPlugin] : []), decisionsPlugin(source)]));
  screen.plugin = app.plugins.plugins["orbit-decisions"];
  await clock.advance(START_WORK_MS);
  return screen;
}

function voteTeam(t, { start = START, format = 1, tieBreaker = "", admins = [], members = ["alice", "bob", "carol", "dave"] } = {}) {
  const clock = createClock({ now: start }), rules = { format, tieBreaker, admins, members }, devices = [], teardown = [], everybody = [];
  const join = (...args) => { const member = createMember(clock, ...args); everybody.push(member); return member; };
  t.after(async () => {
    for (const close of teardown.reverse()) await close();
    for (const { journal } of everybody) await journal.dispose();
    await clock.advance(0);
    clock.assertIdle();
    for (const { disk } of everybody) disk.faults.assertUsed();
    clock.dispose();
  });
  const storeOf = ({ disk }) => disk.paths().filter(path => path.startsWith(STORE));
  const copyFiles = (from, to) => { for (const path of storeOf(from)) if (!to.disk.exists(path)) to.disk.outside.write(path, from.disk.text(path)); };
  const team = {
    clock, devices, copyFiles, now: clock.now,
    at: ms => new Date(clock.now() + ms).toISOString(),
    pass: ms => clock.advance(ms),
    turnClock: ms => clock.shiftWallClock(ms),
    async sync(...group) {
      const list = group.length ? group : devices;
      for (const from of list) for (const to of list) if (from !== to) copyFiles(from, to);
      for (const { journal } of list) await journal.refresh();
    },
    async device(login, { files, ...options } = {}) {
      const member = join(login, rules, null, files), another = (name = login) => join(name, rules, member.vault);
      let shown = null;
      member.screen = () => (shown ??= openScreen(clock, member, teardown, { another, ...options }));
      if (devices.length) copyFiles(devices[0], member);
      await member.journal.refresh();
      devices.push(member);
      return member;
    },
  };
  return team;
}

async function decisionHost(t, { actor = "alice", format = 2, members = ["alice", "bob", "carol"], start, tieBreaker, admins, ...options } = {}) {
  const team = voteTeam(t, { format, members, start, tieBreaker, admins });
  const device = await team.device(actor, options);
  return Object.assign(await device.screen(), { team });
}

const GONE = "Notes/Gone.md";
function deletePageOf(screen, ...ids) {
  const deletion = () => ({ path: GONE, at: screen.clock.now(), by: "bob", commit: "c1" });
  screen.api.documentLifecycle = { version: 1, status: path => (path === GONE ? { state: "deleted", ...deletion() } : { state: "unknown", path }), history: () => [], deletedPaths: () => [GONE] };
  screen.plugin.api.documentBound = id => (ids.includes(id) ? deletion() : null);
}

async function holdWrites(screen) {
  const turn = deferred();
  screen.plugin.enqueue(() => turn.promise);
  await screen.settle();
  return turn.resolve;
}

async function refusalOf(run) {
  try { await run(); } catch (error) { return error.detail || error.code || error.message; }
  return "accepted";
}

module.exports = {
  decisionHost, voteTeam, decisionValues, blockOf, deletePageOf, holdWrites, refusalOf, deferred,
  DECISION_ID, OTHER_DECISION_ID, THIRD_DECISION_ID, LOCKED, MINUTE, HOUR, DAY,
};
