import { it } from "node:test";
import assert from "node:assert/strict";

import { notifyHost } from "./helpers/notify.cjs";

const DEVICE_CHOICES = ["When you click a notification", "Show team activity on start"];

function settingsTab(t, team) {
  const { host, app, clock, sandbox, source } = notifyHost(t);
  const saved = [];
  const delivery = {
    state: { enabled: true, previews: false, foldMinutes: 30, kinds: {} },
    settings: async patch => { saved.push(patch); },
  };
  const plugin = {
    app, manifest: { id: "orbit-notify", name: "Orbit Notify" }, delivery, feed: null, device: { check: "untested" },
    teamSettings: () => team, permissionState: () => "granted", feedDetails: () => "",
    publishSettings: () => { saved.push("told"); }, refresh: async () => { saved.push("refreshed"); },
    saveDevice: patch => { saved.push(patch); },
  };
  const tab = new (source("orbit-notify/src/settings-tab.js").NotifySettings)(app, plugin);
  host.dom.document.body.append(tab.containerEl);
  tab.display();
  const controls = [...tab.containerEl.querySelectorAll(".setting-item")]
    .map(item => [item.querySelector(".setting-item-name").textContent, item.querySelector("input, select")])
    .filter(([, control]) => control);
  return { clock, saved, controls: new Map(controls), loaded: () => sandbox.loaded() };
}

it("a member who may not change the team's settings finds them locked and keeps the choices of this device, without the plugin loaded", async t => {
  const { clock, saved, controls, loaded } = settingsTab(t, { managed: true, editable: false, maintainers: ["alice"] });
  assert.deepEqual([...controls].filter(([, control]) => !control.disabled).map(([name]) => name), DEVICE_CHOICES);
  controls.get("Show team activity on start").click();
  await clock.settle();
  assert.deepEqual(saved, [{ bulletinOnStart: false }]);
  assert.ok(!loaded().some(file => file.endsWith("orbit-notify/src/plugin.js")));
});

it("a change of a team setting is saved, told to the other plugins and followed by a refresh; the fold window is saved once, when the slider rests", async t => {
  const { clock, saved, controls } = settingsTab(t, null);
  controls.get("Task updates").click();
  await clock.settle();
  assert.deepEqual(saved.splice(0), [{ kinds: { task: false } }, "told", "refreshed"]);
  const slider = controls.get("Fold window (minutes)");
  for (const minutes of [45, 60, 90]) {
    slider.value = String(minutes);
    slider.dispatchEvent(new slider.ownerDocument.defaultView.Event("input"));
    await clock.advance(100);
  }
  assert.deepEqual(saved, []);
  await clock.advance(400);
  assert.deepEqual(saved, [{ foldMinutes: 90 }, "told", "refreshed"]);
});
