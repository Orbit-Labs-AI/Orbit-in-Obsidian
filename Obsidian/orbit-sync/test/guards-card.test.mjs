import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createStubDocument, createListenerRegistry, StubEventTarget } from "../../orbit-collab-core/test/helpers/stub-dom.mjs";
import { createFakeClock, freezeDate } from "../../orbit-collab-core/test/helpers/bundle-host.mjs";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const load = Module._load;
const HOST = new Proxy({ Platform: { isDesktopApp: true }, setIcon() {}, Modal: class Modal {} }, { get: (target, key) => (key in target ? target[key] : class {}) });
Module._load = function hosted(request, parent, isMain) { return request === "obsidian" ? HOST : load.call(this, request, parent, isMain); };
const { renderConflictCard } = require("../src/conflicts");
const { t } = require("../../orbit-core/runtime/i18n");
const { LIVE_TIME_REGISTRY_KEY } = require("../../orbit-core/ui/controls");

const HOUR_MS = 3600000, DAY_MS = 24 * HOUR_MS;
const CONFLICT_AT = Date.parse("2026-11-20T09:00:00Z");
const passage = (fields = {}) => ({ id: "11111111-1111-4111-8111-111111111111", path: "产品/计划/Release plan.md", kind: "text", at: CONFLICT_AT, line: 2,
  quote: "The meeting is on Tuesday.\n", ours: "The meeting is on Tuesday.\n", theirs: "The meeting is on Friday.\n", base: "The meeting is on Monday.\n",
  prefix: "## Schedule\n\n", suffix: "\n- next\n", oursLogin: "bob", theirsLogin: "maint", copyPath: "", ...fields });

function page() {
  const clock = createFakeClock(), registry = createListenerRegistry();
  const doc = createStubDocument(registry);
  doc.defaultView = Object.assign(new StubEventTarget(registry), { setTimeout: clock.setTimeout, clearTimeout: clock.clear, setInterval: clock.setInterval, clearInterval: clock.clear, requestAnimationFrame: clock.requestAnimationFrame, cancelAnimationFrame: clock.clear });
  const host = doc.createElement("div");
  doc.body.appendChild(host);
  return { doc, host, clock };
}
const settle = () => new Promise(done => setImmediate(done));
const actions = card => [...card.querySelectorAll("button")].map(button => [button.dataset.action ?? "", button.textContent, ["primary", "danger", "quiet"].filter(name => button.classList.contains(`mod-${name}`)).join(" ")]);

test("The compact card's markup holds no time that moves: the card built a day later is the same until its time fills in place", async () => {
  const views = [];
  for (const now of [CONFLICT_AT + HOUR_MS, CONFLICT_AT + DAY_MS + HOUR_MS]) {
    const restore = freezeDate(now);
    try {
      const { host } = page();
      const card = renderConflictCard(host, passage(), { compact: true, viewer: "bob" });
      views.push({ markup: card.outerHTML, card });
      await settle();
    } finally { restore(); }
  }
  assert.equal(views[0].markup, views[1].markup);
  const times = views.map(view => view.card.querySelector("time"));
  assert.equal(times[0].getAttribute("datetime"), new Date(CONFLICT_AT).toISOString());
  assert.notEqual(times[0].textContent, "");
  assert.notEqual(times[0].textContent, times[1].textContent);
});

test("The card's time stays current in place through the kit's live time, without drawing the card again", async () => {
  let elapsed = 0;
  const restore = freezeDate(CONFLICT_AT + 5 * 60000, () => elapsed);
  try {
    const { host, doc, clock } = page();
    const card = renderConflictCard(host, passage(), { viewer: "bob" });
    await settle();
    const time = card.querySelector("time"), before = time.textContent, nodes = card.querySelectorAll("*").length;
    assert.ok(doc[LIVE_TIME_REGISTRY_KEY].entries.has(time));
    elapsed = 2 * HOUR_MS;
    clock.advanceToNextTimer();
    assert.notEqual(time.textContent, before);
    assert.equal(card.querySelectorAll("*").length, nodes);
  } finally { restore(); }
});

test("The title names the note without its folder or extension, in the interface's own quotation marks", () => {
  const { host } = page();
  const card = renderConflictCard(host, passage(), { viewer: "bob" });
  assert.equal(card.querySelector(".orbit-sync-card-title").textContent, t("Sync conflict · “{note}”", { note: "Release plan" }));
  assert.equal(card.querySelector(".orbit-ui-chip").textContent, t("Conflict"));
  assert.equal(card.querySelector(".orbit-ui-chip").dataset.tone, "red");
});

test("Keep mine always keeps the viewer's text, whichever side the note kept", async () => {
  const cases = [
    ["bob", [["keep", t("Keep mine"), "primary"], ["theirs", t("Use @{login}'s", { login: "maint" }), ""], ["both", t("Keep both"), ""], ["open-note", t("Open the note"), "quiet"]], t("Your version (kept)")],
    ["maint", [["theirs", t("Keep mine"), "primary"], ["keep", t("Use @{login}'s", { login: "bob" }), ""], ["both", t("Keep both"), ""], ["open-note", t("Open the note"), "quiet"]], t("@{login}'s version (kept)", { login: "bob" })],
    ["alice", [["keep", t("Keep @{login}'s", { login: "bob" }), "primary"], ["theirs", t("Use @{login}'s", { login: "maint" }), ""], ["both", t("Keep both"), ""], ["open-note", t("Open the note"), "quiet"]], t("@{login}'s version (kept)", { login: "bob" })],
  ];
  for (const [viewer, expected, keptLabel] of cases) {
    const { host } = page();
    const card = renderConflictCard(host, passage(), { viewer, onOpen: async () => {} });
    assert.deepEqual(actions(card), expected, viewer);
    assert.equal(card.querySelector(".orbit-sync-pane-label").textContent, keptLabel, viewer);
  }
  const { host } = page();
  const self = renderConflictCard(host, passage({ theirsLogin: "bob" }), { viewer: "bob" });
  assert.deepEqual(actions(self).slice(0, 2), [["keep", t("Keep current"), "primary"], ["theirs", t("Use the other device's"), ""]]);
  assert.equal(self.querySelector(".orbit-sync-card-meta span").textContent, t("You changed this passage on two devices at the same time"));
});

test("The panes mark only the words that differ, with one line of context without heading or list markers", () => {
  const { host } = page();
  const card = renderConflictCard(host, passage({ quote: "The meeting  is on Tuesday.\n", ours: "The meeting  is on Tuesday.\n" }), { viewer: "bob" });
  const panes = card.querySelectorAll(".orbit-sync-pane-text");
  assert.deepEqual(panes.map(pane => pane.querySelectorAll("mark").map(mark => mark.textContent)), [["Tuesday"], ["Friday"]]);
  assert.deepEqual(panes.map(pane => pane.querySelectorAll(".orbit-sync-pane-context").map(item => item.textContent)), [["Schedule\n", "\nnext"], ["Schedule\n", "\nnext"]]);
});

test("a double rename names both saved versions without offering to discard either one", () => {
  const rec = passage({ kind: "special", base: "notes/Plan.md", path: "notes/Summer.md", ours: "notes/Summer.md", theirs: "notes/Winter.md" });
  const card = renderConflictCard(page().host, rec, { viewer: "bob" });
  const meta = card.querySelector(".orbit-sync-card-meta span").textContent;
  assert.match(meta, /Summer\.md/);
  assert.match(meta, /Winter\.md/);
  assert.doesNotMatch(meta, /notes\//);
  assert.deepEqual(actions(card), [["keep", t("Got it"), ""]]);
  const link = renderConflictCard(page().host, { ...rec, base: "", ours: "", theirs: "" });
  assert.equal(link.querySelector(".orbit-sync-card-meta span").textContent, t("The link or submodule changed on both sides; this version stays."));
});

test("Files and settings speak in plain words: no raw JSON, and a deleted file offers keep or delete", () => {
  const structured = page();
  const json = renderConflictCard(structured.host, passage({ kind: "json", path: "s/app.json", pointer: ["layout"], ours: "{\n  \"a\": 1\n}", theirs: "{\n  \"a\": 2\n}" }), { viewer: "bob" });
  assert.equal(json.querySelector(".orbit-sync-card-note").textContent, t("A structured value differs; open the file to compare."));
  assert.doesNotMatch(json.textContent, /[{}]/);
  const plain = page();
  const value = renderConflictCard(plain.host, passage({ kind: "json", path: "s/app.json", pointer: null, quote: "14", ours: "14", theirs: "16" }), { viewer: "bob" });
  assert.deepEqual(actions(value), [["keep", t("Keep mine"), "primary"]]);
  const deleted = page();
  const gone = renderConflictCard(deleted.host, passage({ kind: "deleted", deletedBy: "theirs" }), { viewer: "bob" });
  assert.deepEqual(actions(gone), [["keep", t("Keep the file"), ""], ["theirs", t("Delete the file"), "danger"]]);
  assert.equal(gone.querySelector(".orbit-sync-card-meta span").textContent, t("@{login} deleted this file while you changed it", { login: "maint" }));
});

test("A resolution marks its button busy, keeps the others from a second choice, and ends in Resolved", async () => {
  const { host } = page();
  let finish, done = 0;
  const choices = [];
  const card = renderConflictCard(host, passage(), { viewer: "bob", onResolve: choice => { choices.push(choice); return new Promise(resolve => { finish = resolve; }); }, onDone: () => { done += 1; } });
  const [keep, theirs] = card.querySelectorAll("button");
  keep.click();
  keep.click();
  theirs.click();
  assert.deepEqual(choices, ["keep"]);
  assert.equal(keep.getAttribute("aria-disabled"), "true");
  assert.equal(theirs.disabled, true);
  finish();
  await settle();
  assert.equal(done, 1);
  assert.ok(card.classList.contains("is-resolved"));
  assert.equal(card.textContent, t("Resolved"));
});

test("A failed resolution shows its reason and lets the member choose again", async () => {
  const { host } = page();
  const card = renderConflictCard(host, passage(), { viewer: "bob", onResolve: async () => { throw new Error(t("This conflict was already resolved.")); } });
  const [keep, theirs] = card.querySelectorAll("button");
  keep.click();
  await settle();
  assert.equal(card.querySelector(".orbit-sync-card-error").textContent, t("This conflict was already resolved."));
  assert.equal(theirs.disabled, false);
  assert.equal(keep.getAttribute("aria-disabled"), null);
});

test("A member who may not settle a conflict reads who can, and has no choice to press", async () => {
  for (const fields of [{}, { kind: "deleted", deletedBy: "theirs" }]) {
    const { host } = page();
    const choices = [];
    const card = renderConflictCard(host, passage(fields), { viewer: "bob", onResolve: async choice => { choices.push(choice); }, onOpen: async () => {}, refusal: async () => "@anna in charge" });
    await settle();
    const buttons = [...card.querySelectorAll("button")], open = buttons.at(-1);
    assert.deepEqual(buttons.map(button => [button.dataset.action, button.disabled]), [...buttons.slice(0, -1).map(button => [button.dataset.action, true]), ["open-note", false]]);
    assert.equal(open.dataset.action, "open-note");
    assert.equal([...card.querySelectorAll(".orbit-sync-card-note")].at(-1).textContent, "@anna in charge");
    for (const button of buttons.slice(0, -1)) button.click();
    await settle();
    assert.deepEqual(choices, []);
  }
});

test("A card whose member may choose, or whose rules cannot be read yet, keeps its choices", async () => {
  for (const refusal of [async () => "", async () => { throw new Error("not yet"); }]) {
    const { host } = page();
    const card = renderConflictCard(host, passage(), { viewer: "bob", refusal });
    await settle();
    assert.deepEqual([...card.querySelectorAll("button")].map(button => button.disabled), [false, false, false]);
    assert.equal(card.querySelector(".orbit-sync-card-note"), null);
  }
});

test("A conflict inside a task is drawn from its description alone: the task, the part, both versions, what the choice decides, and only the choices that it offers", () => {
  const owner = { id: "00000001-0000-4000-8000-000000000000", title: "Ship it" }, field = (key, quote, theirs) => passage({ kind: "frontmatter", pointer: [owner, key], quote, ours: quote, theirs, prefix: '<!-- orbit-task:{"assignees":["bob"],', suffix: ',"id":"1"} -->' });
  const shown = (rec, options = {}) => {
    const card = renderConflictCard(page().host, rec, { viewer: "bob", titleOf: () => "", ...options });
    assert.doesNotMatch(card.textContent, /[{}"]|orbit-task|[0-9a-f]{8}-/);
    return [card.querySelector(".orbit-sync-card-field")?.textContent, [...card.querySelectorAll(".orbit-sync-pane-text")].map(pane => pane.textContent), actions(card).map(([action]) => action), [...card.querySelectorAll(".orbit-sync-card-note, .orbit-sync-card-effect")].map(line => line.textContent)];
  };
  const about = part => [t("Task"), "Ship it", t(part)].join(" · "), rest = t("Only this part is left to choose; every other change to the task is already merged.");
  assert.deepEqual(shown(field("due", '"due":"2026-12-30"', '"due":"2026-12-31"')), [about("Due date"), ["2026-12-30", "2026-12-31"], ["keep", "theirs"], [rest]]);
  assert.deepEqual(shown(field("due", '"due":"2026-12-30"', "")), [about("Due date"), ["2026-12-30", t("(removed in this version)")], ["keep", "theirs"], [rest]]);
  assert.deepEqual(shown(passage({ kind: "frontmatter", pointer: [owner, { text: "line" }], quote: "Ship it today", ours: "Ship it today", theirs: "Ship it on Friday" })), [about("Line in the note"), ["Ship it today", "Ship it on Friday"], ["keep", "theirs"], [rest]]);
  assert.deepEqual(shown(passage({ pointer: [owner, { text: "description" }], prefix: "<!-- orbit-content:begin -->\n", suffix: "<!-- orbit-content:end -->\n" })), [about("Description"), ["The meeting is on Tuesday.\n", "The meeting is on Friday.\n"], ["keep", "theirs", "both"], [rest]]);
  assert.deepEqual(shown(field("parentId", '"parentId":""', '"parentId":"00000002-0000-4000-8000-000000000000"')), [about("Parent task"), [], ["keep"], [t("The other version cannot be shown here, so it cannot be taken. The note stays as it is.")]]);
  assert.deepEqual(shown(field("parentId", '"parentId":""', '"parentId":"00000002-0000-4000-8000-000000000000"'), { titleOf: () => "Release" }).slice(1, 3), [[t("(removed in this version)"), "Release"], ["keep", "theirs"]]);
  assert.deepEqual(shown(passage({ kind: "frontmatter", pointer: [owner], quote: "", ours: "", theirs: "", copyPath: "产品/计划/Release plan (conflict maint 2026-11-20 0900).md" })), [about("Whole task"), [], ["keep", "open-copy"], [t("The other version is long; it was saved as a copy next to the note.")]]);
  assert.deepEqual(shown(passage({ kind: "frontmatter", pointer: [owner, { text: "line" }], quote: "Ship it today", ours: "Ship it today", theirs: "Ship it on Friday" }), { viewer: "maint" })[2], ["theirs", "keep"]);
});
