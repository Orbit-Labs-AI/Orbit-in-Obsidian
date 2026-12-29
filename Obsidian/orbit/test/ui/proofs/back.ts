import assert from "node:assert/strict";
import type { Bench } from "../gallery/bench.ts";
import type { Proof } from "../kit/prove.ts";
import type { Screen } from "../kit/screen.ts";

declare const orbit: Bench;

const back = async (screen: Screen) => {
  for (const type of ["mousePressed", "mouseReleased"]) {
    await screen.send("Input.dispatchMouseEvent", { type, x: 40, y: 300, button: "back", buttons: type === "mousePressed" ? 8 : 0, clickCount: 1 });
  }
  await screen.rest(350);
};

export const backProofs: readonly Proof[] = [
  { name: "tablet keys focus the title and save with Mod+Enter; screen input keeps the keyboard away and hides key hints", async run({ screen }) {
    await screen.size(820, 1180, true);
    await screen.run(() => {
      const hands = orbit.state({ form: "tablet", keyboard: "keys" });
      Object.assign(orbit.host, { hands });
      const result = orbit.box("saved");
      orbit.stand("tablet", (ground, life) => [
        orbit.h(orbit.KeyHint, { keys: "Mod+Enter" }),
        orbit.h(orbit.Button, { label: ["任务", "Task"], onPress: () => {
          orbit.taskDialog(ground, life, "task:tablet", async () => { result.textContent = "saved"; });
        } }),
      ]);
    });
    await screen.click(await screen.at("#tablet button"));
    await screen.rest(80);
    assert.ok(await screen.run(() => document.activeElement?.matches("input, textarea") && document.querySelector(".orbit-key-hint")?.getClientRects().length));
    await screen.key("Control+Enter");
    await screen.rest(100);
    assert.equal(await screen.run(() => document.querySelector("#saved")?.textContent), "saved");
    await screen.run(() => {
      Object.assign(orbit.host.hands, { value: { form: "tablet", keyboard: "screen" } });
    });
    await screen.click(await screen.at("#tablet button"));
    await screen.rest(80);
    assert.ok(await screen.run(() => document.activeElement?.matches(".orbit-layer") && !document.querySelector(".orbit-key-hint")));
  } },
  { name: "Back asks before leaving, skips hints and messages and releases the host with the last dialog", async run({ screen }) {
    await screen.run(() => {
      const record = orbit.box("order");
      orbit.stand("owner-back", () => null);
      let keep = true;
      const ground = orbit.grounds.get("owner-back")!, life = orbit.lives.get("owner-back")!;
      orbit.openLayer(ground, life, {
        kind: "dialog", draw: () => "question",
        holds: (_go, reason) => { record.textContent += reason; if (!keep) return false; keep = false; return true; },
        onClose: reason => { record.textContent += ":" + reason; },
      });
      orbit.openLayer(ground, life, { kind: "message", draw: () => "result" });
      orbit.speak("en");
      window.dispatchEvent(new Event("orbit-test-back"));
    });
    const order = () => document.querySelector("#order")?.textContent;
    assert.equal(await screen.run(order), "back");
    assert.equal(await screen.run(() => document.querySelector(".orbit-layer[data-kind=dialog]")?.getAttribute("lang")), "en");
    await screen.run(() => { for (let i = 0; i < 2; i++) window.dispatchEvent(new Event("orbit-test-back")); });
    assert.equal(await screen.run(order), "backback:back");
  } },
];

export const nativeBack: readonly Proof[] = [
  { name: "Obsidian Back closes a task in a second window without closing the first", async run({ screen, popout }) {
    await screen.run(() => {
      orbit.stand("main-task", () => null);
      orbit.taskDialog(orbit.grounds.get("main-task")!, orbit.lives.get("main-task")!, "first:task", async () => {});
    });
    const other = await popout();
    await screen.run(() => {
      const view = (window as unknown as { other: Window }).other.document;
      orbit.stand("second-task", () => null, "", view);
      orbit.taskDialog(orbit.grounds.get("second-task")!, orbit.lives.get("second-task")!, "second:task", async () => {});
    });
    await other.rest(120);
    const count = () => document.querySelectorAll(".orbit-dialog").length;
    assert.deepEqual([await screen.run(count), await other.run(count)], [1, 1]);
    await back(other);
    assert.deepEqual([await screen.run(count), await other.run(count)], [1, 0]);
    await screen.run(() => { (window as unknown as { other: Window }).other.close(); });
    await screen.send("Page.bringToFront");
    await screen.rest(300);
    await back(screen);
    assert.equal(await screen.run(count), 0);
  } },
  { name: "Obsidian Back leaves a menu, subtask and task in order before changing notes", async run({ screen }) {
    for (const path of ["Alpha note.md", "Beta note.md"]) {
      await screen.run(async path => {
        const { app } = window.orbitProof;
        await app.workspace.getLeaf(false).openFile(app.vault.getFileByPath(path)!);
      }, path);
      await screen.rest(220);
    }
    await screen.run(() => {
      orbit.stand("history", () => null);
      orbit.openDialog(orbit.grounds.get("history")!, orbit.lives.get("history")!, {
        key: "task:survey", title: ["秋季普查", "Autumn census"], start: {},
        draw: form => orbit.h(orbit.ItemLink, { title: "Creek map", to: "task", onOpen: () => form.go({
          key: "task:map", title: ["潮沟地图", "Creek map"], start: {},
          draw: () => orbit.h(orbit.Button, { label: ["操作", "Actions"], onPress: orbit.menu([
            { id: "done", label: ["完成", "Done"], onPress: () => {} },
          ]) }),
        }) }),
      });
    });
    await screen.rest(100);
    await screen.click(await screen.at(".orbit-dialog .orbit-item-link"));
    await screen.rest(120);
    await screen.click(await screen.at(".orbit-dialog-body:not([inert]) .orbit-button"));
    await screen.rest(120);
    const seen = () => screen.run(() => [
      window.orbitProof.app.workspace.getActiveFile()?.path,
      document.querySelectorAll(".orbit-layer[data-kind=menu]").length,
      document.querySelector(".orbit-dialog-title")?.textContent ?? "",
      document.querySelectorAll(".suggestion-container").length,
    ]);
    assert.deepEqual(await seen(), ["Beta note.md", 1, "潮沟地图", 0]);
    await back(screen);
    assert.deepEqual(await seen(), ["Beta note.md", 0, "潮沟地图", 0]);
    await back(screen);
    assert.deepEqual(await seen(), ["Beta note.md", 0, "秋季普查", 0]);
    await back(screen);
    assert.deepEqual(await seen(), ["Beta note.md", 0, "", 0]);
    await back(screen);
    assert.deepEqual(await seen(), ["Alpha note.md", 0, "", 0]);
  } },
  { name: "Obsidian Back leaves a native menu before an Orbit dialog without stealing Escape or focus", async run({ screen }) {
    await screen.run(() => {
      orbit.stand("history", () => null);
      orbit.taskDialog(orbit.grounds.get("history")!, orbit.lives.get("history")!, "task:new", async () => {});
    });
    await screen.rest(100);
    assert.ok(await screen.run(() => document.activeElement?.matches("input, textarea")));
    await screen.run(() => {
      new window.orbitProof.obsidian.Menu().setUseNativeMenu(false).addItem(item => item.setTitle("Open")).showAtPosition({ x: 340, y: 220 });
    });
    await screen.rest(150);
    await back(screen);
    assert.deepEqual(await screen.run(() => [!!document.querySelector(".menu"), !!document.querySelector(".orbit-dialog")]), [false, true]);
    await screen.key("Escape");
    await screen.rest(100);
    assert.ok(await screen.run(() => !document.querySelector(".orbit-dialog")));
  } },
];
