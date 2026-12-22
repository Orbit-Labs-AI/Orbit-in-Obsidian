import assert from "node:assert/strict";
import test from "node:test";
import { DATA_PATH, ID, startCards } from "./cards.mjs";

test("turning short links on paste on or off re-renders no card", async (t) => {
  const { plugin, source, dom, disk, app } = await startCards(t, { data: { settings: { language: "en" } } });
  const refresh = t.mock.method(plugin, "refreshViews");
  const save = t.mock.method(plugin, "saveSettings");
  const { containerEl } = app.setting.openTabById(ID);
  const label = source("strings").STRINGS.en.pasteLinks;
  const row = [...containerEl.querySelectorAll(".setting-item")].find(item => item.querySelector(".setting-item-name").textContent === label);
  const toggle = row.querySelector('input[type="checkbox"]');
  for (const enabled of [false, true]) {
    dom.click(toggle);
    await save.mock.calls.at(-1).result;
    assert.equal(JSON.parse(disk.text(DATA_PATH)).settings.pasteLinks, enabled);
    assert.equal(save.mock.callCount(), enabled ? 2 : 1);
    assert.equal(refresh.mock.callCount(), 0);
  }
});
