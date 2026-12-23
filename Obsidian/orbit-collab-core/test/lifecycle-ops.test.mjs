import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createDevice, decisionAbout, uuid } from "./helpers/lifecycle-devices.mjs";

const require = createRequire(import.meta.url);
const { createOperation, operationText, parseOperation, withState, resolveFacts, pendingOn, validOperation } = require("../lifecycle-service.js");

const ID = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const base = (n, extra = {}) => createOperation({
  id: ID(n), action: "archive", actor: "alice", device: "dev-a", at: "2026-12-03T10:0" + n + ":00.000Z",
  documents: [{ path: "Notes/A.md", to: "Archive/2026-12-03-a/Notes/A.md" }],
  items: [{ kind: "task", id: "t", choice: "archive", step: "fact", done: true }], ...extra,
});
const applied = (op, extra = {}) => ({ ...withState(op, "applied"), ...extra });

describe("lifecycle operation records", () => {
  it("round-trips through their text and rejects unknown keys, bad names and a restore without targets", () => {
    const op = base(1);
    const text = operationText(op);
    assert.equal(text.endsWith("\n"), true);
    assert.deepEqual(parseOperation(text, ID(1) + ".json"), op);
    assert.throws(() => parseOperation(text, "other.json"), /file name/);
    assert.throws(() => validOperation({ ...op, extra: 1 }), /unexpected keys/);
    assert.throws(() => createOperation({ id: ID(2), action: "restore", actor: "alice", device: "dev-a", at: op.at, documents: op.documents }), /restore/);
    assert.throws(() => createOperation({ id: ID(3), action: "archive", actor: "alice", device: "dev-a", at: op.at, documents: [] }), /at least one document/);
    assert.throws(() => createOperation({ id: ID(4), action: "archive", actor: "alice", device: "dev-a", at: op.at, documents: [{ path: "../x.md" }] }), /document path/);
  });

  it("keeps error text free of control characters and bounded", () => {
    const op = withState(base(1), "partial", [{ target: "Notes/A.md", error: "line\none" + "x".repeat(400) }]);
    assert.equal(op.errors[0].error.includes("\n"), false);
    assert.equal(op.errors[0].error.length, 300);
  });

  it("lets keep win between operations that did not see each other, and a later one supersede both", () => {
    const a = applied(base(1, { items: [{ kind: "task", id: "t", choice: "keep", step: "fact", done: true }] }));
    const b = applied(base(2, { device: "dev-b" }));
    const both = resolveFacts([a, b]);
    assert.equal(both.states.get("task:t").state, "kept");
    assert.equal(both.states.get("task:t").concurrent, true);
    assert.deepEqual([...both.kept], ["task:t"]);
    const c = applied(base(3, { supersedes: [ID(1), ID(2)] }));
    const later = resolveFacts([b, c, a]);
    assert.equal(later.states.get("task:t").state, "archived");
    assert.deepEqual([...later.archived], ["task:t"]);
    assert.deepEqual(resolveFacts([c, a, b]).states.get("task:t"), later.states.get("task:t"), "the order of arrival does not matter");
  });

  it("reverts an operation whose documents are all live again or that a restore names", () => {
    const op = applied(base(1));
    assert.equal(resolveFacts([op], { docLive: () => false }).archived.has("task:t"), true);
    assert.equal(resolveFacts([op], { docLive: path => path === "Notes/A.md" }).archived.has("task:t"), false);
    const restore = applied(createOperation({ id: ID(5), action: "restore", actor: "bob", device: "dev-b", at: "2026-12-03T11:00:00.000Z", documents: [{ path: "Notes/A.md" }], restores: [ID(1)] }));
    const facts = resolveFacts([op, restore]);
    assert.equal(facts.archived.has("task:t"), false);
    assert.equal(facts.tombstones.size, 0);
  });

  it("ignores another device's operation until it is applied, and counts this device's own planned one", () => {
    const planned = base(1);
    assert.equal(resolveFacts([planned], { device: "dev-b" }).archived.size, 0);
    assert.equal(resolveFacts([planned], { device: "dev-a" }).archived.size, 1);
    assert.deepEqual(pendingOn([planned, applied(base(2))], "dev-a").map(op => op.id), [ID(1)]);
  });

  it("keeps the newest tombstone of a document whatever the order", () => {
    const first = applied(base(1));
    const second = applied(base(2, { action: "delete", documents: [{ path: "Notes/A.md", to: "" }] }));
    for (const order of [[first, second], [second, first]]) {
      const tomb = resolveFacts(order).tombstones.get("Notes/A.md");
      assert.deepEqual([tomb.action, tomb.op], ["delete", ID(2)]);
    }
  });
});

describe("who completes the undo after a restore", () => {
  const { undoDue, UNDO_TAKEOVER_MS } = require("../lifecycle-service.js");
  const archive = { id: "00000000-0000-4000-8000-000000000001", action: "archive", actor: "alice" };
  it("any device of the account that ran the operation completes it at once", () => {
    assert.equal(undoDue(archive, { actor: "alice", admin: false }).due, true);
  });
  it("another member's device never does", () => {
    assert.equal(undoDue(archive, { actor: "bob", admin: false }).due, false);
  });
  it("a maintainer's device takes over a day after it first saw the operation stop applying, and remembers when it first saw it", () => {
    const first = undoDue(archive, { actor: "maint", admin: true, now: 1000 });
    assert.deepEqual(first, { due: false, firstSeen: 1000 });
    assert.equal(undoDue(archive, { actor: "maint", admin: true, now: 1000 + UNDO_TAKEOVER_MS - 1, firstSeen: first.firstSeen }).due, false);
    assert.equal(undoDue(archive, { actor: "maint", admin: true, now: 1000 + UNDO_TAKEOVER_MS, firstSeen: first.firstSeen }).due, true);
  });
  it("a restore operation is never undone", () => {
    assert.equal(undoDue({ ...archive, action: "restore" }, { actor: "alice" }).due, false);
  });
});

describe("partial restores and reused paths", () => {
  const { createOperation, withState, resolveFacts } = require("../lifecycle-service.js");
  const ID = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const archive = withState(createOperation({ id: ID(1), action: "archive", actor: "alice", device: "d1", at: "2026-12-01T00:00:00.000Z",
    documents: ["A.md", "B.md", "C.md"].map(path => ({ path, to: "Archive/x/" + path })),
    items: [{ kind: "task", id: "t-a", choice: "archive", step: "fact" }, { kind: "task", id: "t-b", choice: "archive", step: "fact" }] }), "applied");
  const restoreOf = (n, paths, ids) => withState(createOperation({ id: ID(n), action: "restore", actor: "alice", device: "d2", at: "2026-12-02T00:00:0" + n + ".000Z",
    documents: paths.map(path => ({ path })), items: ids.map(id => ({ kind: "task", id, choice: "restore", step: "fact", done: true })), restores: [ID(1)] }), "applied");
  it("a restore record that names some documents brings back only the items it lists", () => {
    const live = new Set(["A.md"]);
    const facts = resolveFacts([archive, restoreOf(2, ["A.md"], ["t-a"])], { docLive: path => live.has(path) });
    assert.equal(facts.reverted.has(ID(1)), false);
    assert.deepEqual([...facts.archived], ["task:t-b"]);
    assert.equal(facts.tombstones.has("A.md"), false);
    assert.equal(facts.tombstones.has("B.md"), true);
    assert.deepEqual(facts.returned.get(ID(1)), ["A.md"]);
  });
  it("the operation ends once restore records and returned documents cover every document", () => {
    const live = new Set(["A.md", "B.md", "C.md"]);
    const facts = resolveFacts([archive, restoreOf(2, ["A.md"], ["t-a"])], { docLive: path => live.has(path) });
    assert.equal(facts.reverted.has(ID(1)), true);
    assert.equal(facts.archived.size, 0);
    const recorded = resolveFacts([archive, restoreOf(2, ["A.md"], ["t-a"]), restoreOf(3, ["B.md", "C.md"], ["t-b"])], { docLive: () => false });
    assert.equal(recorded.reverted.has(ID(1)), true);
  });
  it("a document at the old path while the archived copy is still in the archive is another document", () => {
    const facts = resolveFacts([archive], { docLive: () => true, docBack: () => false });
    assert.equal(facts.reverted.has(ID(1)), false);
    assert.deepEqual([...facts.archived].sort(), ["task:t-a", "task:t-b"]);
    assert.equal(facts.tombstones.size, 0);
  });
});

describe("restoring, and records without evidence", () => {
  it("restore follows a renamed folder, takes a free name beside another file, and finishes later what it could not write", async t => {
    const device = createDevice({ files: { "Docs/Sub/note.md": "hi\n", "Docs/other.md": "other\n" } });
    t.after(() => device.dispose());
    await device.start();
    await device.journal.mutate("decision", uuid(1), decisionAbout("Docs/Sub/note.md"));
    const { operation } = await device.service.apply({ action: "archive", paths: ["Docs/Sub/note.md"] }), placeOf = async () => (await device.service.restore({ operation: operation.id, dryRun: true })).moves[0].to;
    await device.vault.rename(device.file("Docs"), "Guides");
    assert.equal(await placeOf(), "Guides/Sub/note.md");
    device.put("Guides/Sub/note.md", "occupied");
    assert.equal(await placeOf(), "Guides/Sub/note 2.md");
    device.drop("Guides/Sub/note.md");
    device.gate.faults.fail("write", { path: /log\/lifecycle\/.*json$/, code: "ENOSPC" });
    await assert.rejects(device.service.restore({ operation: operation.id }), { code: "ENOSPC" });
    assert.deepEqual([device.has("Guides/Sub/note.md"), device.has(operation.documents[0].to), device.operations()], [false, true, ["archive:applied"]], "no page moves before its record is written");
    device.gate.faults.fail("write", { path: /log\/lifecycle\/.*json$/, code: "ENOSPC", nth: 2 });
    await assert.rejects(device.service.restore({ operation: operation.id }), { code: "ENOSPC" });
    assert.deepEqual([device.textOf("Guides/Sub/note.md"), device.operations()], ["hi\n", ["archive:applied", "restore:planned"]], "what is back stays back");
    await device.settle();
    assert.deepEqual([device.shows("decision", uuid(1)), device.operations()], [true, ["archive:applied", "restore:applied"]]);
    assert.equal(device.service.operations()[1].documents[0].to, "Guides/Sub/note.md");
  });

  it("restoring into an existing folder removes empty archive subfolders but keeps a folder with a hidden file", async t => {
    const device = createDevice({ files: { "Dir/.gitattributes": "* text\n", "Dir/Sub/a.md": "a\n" } });
    t.after(() => device.dispose());
    await device.start();
    const { operation } = await device.service.apply({ action: "archive", paths: ["Dir"] });
    const archive = operation.documents[0].to;
    await device.vault.createFolder("Dir");
    await device.service.restore({ operation: operation.id });
    assert.equal(device.textOf("Dir/Sub/a.md"), "a\n");
    assert.ok(!device.file(archive + "/Sub"));
    assert.equal(device.textOf(archive + "/.gitattributes"), "* text\n");
    assert.deepEqual(device.trashed, []);
  });

  it("an operation recorded without evidence never moves or deletes anything, neither at a start nor by trying again", async t => {
    const device = createDevice({ files: { "Dir/a.md": "a\n", "Attachments/a.png": "g" } });
    t.after(() => device.dispose());
    await device.start();
    const legacy = (n, state) => withState(createOperation({
      id: ID(n), action: "delete", actor: "alice", device: "alice-1", at: "2026-12-01T00:00:00.000Z",
      documents: [{ path: "Dir/a.md" }], attachments: [{ path: "Attachments/a.png", choice: "delete", done: false }],
    }), state, [{ target: "Dir/a.md", error: "EBUSY" }]);
    await device.service.writeOp(legacy(12, "planned"));
    await device.service.writeOp(legacy(13, "partial"));
    device.storage.clear();
    await device.restart();
    assert.deepEqual(device.operations(), ["delete:rolled-back", "delete:partial"]);
    assert.match(device.notices.join(), /An earlier Orbit recorded this delete without what the files held/);
    await assert.rejects(device.service.retry(ID(13)), /An earlier Orbit recorded this delete without what the files held/);
    assert.deepEqual([device.has("Dir/a.md"), device.has("Attachments/a.png"), device.trashed], [true, true, []]);
  });

  it("the record of an archived folder names the folder, its pages and where each of them went", async t => {
    const device = createDevice({ files: { "Bulk/n1.md": "1", "Bulk/n2.md": "2" } });
    t.after(() => device.dispose());
    await device.start();
    const { operation } = await device.service.apply({ action: "archive", paths: ["Bulk"] });
    assert.deepEqual(operation.documents.map(entry => entry.path), ["Bulk", "Bulk/n1.md", "Bulk/n2.md"]);
    for (const entry of operation.documents) assert.match(entry.to, new RegExp("^Archive/\\d{4}-\\d{2}-\\d{2}-Bulk/" + entry.path + "$"));
  });
});

describe("RC-8D: lifecycle impact dialog details and restorable hint", () => {
  it("renders <details class='orbit-lifecycle-details'> with Restore menu/command guidance and Restorable tooltip", async () => {
    const Module = require("node:module");
    const { documentFixture, Element } = require("./comment-dom.cjs");
    const doc = documentFixture();
    const wrap = el => {
      if (el._obs) return el;
      el._obs = true;
      el.empty = () => { el.replaceChildren(); };
      el.addClass = (...cs) => el.classList.add(...cs);
      el.setText = tx => { el.textContent = tx; };
      el.style.removeProperty = k => { delete el.style.values[k]; };
      el.createEl = (tag, opts = {}) => {
        const c = wrap(doc.createElement(tag));
        if (opts.cls) c.classList.add(...String(opts.cls).split(/\s+/).filter(Boolean));
        if (opts.text !== undefined) c.textContent = opts.text;
        el.appendChild(c);
        return c;
      };
      el.createDiv = opts => el.createEl("div", opts);
      return el;
    };
    const origCreate = doc.createElement.bind(doc);
    doc.createElement = tag => wrap(origCreate(tag));
    const origMatches = Element.prototype.matches;
    Element.prototype.matches = function (sel) {
      if (sel.startsWith("[") && sel.endsWith("]")) {
        const m = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(sel);
        if (m) {
          const val = m[1].startsWith("data-") ? this.dataset[m[1].slice(5)] : this.getAttribute(m[1]);
          return m[2] === undefined ? val != null : val === m[2];
        }
      }
      return origMatches.call(this, sel);
    };
    globalThis.document = doc;
    let opened = null;
    class StubModal {
      constructor(app) {
        this.app = app;
        this.modalEl = doc.createElement("div");
        this.titleEl = doc.createElement("div");
        this.contentEl = doc.createElement("div");
        this.modalEl.appendChild(this.titleEl);
        this.modalEl.appendChild(this.contentEl);
      }
      open() { opened = this; this.onOpen(); }
      close() { this.onClose(); }
    }
    const origLoad = Module._load;
    Module._load = function (req, parent, isMain) {
      if (req === "obsidian") return { Modal: StubModal, setIcon: () => {} };
      return origLoad.apply(this, arguments);
    };
    try {
      const dlgPath = require.resolve("../lifecycle-dialog.js");
      delete require.cache[dlgPath];
      const { openImpactDialog } = require("../lifecycle-dialog.js");
      const svc = { app: { workspace: {} }, people: () => [] };
      const impact = {
        action: "archive", affected: true, documents: [{ path: "Notes/a.md" }],
        items: [], shared: [], links: [], followers: [], attachments: { collected: [] },
      };
      const p = openImpactDialog(svc, { action: "archive", paths: ["Notes/a.md"], impact, to: "Archive/Notes/a.md" });
      const details = opened.contentEl.querySelector("details");
      assert.ok(details && details.classList.contains("orbit-lifecycle-details"), "archive dialog must render details.orbit-lifecycle-details");
      assert.match(details.textContent, /Restore with what went with it/);
      assert.match(details.textContent, /Restore this archived document/);
      assert.match(details.textContent, /Archive\/Notes\/a\.md/);
      const chip = opened.contentEl.querySelector('[data-summary="restore"]');
      assert.ok(chip);
      assert.match(chip.title || chip.getAttribute("title") || "", /Restore with what went with it/);
      opened.close();
      await p;
    } finally {
      Element.prototype.matches = origMatches;
      Module._load = origLoad;
      delete globalThis.document;
    }
  });
});
