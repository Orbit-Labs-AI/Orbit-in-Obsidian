import assert from "node:assert/strict";
import test from "node:test";
import { pullRequest } from "./helpers/fake-github.mjs";
import { obsidianState } from "./helpers/mock-env.mjs";
import { click, createViewEnv, menus } from "./helpers/view-env.mjs";

const REPO = "o/r", PAGE = "Projects/Demo/Plan.md";
const DIALOGS = {
  "Bind GitHub repository": h => h.plugin.openBindModal({ folder: "Projects/New" }),
  "Add label": async h => {
    h.view.openItem(1);
    await h.settle();
    click(h.env, h.view.bodyEl.querySelector('[data-action="item-actions"]'));
    menus.at(-1).items.find(item => item.title === "Add label").run();
  },
  "Publish to the repository": async h => { void h.plugin.openPublish(h.app.vault.getAbstractFileByPath(PAGE)); },
};

for (const [name, open] of Object.entries(DIALOGS)) {
  test(`${name} shows what one account typed to that account only, and gives it back with the account`, async t => {
    const before = obsidianState.language;
    obsidianState.language = "en";
    t.after(() => { obsidianState.language = before; });
    const h = await createViewEnv({ maintainer: true, repos: { [REPO]: { pulls: [pullRequest(REPO, 1)] } }, files: { [PAGE]: "# Plan\n" } });
    t.after(() => h.close());
    h.app.plugins.plugins["orbit-identity"].api.reviews = { check: async () => ({ state: "none" }) };
    await open(h);
    await h.settle();
    const modal = obsidianState.openModals.at(-1), field = () => modal.contentEl.querySelectorAll("input").at(-1);
    t.after(() => modal.close());
    const words = () => [modal.contentEl.textContent, ...modal.contentEl.querySelectorAll("input").map(input => input.value)].join("\n");
    const signIn = async login => { h.identity.actor = login; h.app.workspace.trigger("orbit-identity:changed"); await h.settle(); };
    assert.match(words(), new RegExp(name));
    field().value = "private-words";
    field().dispatchEvent(h.env.event("input"));
    await signIn("");
    assert.match(words(), /private-words/, "an account that cannot be read for a moment changes nothing");
    await signIn("bob");
    assert.doesNotMatch(words(), /private-words/);
    assert.match(words(), /@alice started this dialog/);
    assert.ok(!modal.contentEl.querySelector(".mod-primary"));
    await signIn("alice");
    assert.equal(field().value, "private-words");
    assert.ok(modal.contentEl.querySelector(".mod-primary"));
  });
}
