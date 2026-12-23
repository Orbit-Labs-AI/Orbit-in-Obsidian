import { test } from "node:test";
import assert from "node:assert/strict";

import { compose } from "../../orbit-testkit/index.mjs";

const WORDS = "Plan ";
const KIT_DIALOG = "orbit-core/ui/structures.js", BOARD_MODALS = "orbit-board/src/modals.js", IDENTITY_MODALS = "orbit-identity/src/ui.js", DECISION_MODALS = "orbit-decisions/src/modals.js";
const nameField = ({ body }) => { body.createEl("input"); };
const boardDialog = (source, app) => new (class extends source(BOARD_MODALS).BoardModal { draw() {} })(boardPlugin(app));
const boardPlugin = app => ({ app, active: true, modals: new Set(), subscribe: () => () => {} });
const decisionsPlugin = (app, guard) => ({ app, active: true, modals: new Set(), guard, offerDraft() {} });

const DIALOGS = {
  "a dialog of the UI kit": ({ app, source }) => source(KIT_DIALOG).dialog(app, { title: "Name", onOpen: nameField }).open(),
  "a picker of the UI kit": ({ app, source }) => source("orbit-core/ui/pickers.js").openListPicker(app, { items: [{ id: "a", title: "First" }], onPick() {} }),
  "the member picker": ({ app, source }) => source("orbit-core/collab/people.js").pickMember(app, () => {}),
  "Save a snapshot in Orbit Split View": ({ app, source }) => new (source("orbit-core/split-explorer/modals.js").SnapshotModal)(app, () => {}).open(),
  "a dialog of Orbit Board": ({ app, source }) => boardDialog(source, app).open(),
  "a dialog of Orbit Identity": ({ app, source }) => new (source(IDENTITY_MODALS).OrbitModal)({ app }).open(),
  "New decision": ({ app, source }) => new (source(DECISION_MODALS).CreateDecisionModal)(decisionsPlugin(app), null, "alice").open(),
  "the list of decisions": ({ app, source }) => new (source(DECISION_MODALS).OpenDecisionModal)(decisionsPlugin(app), "Vote").open(),
};

const FORMS = {
  "a dialog of the UI kit": ({ app, source }, send) => source(KIT_DIALOG).dialog(app, { title: "Name", primary: { label: "Save", run: send }, onOpen: nameField }).open(),
  "a dialog of Orbit Board"({ app, source }, send) {
    const modal = boardDialog(source, app);
    modal.open();
    modal.mount("Name");
    modal.primary = modal.contentEl.createEl("button");
    modal.primary.addEventListener("click", send);
    return modal;
  },
  "a dialog of Orbit Identity"({ app, source }, send) {
    const modal = Object.assign(new (source(IDENTITY_MODALS).OrbitModal)({ app }), { submit: send });
    modal.open();
    modal.frame("Name");
    return modal;
  },
  "New decision"({ app, source }, send) {
    const modal = new (source(DECISION_MODALS).CreateDecisionModal)(decisionsPlugin(app, send), null, "alice");
    modal.open();
    return modal;
  },
  "a quick vote": ({ app, source }, send) => new (source(DECISION_MODALS).QuickVote)(app, { options: ["Yes", "No"], onSubmit: send }).open(),
};

async function opened(t, open) {
  const host = await compose(), { source } = host.sandbox();
  t.after(() => { source("orbit-core/ui/kit-styles-runtime.js").releaseKitStyles(); return host.dispose(); });
  const shown = open({ app: host.app, source });
  await host.clock.advance(0);
  const box = host.dom.document.querySelector(".modal-content, .orbit-ui-overlay");
  const field = box.querySelector("input[type=text], input[type=search], input:not([type]), textarea") ?? box.createEl("input");
  host.dom.click(field);
  host.dom.type(WORDS);
  return { host, dom: host.dom, shown, field };
}

const press = (dom, key, held) => dom.document.activeElement.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, keyCode: 229, isComposing: true, bubbles: true, cancelable: true, ...held }));

for (const [name, open] of Object.entries(DIALOGS)) test("Escape that closes the candidates of an input method leaves " + name + " open, and the next Escape closes it", async t => {
  const { host, dom, field } = await opened(t, open), written = field.value;
  dom.compose(["n", "ni", "nih"], "", { key: "Escape" });
  assert.deepEqual([host.modals.size, field.value], [1, written]);
  dom.press("Escape");
  assert.equal(host.modals.size, 0);
});

for (const [name, open] of Object.entries(FORMS)) test("Mod+Enter in the middle of a word of an input method sends nothing from " + name, async t => {
  const sent = [], { host, dom, shown, field } = await opened(t, given => open(given, () => { sent.push(field.value); }));
  press(dom, "Enter", { metaKey: true });
  await host.clock.advance(0);
  assert.deepEqual(sent, []);
  dom.press("Enter", { mod: true });
  await host.clock.advance(0);
  assert.deepEqual(sent, [WORDS]);
  shown.close();
});
