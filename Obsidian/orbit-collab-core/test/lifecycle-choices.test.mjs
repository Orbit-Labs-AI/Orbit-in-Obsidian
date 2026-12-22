import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { decisionAbout, startDevice, taskAbout, uuid } from "./helpers/lifecycle-devices.mjs";

test("keeping a decision keeps its task unless the member explicitly archives the task", async t => {
  const page = "Notes/a.md", paths = [page], action = "archive", decision = uuid(1), task = uuid(2);
  const device = await startDevice(t, { [page]: "page" }), host = createObsidian();
  t.after(() => host.dispose());
  const { openImpactDialog } = host.sandbox().require(fileURLToPath(new URL("../lifecycle-dialog.js", import.meta.url)));
  await device.journal.mutate("decision", decision, decisionAbout(page));
  await device.journal.mutate("task", task, { ...taskAbout(""), decisionId: decision });
  const service = device.service, impact = await service.impact({ action, paths });
  for (const explicit of [false, true]) {
    const result = openImpactDialog(service, { action, paths, impact });
    const [modal] = host.modals;
    const choose = (key, choice) => modal.contentEl.querySelector(`[data-field="choice"][data-key="${key}"] [data-id="${choice}"]`).click();
    choose("decision:" + decision, "keep");
    await host.clock.advance(150);
    if (explicit) choose("task:" + task, "archive");
    modal.contentEl.querySelector('[data-action="apply"]').click();
    const choices = await result;
    const { operation } = await service.apply({ action, paths, choices, dryRun: true });
    assert.equal(operation.items.find(i => i.id === task).choice, explicit ? "archive" : "keep");
  }
});
