import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

function workspace() {
  const listeners = new Set();
  return {
    on: (name, listener) => { const ref = { name, listener }; listeners.add(ref); return ref; },
    offref: ref => { listeners.delete(ref); },
    trigger: name => { for (const ref of [...listeners]) if (ref.name === name) ref.listener(); },
    get size() { return listeners.size; },
  };
}

function scene({ actor = "alice", author } = {}) {
  const env = createEnvironment(), bus = workspace(), contentEl = env.element("div", { className: "modal-content" }), closed = [];
  const head = env.element("header", { parent: contentEl, text: "New task" }), form = env.element("form", { parent: contentEl });
  const field = env.element("input", { parent: form }), foot = env.element("footer", { parent: contentEl, text: "Create task" });
  const { showToAuthor } = loadOrbitModule("collab/open-draft.js");
  const s = {
    env, bus, contentEl, head, form, field, foot, closed, actor,
    as: login => { s.actor = login; bus.trigger("orbit-identity:changed"); },
    closeButton: () => contentEl.querySelectorAll("button").find(button => button.textContent === "关闭"),
    fields: () => contentEl.querySelectorAll("input"),
  };
  s.held = showToAuthor({ app: { workspace: bus }, contentEl, close: () => closed.push("closed") }, { actor: () => s.actor, author, head: () => head });
  return s;
}

describe("an open dialog with unsaved words in it", () => {
  it("shows them to the account that started it only, names that account to the next one, and gives the same fields back", () => {
    const s = scene();
    s.field.value = "Private title";
    assert.deepEqual([s.held.author, s.held.away], ["alice", false]);
    s.as("bob");
    assert.equal(s.fields().length, 0);
    assert.match(s.contentEl.textContent, /New task.*@alice/);
    assert.doesNotMatch(s.contentEl.textContent, /Create task/);
    assert.deepEqual([s.held.author, s.held.away], ["alice", true], "the dialog still belongs to the one who started it");
    s.as("carol");
    assert.equal(s.contentEl.querySelectorAll("button").length, 1, "a third account reads the same");
    s.as("alice");
    assert.deepEqual([s.fields().length, s.fields()[0] === s.field, s.field.value], [1, true, "Private title"]);
    assert.deepEqual(s.contentEl.children.map(node => node.textContent), ["New task", "", "Create task"], "in the order they had");
    assert.equal(s.held.away, false);
  });

  it("changes nothing while the account cannot be read, whoever was there before", () => {
    const s = scene();
    s.as("");
    assert.equal(s.fields().length, 1);
    s.as("bob");
    s.as(null);
    assert.equal(s.fields().length, 0);
  });

  it("belongs to the first account that is known when it was opened before Orbit knew one", () => {
    const s = scene({ actor: "" });
    assert.equal(s.held.author, "");
    s.as("alice");
    assert.equal(s.held.author, "alice");
    s.as("bob");
    assert.equal(s.fields().length, 0);
  });

  it("hides words that were begun for another account from the start", () => {
    const s = scene({ actor: "bob", author: "alice" });
    assert.equal(s.fields().length, 0);
    s.as("alice");
    assert.equal(s.fields().length, 1);
  });

  it("lets the next account close the dialog", () => {
    const s = scene();
    s.as("bob");
    s.closeButton().click();
    assert.deepEqual(s.closed, ["closed"]);
  });

  it("keeps the keyboard in the dialog, but on nothing that the next key could press, and the field gets it back", () => {
    const s = scene();
    s.field.focus();
    s.as("bob");
    const { activeElement } = s.env.doc;
    assert.ok(s.contentEl.contains(activeElement) && activeElement !== s.closeButton());
    s.env.key(activeElement, "Enter");
    s.env.key(activeElement, " ");
    assert.deepEqual(s.closed, []);
    s.as("alice");
    assert.ok(s.env.doc.activeElement === s.field);
    const other = s.env.element("button");
    other.focus();
    s.as("bob");
    s.as("alice");
    assert.ok(s.env.doc.activeElement === other, "a focus outside the dialog stays where it is");
  });

  it("takes the focus out of a field while the field is still in the page, so an editor hears it and gives Obsidian's keys back", () => {
    const s = scene(), heard = [];
    s.field.addEventListener("focusout", event => heard.push([s.contentEl.contains(s.field), s.contentEl.contains(event.relatedTarget)]));
    s.field.focus();
    s.as("bob");
    assert.deepEqual(heard, [[true, true]]);
  });

  it("asks nobody any more once the words are saved or the dialog is closed", () => {
    const s = scene();
    s.held.end();
    assert.equal(s.bus.size, 0);
    s.as("bob");
    assert.deepEqual([s.fields().length, s.held.author, s.held.away], [1, "alice", false]);
  });

  it("answers at once for an account whose change was not announced yet", () => {
    const s = scene();
    s.actor = "bob";
    assert.equal(s.held.look(), false);
    assert.equal(s.fields().length, 0);
    s.actor = "alice";
    assert.equal(s.held.look(), true);
    assert.equal(s.fields().length, 1);
  });
});
