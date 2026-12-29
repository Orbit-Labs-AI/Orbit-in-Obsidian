import assert from "node:assert/strict";
import { test } from "node:test";
import { beginStart, finishStart, type Lines, type PartData, type Press } from "../../../src/contracts/config.ts";
import { lookPart, setLook } from "../../../src/contracts/ui.ts";
import type { Stay } from "../../../src/kernel/index.ts";
import { firstStart } from "../../../src/modules/config/start.ts";
import type { Screens } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { createStandinStay } from "./standin.ts";

const act = { by: setLook, input: { look: "orbit" } };
const code: Lines = (_, show) => show([{
  kind: "says", id: lookPart.id, says: { zh: "{look}", en: "{look}" },
  places: { look: { now: "own", offer: "orbit", name: lookPart.name, choose: [
    { id: "own", words: lookPart.name, caption: lookPart.name, sample: "now", act: { by: setLook, input: { look: "own" } } },
    { id: "orbit", words: { zh: "Orbit", en: "Orbit" }, caption: { zh: "Orbit", en: "Orbit" }, sample: {}, act },
  ] } },
}]);

for (const exit of ["Escape", "Start", "Inbox"]) test(`closing the first page with ${exit} applies the marked picture once`, { tags: ["config.first-start"] }, async () => {
  const env = domHost(), invoked: Press[] = [], calls: string[] = [];
  try {
    const { stay } = createStandinStay({ parts: [{ module: "ui", id: lookPart.id, data: lookPart.data as PartData, code, load: async () => code }] });
    const me = { call: async ({ id }: { id: string }) => {
      calls.push(id);
      return { out: { show: true, again: false, settings: [lookPart.id] } };
    } } as unknown as Stay;
    const ui = { host: env.host, lines: () => [{ id: "inbox.ribbon", label: ["收件箱", "Inbox"], icon: "inbox", onPress: () => {} }] } as unknown as Screens;
    await firstStart(ui, me, { ...stay, invoke: async choice => { invoked.push(choice); } }, "computer");
    const { document } = env.dom;
    assert.deepEqual(env.errors, []);
    assert.equal(document.querySelector('[role="radio"][aria-checked="true"] .orbit-segmented-name')?.textContent, "Orbit");
    if (exit === "Escape") assert.ok(env.pressKey(exit));
    else {
      const button = [...document.querySelectorAll("button")].find(one => one.textContent?.trim() === exit);
      assert.ok(button, exit);
      button.click();
    }
    assert.deepEqual(calls, [beginStart.id, finishStart.id]);
    assert.equal(invoked.length, 1);
    assert.ok(invoked[0] === act);
  } finally {
    env.dispose();
  }
});
